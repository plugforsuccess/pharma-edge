// Research only, no DB writes. Did stocks "far above value levels" fall?
// (owner, 2026-12-04: "companies that are overvalued with likelihood of
// reversal should be pushed too" → facts list now, this test before any
// reversal wording.)
//
// At every month end in the last 5 years, for every tracked company with
// positive free cash flow in the annual report on file that day (point in
// time, share counts restated for splits — the value-levels edge function's
// history):
//   own    today's price-to-free-cash-flow is higher than on 95% of the
//          stock's own prior days (at least 252 of them, up to 5 years back)
//   group  higher than 90% of its group that month (the group is today's
//          themeOf — a little look-ahead, noted in the report)
//   rich   40× free cash flow or more
// "Flagged" = 2+ facts (the live list's rule, ABOVE in valueList.js).
// Forward stock returns 3 / 6 / 12 months later, against every company
// month-end in the same month (the universe median that month). Today's
// tickers only: names that crashed and delisted are missing, which flatters
// any "short the expensive" result less than it flatters "buy the cheap".
import { CHART_TICKERS } from '../src/lib/chartTickers.js'
import { isFund } from '../src/utils/quality.js'
import { THEMES, themeOf, returnsByDate } from '../src/utils/themes.js'
import { ABOVE } from '../src/utils/valueList.js'
import { dailyBars, mapLimit, sources } from './lib/marketData.mjs'

