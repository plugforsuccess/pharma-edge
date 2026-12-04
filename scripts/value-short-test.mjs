// Research only, no DB writes. SHORT the discount, as trades (owner,
// 2026-12-04: "What about shorting?" → "Run it as trades"). Rules fixed in
// docs/signal-engine/variants.md before the run.
//
// usual W (W = 12, 36, 60 months), as in value-trade-test.mjs. Entry: a close
// at least D under its usual (D = 20 / 30 / 40%); with "falling" the close must
// also be below its 20-day average. Sell short at the next open. Cover, first
// of: the price falling 10% / 20% from entry (or no target), a rally of +15% /
// +25% (or no stop), or the time cap (63 / 126 / 252 trading days), at that
// close. Costs: borrow at 5 / 15 / 30% a year (the grid is judged at 15%) and
// any dividend paid while short (Yahoo's record when the bars came from Yahoo;
// otherwise none charged — counted and printed). Scored as the short alone and
// hedged: short the stock + long SPY, and short the stock + long the industry
// fund it tracks, over the same days.

import { CHART_TICKERS } from '../src/lib/chartTickers.js'
import { isFund } from '../src/utils/quality.js'
import { THEMES, themeOf, returnsByDate } from '../src/utils/themes.js'
import { dailyBars, mapLimit, sources, dividendsByTicker } from './lib/marketData.mjs'

const url = process.env.SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY
if (!url || !key) { console.error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required'); process.exit(1) }
let tickers = CHART_TICKERS.filter((t) => !isFund(t.symbol, t.label ?? '') && !THEMES.some(([etf]) => etf === t.symbol)).map((t) => t.symbol)
if (process.env.TICKERS) tickers = process.env.TICKERS.split(',').map((s) => s.trim().toUpperCase()).filter(Boolean)
const WINDOWS = [12, 36, 60]
const DEPTHS = [0.2, 0.3, 0.4]
const FALLING = [false, true]
const COVERS = [null, 0.1, 0.2]
const STOPS = [null, 0.15, 0.25]
const CAPS = [63, 126, 252]
const BORROW = [0.05, 0.15, 0.3]
const JUDGE = 0.15
const CENTER = { w: 36, d: 0.3, falling: true, cover: 0.2, stop: 0.25, cap: 126 }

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
const vkey = (v) => `${v.w}|${v.d}|${v.falling ? 1 : 0}|${v.cover ?? 0}|${v.stop ?? 0}|${v.cap}`
const VARIANTS = []
for (const w of WINDOWS) for (const d of DEPTHS) for (const falling of FALLING) for (const cover of COVERS) for (const stop of STOPS) for (const cap of CAPS) VARIANTS.push({ w, d, falling, cover, stop, cap })
const trades = new Map(VARIANTS.map((v) => [vkey(v), []]))

let failed = 0, used = 0, withDivs = 0
const fundBars = new Map()
const fundReturns = new Map()
for (const [etf] of THEMES) { try { const b = await dailyBars(etf, { range: '10y' }); fundBars.set(etf, { bars: b, idx: new Map(b.map((x, i) => [String(x.t), i])) }); fundReturns.set(etf, returnsByDate(b)) } catch { /* skipped */ } }
const legRet = (src, t0, t1) => { if (!src) return null; const a = src.idx.get(t0), b = src.idx.get(t1); return a != null && b != null ? src.bars[b].c / (src.bars[a].o > 0 ? src.bars[a].o : src.bars[a].c) - 1 : null }
const spySrc = { bars: spyBars, idx: spyIdx }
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
    const divs = dividendsByTicker.get(tk) ?? null
    if (divs && Object.keys(divs).length) withDivs++
    const fund = fundBars.get(themeOf(tk, bars, fundReturns)?.etf) ?? null
    for (const v of VARIANTS) {
      const out = trades.get(vkey(v))
      let free = 0
      for (let i = 20; i < n - 1; i++) {
        if (i < free) continue
        const u = usual[v.w][i]
        if (!(u > 0) || mult[i] == null) continue
        if (mult[i] / u > 1 - v.d) continue
        if (v.falling && !(bars[i].c < sma20[i])) continue
        const e = i + 1, entry = bars[e].o > 0 ? bars[e].o : bars[e].c
        let x = Math.min(n - 1, e + v.cap), how = 'cap', open = e + v.cap > n - 1, worst = 0
        for (let j = e; j <= Math.min(n - 1, e + v.cap); j++) {
          worst = Math.max(worst, bars[j].h / entry - 1)
          if (v.cover && bars[j].c <= entry * (1 - v.cover)) { x = j; how = 'cover'; open = false; break }
          if (v.stop && bars[j].c >= entry * (1 + v.stop)) { x = j; how = 'stop'; open = false; break }
        }
        const t0 = String(bars[e].t), t1 = String(bars[x].t)
        let div = 0
        if (divs) for (const [d, a] of Object.entries(divs)) if (d > t0 && d <= t1) div += a
        const gross = (entry - bars[x].c) / entry - div / entry
        const days = Math.max(1, x - e)
        out.push({ tk, t0, t1, entry, exit: bars[x].c, year: t0.slice(0, 4), gross, days, how, open, worst, spy: legRet(spySrc, t0, t1), fund: legRet(fund, t0, t1) })
        free = x + 6
      }
    }
  } catch { failed++ }
}, 250)
console.log(`stocks used ${used} of ${tickers.length} · failed ${failed} · dividends on file for ${withDivs} (none charged for the rest) · Yahoo ${sources.yahoo} / edge ${sources.edge}`)

