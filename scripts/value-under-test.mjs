// Research only, no DB writes. Do stocks far under their usual multiple do
// better afterwards? (owner, 2026-12-04: "How can I use this to profit?" →
// "Run it", then: five usuals — the last 12, 24, 36, 48 and 60 months — and
// "from what point below the usual?") Rules fixed in
// docs/signal-engine/variants.md before the run.
//
// At every month end, for every tracked company with positive free cash flow
// in the annual report on file that day (point in time, share counts restated
// for splits — the value-levels edge function's history, up to 7 reports):
//   usual W  the median of its own daily price ÷ free cash flow over the prior
//            W months (W = 12, 24, 36, 48, 60), only when at least 80% of
//            those days have a multiple
//   vs W     today's multiple ÷ usual W
// Grid: depth under the usual (10 … 60%) × window. Outcome: the stock's
// return 3 / 6 / 12 months later minus the same month's median of every
// company month end. Also the bands (non-overlapping), "under all five", and
// by year. Today's tickers only (survivors): this flatters "buy the cheap".
import { CHART_TICKERS } from '../src/lib/chartTickers.js'
import { isFund } from '../src/utils/quality.js'
import { THEMES, themeOf, returnsByDate } from '../src/utils/themes.js'
import { dailyBars, mapLimit, sources } from './lib/marketData.mjs'