const url = process.env.SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY
if (!url || !key) { console.error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required'); process.exit(1) }
let tickers = CHART_TICKERS.filter((t) => !isFund(t.symbol, t.label ?? '') && !THEMES.some(([etf]) => etf === t.symbol)).map((t) => t.symbol)
if (process.env.TICKERS) tickers = process.env.TICKERS.split(',').map((s) => s.trim().toUpperCase()).filter(Boolean)
const H = [[63, '3M'], [126, '6M'], [252, '12M']]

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

// Per ticker: month-end rows { month, i, pfcf, ownShare, fwd: {63,126,252} }.
const perTicker = new Map()
let failed = 0
await mapLimit(tickers, 2, async (tk) => {
  try {
    const [bars, f] = await Promise.all([dailyBars(tk), fundamentals(tk)])
    if (!f.known || f.kind !== 'company' || f.splitsChecked === false || !f.history?.length || bars.length < 300) return
    const steps = f.history.filter((h) => h.from && h.shares > 0 && h.fcf != null).map((h) => ({ from: h.from, per: h.fcf / h.shares })).sort((a, b) => a.from.localeCompare(b.from))
    if (!steps.length) return
    const theme = themeOf(tk, bars, fundReturns)?.name ?? null
    const mult = new Array(bars.length).fill(null)
    let k = -1
    for (let i = 0; i < bars.length; i++) {
      const t = String(bars[i].t)
      while (k + 1 < steps.length && steps[k + 1].from <= t) k++
      if (k >= 0 && steps[k].per > 0 && bars[i].c > 0) mult[i] = bars[i].c / steps[k].per
    }
    const rows = []
    for (let i = 1; i < bars.length; i++) {
      const t = String(bars[i].t), next = bars[i + 1] ? String(bars[i + 1].t) : null
      if (next && next.slice(0, 7) === t.slice(0, 7)) continue // month end only
      if (mult[i] == null) continue
      const prior = mult.slice(0, i).filter((m) => m != null)
      if (prior.length < 252) continue
      const ownShare = prior.filter((m) => m < mult[i]).length / prior.length
      const fwd = {}
      for (const [h] of H) fwd[h] = bars[i + h] ? bars[i + h].c / bars[i].c - 1 : null
      rows.push({ month: t.slice(0, 7), pfcf: mult[i], ownShare, fwd })
    }
    perTicker.set(tk, { theme, rows })
  } catch { failed++ }
}, 250)
console.log(`tickers with rows ${perTicker.size} of ${tickers.length} · failed ${failed} · Yahoo ${sources.yahoo} / edge ${sources.edge}`)

// Group share per month, then flags.
const all = []
for (const [tk, { theme, rows }] of perTicker) for (const r of rows) all.push({ tk, theme, ...r })
const byMonthGroup = new Map()
for (const r of all) if (r.theme) { const k = `${r.month}|${r.theme}`; if (!byMonthGroup.has(k)) byMonthGroup.set(k, []); byMonthGroup.get(k).push(r.pfcf) }
for (const r of all) {
  const g = r.theme ? byMonthGroup.get(`${r.month}|${r.theme}`) : null
  r.grpShare = g && g.length - 1 >= 6 ? g.filter((m) => m < r.pfcf).length / (g.length - 1) : null
  r.facts = [r.ownShare >= ABOVE.ownShare, r.grpShare != null && r.grpShare >= ABOVE.groupShare, r.pfcf >= ABOVE.pfcf].filter(Boolean).length
}
const medianOf = (xs) => { const s = xs.filter((x) => x != null).sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : null }
const uniMed = new Map()
for (const [h] of H) {
  const byM = new Map()
  for (const r of all) if (r.fwd[h] != null) { if (!byM.has(r.month)) byM.set(r.month, []); byM.get(r.month).push(r.fwd[h]) }
  for (const [m, xs] of byM) uniMed.set(`${m}|${h}`, medianOf(xs))
}
const pct = (x) => (x == null ? '—' : `${x >= 0 ? '+' : '−'}${Math.abs(x * 100).toFixed(1)}%`)
const share = (x) => (x == null ? '—' : `${Math.round(x * 100)}%`)
function report(label, rows) {
  console.log(`\n${label}: ${rows.length} stock-months, ${new Set(rows.map((r) => r.tk)).size} stocks`)
  for (const [h, name] of H) {
    const rs = rows.filter((r) => r.fwd[h] != null)
    if (!rs.length) { console.log(`  ${name}: no completed cases`); continue }
    const ex = rs.map((r) => r.fwd[h] - uniMed.get(`${r.month}|${h}`))
    console.log(`  ${name.padEnd(4)} n ${String(rs.length).padStart(5)} · median ${pct(medianOf(rs.map((r) => r.fwd[h])))} · lower ${share(rs.filter((r) => r.fwd[h] < 0).length / rs.length)} · down 20%+ ${share(rs.filter((r) => r.fwd[h] <= -0.2).length / rs.length)} · up 50%+ ${share(rs.filter((r) => r.fwd[h] >= 0.5).length / rs.length)} · vs same-month median ${pct(medianOf(ex))} · trailed it ${share(ex.filter((x) => x < 0).length / ex.length)}`)
  }
}
report('Every company month-end (the baseline)', all)
report(`Flagged: ${ABOVE.min}+ facts (the live list)`, all.filter((r) => r.facts >= ABOVE.min))
report('All 3 facts', all.filter((r) => r.facts === 3))
report('Own: highest 5% of its own history', all.filter((r) => r.ownShare >= ABOVE.ownShare))
report('Group: top 10% of its group', all.filter((r) => r.grpShare != null && r.grpShare >= ABOVE.groupShare))
report('Rich: 40x free cash flow or more', all.filter((r) => r.pfcf >= ABOVE.pfcf))
console.log('\nBy year, flagged (2+), 6M:')
for (const y of [...new Set(all.map((r) => r.month.slice(0, 4)))].sort()) {
  const rs = all.filter((r) => r.facts >= ABOVE.min && r.month.startsWith(y) && r.fwd[126] != null)
  if (!rs.length) continue
  const ex = rs.map((r) => r.fwd[126] - uniMed.get(`${r.month}|126`))
  console.log(`  ${y} n ${String(rs.length).padStart(4)} · median ${pct(medianOf(rs.map((r) => r.fwd[126])))} · vs same-month median ${pct(medianOf(ex))} · trailed ${share(ex.filter((x) => x < 0).length / ex.length)}`)
}
console.log('\nCaveats: today\'s tickers only (survivors); groups are today\'s; one report per year on file, so a multiple can sit stale for months; stock returns, no costs.')