const net = (t, fee) => t.gross - fee * t.days / 252
function stats(ts, fee = JUDGE) {
  const done = ts.filter((t) => !t.open)
  const r = ts.map((t) => net(t, fee))
  const hs = ts.filter((t) => t.spy != null).map((t) => net(t, fee) + t.spy)
  const hf = ts.filter((t) => t.fund != null).map((t) => net(t, fee) + t.fund)
  const avg = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null)
  const yrs = ts.reduce((a, t) => a + t.days, 0) / 252
  return {
    n: ts.length, stocks: new Set(ts.map((t) => t.tk)).size,
    cover: done.length ? done.filter((t) => t.how === 'cover').length / done.length : null,
    stopped: done.length ? done.filter((t) => t.how === 'stop').length / done.length : null,
    med: median(r), avg: avg(r), won: r.length ? r.filter((x) => x > 0).length / r.length : null,
    hsMed: median(hs), hsAvg: avg(hs), hsWon: hs.length ? hs.filter((x) => x > 0).length / hs.length : null,
    hfMed: median(hf), hfAvg: avg(hf), hfN: hf.length,
    perYear: yrs > 0 ? r.reduce((a, b) => a + b, 0) / yrs : null,
    lost50: r.length ? r.filter((x) => x <= -0.5).length / r.length : null,
    spiked50: ts.length ? ts.filter((t) => t.worst >= 0.5).length / ts.length : null,
    days: median(ts.map((t) => t.days)),
  }
}
const line = (st) => st.n < 30 ? `n ${st.n} (too few)` :
  `n ${st.n} (${st.stocks} stocks) · covered ${share(st.cover)} · stopped ${share(st.stopped)} · short median ${pct(st.med)} avg ${pct(st.avg)} won ${share(st.won)} · short+SPY ${pct(st.hsMed)} avg ${pct(st.hsAvg)} won ${share(st.hsWon)} · short+fund ${pct(st.hfMed)} avg ${pct(st.hfAvg)} (n ${st.hfN}) · ${st.days} days · per year in trades ${pct(st.perYear)} · lost 50%+ ${share(st.lost50)} · rallied 50%+ against ${share(st.spiked50)}`
const name = (v) => `${v.w}M usual · ${Math.round(v.d * 100)}%+ under${v.falling ? ' + falling' : ''} · cover ${v.cover ? `−${v.cover * 100}%` : 'none'} · stop ${v.stop ? `+${v.stop * 100}%` : 'none'} · cap ${Math.round(v.cap / 21)}M`