const url = process.env.SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY
if (!url || !key) { console.error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required'); process.exit(1) }
let tickers = CHART_TICKERS.filter((t) => !isFund(t.symbol, t.label ?? '') && !THEMES.some(([etf]) => etf === t.symbol)).map((t) => t.symbol)
if (process.env.TICKERS) tickers = process.env.TICKERS.split(',').map((s) => s.trim().toUpperCase()).filter(Boolean)
const H = [[63, '3M'], [126, '6M'], [252, '12M']]
const WINDOWS = [12, 24, 36, 48, 60] // months; 21 trading days each
const DEPTHS = [0.1, 0.2, 0.25, 0.3, 0.35, 0.4, 0.5, 0.6]
const BANDS = [[0, 0.1], [0.1, 0.2], [0.2, 0.3], [0.3, 0.4], [0.4, 0.5], [0.5, 1]]
const PRIMARY = { w: 36, depth: 0.25 }

const fundReturns = new Map()
for (const [etf] of THEMES) { try { fundReturns.set(etf, returnsByDate(await dailyBars(etf))) } catch { /* skipped */ } }
async function fundamentals(tk) {
  const resp = await fetch(`${url}/functions/v1/value-levels`, {
    method: 'POST', headers: { Authorization: `Bearer ${key}`, apikey: key, 'Content-Type': 'application/json' },
    body: JSON.stringify({ ticker: tk }), signal: AbortSignal.timeout(45000),
  })
  const body = await resp.json().catch(() => null)
  if (!resp.ok || !body?.success) throw new Error(`value-levels ${resp.status}`)
  return { ...body.fundamentals, splitsChecked: body.splits_checked === true }
}

const median = (xs) => { const s = xs.filter((x) => x != null).sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : null }
const perTicker = new Map()
let failed = 0
await mapLimit(tickers, 2, async (tk) => {
  try {
    const [bars, f] = await Promise.all([dailyBars(tk, { range: '10y' }), fundamentals(tk)])
    if (!f.known || f.kind !== 'company' || f.splitsChecked === false || !f.history?.length || bars.length < 300) return
    const steps = f.history.filter((h) => h.from && h.shares > 0 && h.fcf != null).map((h) => ({ from: h.from, per: h.fcf / h.shares, fcf: h.fcf })).sort((a, b) => a.from.localeCompare(b.from))
    if (!steps.length) return
    const mult = new Array(bars.length).fill(null), stepAt = new Array(bars.length).fill(-1)
    let k = -1
    for (let i = 0; i < bars.length; i++) {
      const t = String(bars[i].t)
      while (k + 1 < steps.length && steps[k + 1].from <= t) k++
      stepAt[i] = k
      if (k >= 0 && steps[k].per > 0 && bars[i].c > 0) mult[i] = bars[i].c / steps[k].per
    }
    const rows = []
    for (let i = 200; i < bars.length; i++) {
      const t = String(bars[i].t), next = bars[i + 1] ? String(bars[i + 1].t) : null
      if (next && next.slice(0, 7) === t.slice(0, 7)) continue // month end only
      if (mult[i] == null) continue
      const vs = {}
      for (const w of WINDOWS) {
        const n = w * 21
        if (i < n) continue
        const prior = mult.slice(i - n, i).filter((m) => m != null)
        if (prior.length < n * 0.8) continue
        const usual = median(prior)
        if (usual > 0) vs[w] = mult[i] / usual
      }
      if (!Object.keys(vs).length) continue
      const s = stepAt[i]
      const growing = s >= 3 ? steps[s].fcf > steps[s - 3].fcf : null
      let sma = 0, smaPrev = 0
      for (let j = i - 199; j <= i; j++) sma += bars[j].c
      for (let j = i - 219; j <= i - 20; j++) smaPrev += bars[Math.max(0, j)].c
      sma /= 200; smaPrev /= 200
      const fwd = {}
      for (const [h] of H) fwd[h] = bars[i + h] ? bars[i + h].c / bars[i].c - 1 : null
      rows.push({ month: t.slice(0, 7), pfcf: mult[i], vs, growing, uptrend: bars[i].c > sma && sma > smaPrev, fwd })
    }
    perTicker.set(tk, rows)
  } catch { failed++ }
}, 250)
console.log(`tickers with rows ${perTicker.size} of ${tickers.length} · failed ${failed} · Yahoo ${sources.yahoo} / edge ${sources.edge}`)

const all = []
for (const [tk, rows] of perTicker) for (const r of rows) all.push({ tk, ...r })
const uniMed = new Map()
for (const [h] of H) {
  const byM = new Map()
  for (const r of all) if (r.fwd[h] != null) { if (!byM.has(r.month)) byM.set(r.month, []); byM.get(r.month).push(r.fwd[h]) }
  for (const [m, xs] of byM) uniMed.set(`${m}|${h}`, median(xs))
}
const pct = (x) => (x == null ? '—' : `${x >= 0 ? '+' : '−'}${Math.abs(x * 100).toFixed(1)}%`)
const share = (x) => (x == null ? '—' : `${Math.round(x * 100)}%`)
function report(label, rows) {
  console.log(`\n${label}: ${rows.length} stock-months, ${new Set(rows.map((r) => r.tk)).size} stocks`)
  for (const [h, name] of H) {
    const rs = rows.filter((r) => r.fwd[h] != null)
    if (!rs.length) { console.log(`  ${name}: no completed cases`); continue }
    const ex = rs.map((r) => r.fwd[h] - uniMed.get(`${r.month}|${h}`))
    const mean = ex.reduce((a, b) => a + b, 0) / ex.length
    console.log(`  ${name.padEnd(4)} n ${String(rs.length).padStart(5)} · median ${pct(median(rs.map((r) => r.fwd[h])))} · lower ${share(rs.filter((r) => r.fwd[h] < 0).length / rs.length)} · down 20%+ ${share(rs.filter((r) => r.fwd[h] <= -0.2).length / rs.length)} · up 50%+ ${share(rs.filter((r) => r.fwd[h] >= 0.5).length / rs.length)} · vs same-month median ${pct(median(ex))} (avg ${pct(mean)}) · beat it ${share(ex.filter((x) => x > 0).length / ex.length)}`)
  }
}
const exOf = (r, h) => r.fwd[h] - uniMed.get(`${r.month}|${h}`)
// One grid cell: median and average excess, share that beat the month's median, n.
function cell(rows, h) {
  const rs = rows.filter((r) => r.fwd[h] != null)
  if (rs.length < 30) return `n ${rs.length}`.padEnd(30)
  const ex = rs.map((r) => exOf(r, h))
  const avg = ex.reduce((a, b) => a + b, 0) / ex.length
  return `${pct(median(ex)).padStart(6)} avg ${pct(avg).padStart(6)} beat ${share(ex.filter((x) => x > 0).length / ex.length).padStart(3)} n ${rs.length}`.padEnd(30)
}
report('Every company month-end (the baseline)', all)
for (const w of WINDOWS) {
  const rs = all.filter((r) => r.vs[w] != null)
  console.log(`window ${w}M: ${rs.length} stock-months, ${new Set(rs.map((r) => r.tk)).size} stocks, ${rs[0] ? [...new Set(rs.map((r) => r.month))].sort()[0] : '—'} on`)
}
for (const [h, name] of [[63, '3M'], [126, '6M'], [252, '12M']]) {
  console.log(`\nGRID ${name} — excess vs the same month's median (median · avg · beat · n), rows = at least X% under its usual, columns = window:`)
  console.log(`${'under'.padEnd(8)}${WINDOWS.map((w) => `${w}M`.padEnd(30)).join('')}`)
  for (const d of DEPTHS) console.log(`${`${Math.round(d * 100)}%+`.padEnd(8)}${WINDOWS.map((w) => cell(all.filter((r) => r.vs[w] != null && r.vs[w] <= 1 - d), h)).join('')}`)
  console.log(`${'at/over'.padEnd(8)}${WINDOWS.map((w) => cell(all.filter((r) => r.vs[w] != null && r.vs[w] >= 1), h)).join('')}`)
  console.log(`BANDS ${name} (how far under, non-overlapping):`)
  for (const [lo, hi] of BANDS) console.log(`${`${Math.round(lo * 100)}–${Math.round(hi * 100)}%`.padEnd(8)}${WINDOWS.map((w) => cell(all.filter((r) => r.vs[w] != null && r.vs[w] <= 1 - lo && r.vs[w] > 1 - hi), h)).join('')}`)
}
const allFive = (d) => (r) => WINDOWS.every((w) => r.vs[w] != null && r.vs[w] <= 1 - d)
report('25%+ under ALL five usuals', all.filter(allFive(0.25)))
const prim = (r) => r.vs[PRIMARY.w] != null && r.vs[PRIMARY.w] <= 1 - PRIMARY.depth
report(`PRIMARY: ${PRIMARY.depth * 100}%+ under its ${PRIMARY.w}-month usual`, all.filter(prim))
report('Primary + free cash flow above 3 reports back', all.filter((r) => prim(r) && r.growing === true))
report('Primary + free cash flow below 3 reports back', all.filter((r) => prim(r) && r.growing === false))
report('Primary + above a rising 200-day', all.filter((r) => prim(r) && r.uptrend))
report('Primary + not in an uptrend', all.filter((r) => prim(r) && !r.uptrend))
for (const [h, name] of [[126, '6M'], [252, '12M']]) {
  console.log(`\nBy year, 25%+ under, ${name} (median excess · beat · n per window):`)
  for (const y of [...new Set(all.map((r) => r.month.slice(0, 4)))].sort()) {
    const line = WINDOWS.map((w) => cell(all.filter((r) => r.month.startsWith(y) && r.vs[w] != null && r.vs[w] <= 0.75), h)).join('')
    console.log(`  ${y}  ${line}`)
  }
}
console.log('\nCaveats: today\'s tickers only (survivors — flatters buying the cheap); one report per year on file; overlapping months of the same stock are not independent; stock returns, no costs.')
