// Research only, no DB writes. Trade the discount instead of holding it
// (owner, 2026-12-04: "Why can't I just trade instead of buying holding? If the
// goal is trade for profit by buying at discounted price how can we rethink
// this?" → "Build it"). Rules fixed in docs/signal-engine/variants.md before
// the run.
//
// usual W (W = 12, 36, 60 months): the median of the stock's own daily price ÷
// free cash flow over the prior W months (80% of days covered), recomputed at
// each month end from reports on file then, held through the next month.
// Entry: a close at least D under its usual (D = 20 / 30 / 40%); with "turn"
// the close must also be above its 20-day average. Buy the next open.
// Exit, first of: target (+10% / +20% / halfway to the usual price / the usual
// price — fixed at entry: entry ÷ vs), a −15% stop (variant), or the time cap
// (63 / 126 / 252 trading days). Sell at that close. One trade at a time per
// stock and variant; a new entry needs 5 sessions after the exit.
// Scored per trade against SPY over the same days. Survivors only.
import { CHART_TICKERS } from '../src/lib/chartTickers.js'
import { isFund } from '../src/utils/quality.js'
import { THEMES, returnsByDate } from '../src/utils/themes.js'
import { dailyBars, mapLimit, sources } from './lib/marketData.mjs'

const url = process.env.SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY
if (!url || !key) { console.error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required'); process.exit(1) }
let tickers = CHART_TICKERS.filter((t) => !isFund(t.symbol, t.label ?? '') && !THEMES.some(([etf]) => etf === t.symbol)).map((t) => t.symbol)
if (process.env.TICKERS) tickers = process.env.TICKERS.split(',').map((s) => s.trim().toUpperCase()).filter(Boolean)
const WINDOWS = [12, 36, 60]
const DEPTHS = [0.2, 0.3, 0.4]
const TURN = [false, true]
const TARGETS = ['10', '20', 'half', 'usual']
const CAPS = [63, 126, 252]
const STOPS = [null, 0.15]
const CENTER = { w: 36, d: 0.3, turn: true, target: 'half', cap: 126, stop: null }

async function fundamentals(tk) {
  const resp = await fetch(`${url}/functions/v1/value-levels`, {
    method: 'POST', headers: { Authorization: `Bearer ${key}`, apikey: key, 'Content-Type': 'application/json' },
    body: JSON.stringify({ ticker: tk }), signal: AbortSignal.timeout(45000),
  })
  const body = await resp.json().catch(() => null)
  if (!resp.ok || !body?.success) throw new Error(`value-levels ${resp.status}`)
  return { ...body.fundamentals, splitsChecked: body.splits_checked === true }
}

// The S&P 500 over the same days (owner, 2026-12-04: "not the best comparison" →
// all four yardsticks: SPY, its group, plain results, the same stock when not cheap).
const spyBars = await dailyBars('SPY', { range: '10y' })
const spyIdx = new Map(spyBars.map((b, i) => [String(b.t), i]))
const spyFwd = (t, h) => { const i = spyIdx.get(t); return i != null && spyBars[i + h] ? spyBars[i + h].c / spyBars[i].c - 1 : null }
const median = (xs) => { const s = xs.filter((x) => x != null).sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : null }
const pct = (x) => (x == null ? '—' : `${x >= 0 ? '+' : '−'}${Math.abs(x * 100).toFixed(1)}%`)
const share = (x) => (x == null ? '—' : `${Math.round(x * 100)}%`)
const vkey = (v) => `${v.w}|${v.d}|${v.turn ? 1 : 0}|${v.target}|${v.cap}|${v.stop ?? 0}`
const VARIANTS = []
for (const w of WINDOWS) for (const d of DEPTHS) for (const turn of TURN) for (const target of TARGETS) for (const cap of CAPS) for (const stop of STOPS) VARIANTS.push({ w, d, turn, target, cap, stop })
const trades = new Map(VARIANTS.map((v) => [vkey(v), []]))

let failed = 0, used = 0
await mapLimit(tickers, 2, async (tk) => {
  try {
    const [bars, f] = await Promise.all([dailyBars(tk, { range: '10y' }), fundamentals(tk)])
    if (!f.known || f.kind !== 'company' || f.splitsChecked === false || !f.history?.length || bars.length < 300) return
    const steps = f.history.filter((h) => h.from && h.shares > 0 && h.fcf != null).map((h) => ({ from: h.from, per: h.fcf / h.shares })).sort((a, b) => a.from.localeCompare(b.from))
    if (!steps.length) return
    const n = bars.length, mult = new Array(n).fill(null)
    let k = -1
    for (let i = 0; i < n; i++) {
      const t = String(bars[i].t)
      while (k + 1 < steps.length && steps[k + 1].from <= t) k++
      if (k >= 0 && steps[k].per > 0 && bars[i].c > 0) mult[i] = bars[i].c / steps[k].per
    }
    // usual per window, set at each month end from the prior W months, held until the next.
    const usual = Object.fromEntries(WINDOWS.map((w) => [w, new Array(n).fill(null)]))
    for (const w of WINDOWS) {
      let cur = null
      for (let i = 0; i < n; i++) {
        usual[w][i] = cur
        const t = String(bars[i].t), next = bars[i + 1] ? String(bars[i + 1].t) : null
        if (next && next.slice(0, 7) === t.slice(0, 7)) continue
        const span = w * 21
        if (i + 1 < span) continue
        const prior = mult.slice(i + 1 - span, i + 1).filter((m) => m != null)
        cur = prior.length >= span * 0.8 ? median(prior) : null
      }
    }
    const sma20 = new Array(n).fill(null)
    let sum = 0
    for (let i = 0; i < n; i++) { sum += bars[i].c; if (i >= 20) sum -= bars[i - 20].c; if (i >= 19) sma20[i] = sum / 20 }
    used++
    for (const v of VARIANTS) {
      const out = trades.get(vkey(v))
      let free = 0
      for (let i = 20; i < n - 1; i++) {
        if (i < free) continue
        const u = usual[v.w][i]
        if (!(u > 0) || mult[i] == null) continue
        const vs = mult[i] / u
        if (vs > 1 - v.d) continue
        if (v.turn && !(bars[i].c > sma20[i])) continue
        const e = i + 1, entry = bars[e].o > 0 ? bars[e].o : bars[e].c
        const usualPrice = bars[i].c / vs
        const target = v.target === '10' ? entry * 1.1 : v.target === '20' ? entry * 1.2 : v.target === 'half' ? entry + (usualPrice - entry) / 2 : usualPrice
        let x = Math.min(n - 1, e + v.cap), how = 'cap', open = e + v.cap > n - 1
        for (let j = e; j <= Math.min(n - 1, e + v.cap); j++) {
          if (bars[j].c >= target) { x = j; how = 'target'; open = false; break }
          if (v.stop && bars[j].c <= entry * (1 - v.stop)) { x = j; how = 'stop'; open = false; break }
        }
        const t0 = String(bars[e].t), t1 = String(bars[x].t)
        const s0 = spyIdx.get(t0), s1 = spyIdx.get(t1)
        const spy = s0 != null && s1 != null ? spyBars[s1].c / (spyBars[s0].o > 0 ? spyBars[s0].o : spyBars[s0].c) - 1 : null
        out.push({ tk, year: t0.slice(0, 4), ret: bars[x].c / entry - 1, spy, days: x - e, how, open })
        free = x + 6
      }
    }
  } catch { failed++ }
}, 250)
console.log(`stocks used ${used} of ${tickers.length} · failed ${failed} · Yahoo ${sources.yahoo} / edge ${sources.edge}`)

function stats(ts) {
  const done = ts.filter((t) => !t.open)
  const ex = ts.filter((t) => t.spy != null).map((t) => t.ret - t.spy)
  const yrs = ts.reduce((a, t) => a + Math.max(1, t.days), 0) / 252
  return {
    n: ts.length, stocks: new Set(ts.map((t) => t.tk)).size,
    hit: done.length ? done.filter((t) => t.how === 'target').length / done.length : null,
    stopped: done.length ? done.filter((t) => t.how === 'stop').length / done.length : null,
    med: median(ts.map((t) => t.ret)), avg: ts.length ? ts.reduce((a, t) => a + t.ret, 0) / ts.length : null,
    vsMed: median(ex), vsAvg: ex.length ? ex.reduce((a, b) => a + b, 0) / ex.length : null, beat: ex.length ? ex.filter((x) => x > 0).length / ex.length : null,
    days: median(ts.map((t) => t.days)), perYear: yrs > 0 ? ts.reduce((a, t) => a + t.ret, 0) / yrs : null,
    spyPerYear: yrs > 0 ? ts.filter((t) => t.spy != null).reduce((a, t) => a + t.spy, 0) / yrs : null,
    down20: ts.length ? ts.filter((t) => t.ret <= -0.2).length / ts.length : null,
  }
}
const line = (st) => st.n < 30 ? `n ${st.n} (too few)` :
  `n ${st.n} (${st.stocks} stocks) · hit ${share(st.hit)} · stopped ${share(st.stopped)} · median ${pct(st.med)} avg ${pct(st.avg)} · vs SPY ${pct(st.vsMed)} (avg ${pct(st.vsAvg)}, beat ${share(st.beat)}) · ${st.days} days · per year in trades ${pct(st.perYear)} vs SPY ${pct(st.spyPerYear)} · down 20%+ ${share(st.down20)}`
const name = (v) => `${v.w}M usual · ${Math.round(v.d * 100)}%+ under${v.turn ? ' + turn' : ''} · target ${v.target === 'half' ? 'halfway' : v.target === 'usual' ? 'usual' : `+${v.target}%`} · cap ${Math.round(v.cap / 21)}M · ${v.stop ? 'stop −15%' : 'no stop'}`

console.log(`\nCENTER (fixed before the run): ${name(CENTER)}\n  ${line(stats(trades.get(vkey(CENTER))))}`)
console.log('  by entry year:')
const ct = trades.get(vkey(CENTER))
for (const y of [...new Set(ct.map((t) => t.year))].sort()) console.log(`    ${y}  ${line(stats(ct.filter((t) => t.year === y)))}`)

console.log('\nNEIGHBOURHOOD — share of variants with median vs SPY > 0 and beat > 50%, per window:')
for (const w of WINDOWS) {
  const vs = VARIANTS.filter((v) => v.w === w).map((v) => stats(trades.get(vkey(v)))).filter((s) => s.n >= 30)
  const good = vs.filter((s) => s.vsMed > 0 && s.beat > 0.5).length
  console.log(`  ${w}M: ${good} of ${vs.length} variants · median of the variants' vs SPY ${pct(median(vs.map((s) => s.vsMed)))} · per year in trades ${pct(median(vs.map((s) => s.perYear)))} vs SPY ${pct(median(vs.map((s) => s.spyPerYear)))}`)
}
console.log('\nBY SETTING (median across every variant with that setting, vs SPY · beat · per year in trades vs SPY):')
const by = (label, pick) => {
  const vs = VARIANTS.filter(pick).map((v) => stats(trades.get(vkey(v)))).filter((s) => s.n >= 30)
  console.log(`  ${label.padEnd(22)} ${String(vs.length).padStart(3)} variants · vs SPY ${pct(median(vs.map((s) => s.vsMed)))} · beat ${share(median(vs.map((s) => s.beat)))} · hit ${share(median(vs.map((s) => s.hit)))} · per year ${pct(median(vs.map((s) => s.perYear)))} vs SPY ${pct(median(vs.map((s) => s.spyPerYear)))}`)
}
for (const d of DEPTHS) by(`${Math.round(d * 100)}%+ under`, (v) => v.d === d)
for (const t of TURN) by(t ? 'with turn' : 'no turn', (v) => v.turn === t)
for (const t of TARGETS) by(`target ${t}`, (v) => v.target === t)
for (const c of CAPS) by(`cap ${Math.round(c / 21)}M`, (v) => v.cap === c)
for (const s of STOPS) by(s ? 'stop −15%' : 'no stop', (v) => v.stop === s)

console.log('\nTOP 10 variants by median vs SPY (n ≥ 100) — read as the edge of the grid, not a pick:')
for (const v of VARIANTS.map((v) => ({ v, s: stats(trades.get(vkey(v))) })).filter((x) => x.s.n >= 100).sort((a, b) => b.s.vsMed - a.s.vsMed).slice(0, 10)) console.log(`  ${name(v.v)}\n    ${line(v.s)}`)
console.log('\nCaveats: today\'s tickers only (survivors — flatters buying the cheap); one report per year on file; usual updated monthly; stock trades, no costs or taxes; open trades marked at the last close.')