const ct = trades.get(vkey(CENTER))
console.log(`\nCENTER (fixed before the run): ${name(CENTER)} · borrow ${JUDGE * 100}%/yr`)
console.log(`  ${line(stats(ct))}`)
for (const fee of BORROW) console.log(`  borrow ${fee * 100}%: short avg ${pct(stats(ct, fee).avg)} · short+SPY avg ${pct(stats(ct, fee).hsAvg)}`)
// Every center trade, one line each (owner, 2026-12-04: "list the 36 trades").
for (const t of [...ct].sort((a, b) => a.t0.localeCompare(b.t0) || a.tk.localeCompare(b.tk))) console.log(`TRADE,${t.tk},${t.t0},${t.t1},${t.entry.toFixed(2)},${t.exit.toFixed(2)},${(net(t, JUDGE) * 100).toFixed(1)},${t.how},${t.days},${t.open ? 'open' : 'closed'},${t.spy == null ? '' : (t.spy * 100).toFixed(1)}`)
console.log('  by entry year:')
for (const y of [...new Set(ct.map((t) => t.year))].sort()) console.log(`    ${y}  ${line(stats(ct.filter((t) => t.year === y)))}`)

console.log(`\nNEIGHBOURHOOD at ${JUDGE * 100}% borrow — variants with short+SPY average > 0 and won > 50%:`)
for (const w of WINDOWS) {
  const vs = VARIANTS.filter((v) => v.w === w).map((v) => stats(trades.get(vkey(v)))).filter((s) => s.n >= 30)
  console.log(`  ${w}M: ${vs.filter((s) => s.hsAvg > 0 && s.hsWon > 0.5).length} of ${vs.length} · median of variants: short avg ${pct(median(vs.map((s) => s.avg)))} · short+SPY avg ${pct(median(vs.map((s) => s.hsAvg)))} · short+fund avg ${pct(median(vs.map((s) => s.hfAvg)))} · lost 50%+ ${share(median(vs.map((s) => s.lost50)))}`)
}
console.log('\nBY SETTING (median across variants with it):')
const by = (label, pick) => {
  const vs = VARIANTS.filter(pick).map((v) => stats(trades.get(vkey(v)))).filter((s) => s.n >= 30)
  console.log(`  ${label.padEnd(16)} ${String(vs.length).padStart(3)} · short avg ${pct(median(vs.map((s) => s.avg)))} · short+SPY avg ${pct(median(vs.map((s) => s.hsAvg)))} won ${share(median(vs.map((s) => s.hsWon)))} · short+fund avg ${pct(median(vs.map((s) => s.hfAvg)))} · lost 50%+ ${share(median(vs.map((s) => s.lost50)))}`)
}
for (const d of DEPTHS) by(`${Math.round(d * 100)}%+ under`, (v) => v.d === d)
for (const f of FALLING) by(f ? 'falling' : 'any', (v) => v.falling === f)
for (const c of COVERS) by(`cover ${c ? `−${c * 100}%` : 'none'}`, (v) => v.cover === c)
for (const st of STOPS) by(`stop ${st ? `+${st * 100}%` : 'none'}`, (v) => v.stop === st)
for (const c of CAPS) by(`cap ${Math.round(c / 21)}M`, (v) => v.cap === c)

console.log('\nTOP 10 by short+SPY average (n ≥ 100) — the grid\'s edge, not a pick:')
for (const x of VARIANTS.map((v) => ({ v, s: stats(trades.get(vkey(v))) })).filter((x) => x.s.n >= 100).sort((a, b) => b.s.hsAvg - a.s.hsAvg).slice(0, 10)) console.log(`  ${name(x.v)}\n    ${line(x.s)}`)
console.log('\nCaveats: today\'s tickers only (survivors — the companies that collapsed and delisted are missing, which understates the short side); borrow can be far higher on hard-to-borrow names and recalls force covers; usual updated monthly; open trades marked at the last close; no commissions.')
