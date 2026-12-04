// Nightly: every universe ticker's price multiples and industry group →
// value_peers, so the entry chart's Value levels card can show a stock
// against the stocks that trade with it (owner, 2026-12-02: "industry sector
// standard to see how far variances are known to stretch"). Facts only;
// feeds no rule or ranking. DRY_RUN=true reports without writing.
//
//   group         themeOf (src/utils/themes.js): the industry fund the
//                 ticker's last 120 daily moves track — the Leaders grouping
//   fundamentals  the value-levels edge function (SEC annual report, share
//                 count restated for splits) — the same answer the card gets,
//                 so a peer's multiple and the stock's own are built alike
//   row           peerRow (src/utils/valueLevels.js) at the latest close
//
// A night that prices under half the universe writes nothing (the stored
// rows stand); the card ignores rows older than 10 days.
import { createClient } from '@supabase/supabase-js'
import { CHART_TICKERS } from '../src/lib/chartTickers.js'
import { isFund } from '../src/utils/quality.js'
import { THEMES, themeOf, returnsByDate } from '../src/utils/themes.js'
import { peerRow, peerRange, PEER, valueLevels, valueRatios, valueChecks, yearLow, ownRange, shareAbove, changeSinceReport } from '../src/utils/valueLevels.js'
import { dailyBars, mapLimit, sources } from './lib/marketData.mjs'

const DRY = /^(1|true)$/i.test(process.env.DRY_RUN ?? '')
const url = process.env.SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY
if (!url || !key) { console.error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required'); process.exit(1) }
const db = createClient(url, key, { auth: { persistSession: false } })
// A dry run that can't reach its data reports and stops cleanly; a real run fails loudly.
const stop = (msg) => { console.log(msg); process.exit(DRY ? 0 : 1) }

let tickers = CHART_TICKERS.filter((t) => !isFund(t.symbol, t.label ?? '') && !THEMES.some(([etf]) => etf === t.symbol)).map((t) => t.symbol)
if (process.env.TICKERS) tickers = process.env.TICKERS.split(',').map((s) => s.trim().toUpperCase()).filter(Boolean)
console.log(`${tickers.length} tickers${DRY ? ' · DRY RUN' : ''}`)

// 1. The industry funds, then each ticker's bars → group + latest close.
const fundReturns = new Map()
for (const [etf] of THEMES) {
  try { fundReturns.set(etf, returnsByDate(await dailyBars(etf))) } catch (e) { console.log(`  fund ${etf} unavailable (${e.message})`) }
  if (fundReturns.size === 0 && [...THEMES].findIndex(([x]) => x === etf) >= 4) stop('No price data reachable (Yahoo refused and the edge fallback failed) — is the Supabase project running?')
}
const priced = new Map()
await mapLimit(tickers, 4, async (tk) => {
  try {
    const bars = await dailyBars(tk)
    const last = bars.at(-1)
    if (bars.length >= 60 && last?.c > 0) priced.set(tk, { close: last.c, asOf: String(last.t), theme: themeOf(tk, bars, fundReturns), low: yearLow(bars)?.price ?? null, spark: bars.slice(-63).map((b) => +b.c.toFixed(4)), bars })
  } catch (e) { /* counted below */ }
})
console.log(`priced ${priced.size} of ${tickers.length} (Yahoo ${sources.yahoo} / edge ${sources.edge}) · funds ${fundReturns.size} of ${THEMES.length}`)
if (!priced.size) stop('No ticker could be priced.')

// 2. Fundamentals from the value-levels edge function.
async function fundamentals(tk) {
  const resp = await fetch(`${url}/functions/v1/value-levels`, {
    method: 'POST', headers: { Authorization: `Bearer ${key}`, apikey: key, 'Content-Type': 'application/json' },
    body: JSON.stringify({ ticker: tk }), signal: AbortSignal.timeout(45000),
  })
  const body = await resp.json().catch(() => null)
  if (!resp.ok || !body?.success) throw new Error(`value-levels ${resp.status} ${body?.error ?? ''}`.trim())
  return { ...body.fundamentals, splitsChecked: body.splits_checked === true }
}
const rows = []
const skipped = { unknown: 0, splits: 0, failed: 0 }
let firstError = null, done = 0
await mapLimit([...priced.keys()], 2, async (tk) => {
  const p = priced.get(tk)
  try {
    const f = await fundamentals(tk)
    const row = peerRow(f, p.close)
    if (!row) { if (!f.known) skipped.unknown++; else skipped.splits++; return }
    // The value list (owner, 2026-12-04): every level and which ones the close is at or under.
    const levels = valueLevels(f, { close: p.close, low: p.low })
    const allChecks = valueChecks(f)
    const checks = allChecks.filter((c) => c.ok != null)
    // Far above (owner, 2026-12-04): today's multiple against its own 5 years.
    const own = ownRange(f, p.bars)
    const ownAbove = own?.metric === 'cf' && row.pfcf > 0 ? shareAbove(own, row.pfcf) : null
    p.bars = null // free the bars once used
    rows.push({ ticker: tk, grp: p.theme?.name ?? null, ...row, close: p.close, as_of: p.asOf,
      low52: p.low, cps: valueRatios(f, p.close).cps, spark: p.spark,
      levels: levels.map((l) => ({ key: l.key, label: l.label, price: +l.price.toFixed(4), at: l.at, gap: l.gap == null ? null : +l.gap.toFixed(4) })),
      at_levels: levels.filter((l) => l.at).map((l) => l.key),
      checks_met: checks.filter((c) => c.ok).length, checks_n: checks.length,
      checks: allChecks.map((c) => ({ key: c.key, ok: c.ok })),
      since: (() => { const c = changeSinceReport(f); return c ? { shares: c.shares == null ? null : +c.shares.toFixed(4), debt: c.debt == null ? null : +c.debt.toFixed(4), disposal: c.disposal?.how ?? null } : null })(),
      own_above: ownAbove == null ? null : +(1 - ownAbove).toFixed(4), own_high: own?.metric === 'cf' ? +own.high.toFixed(2) : null,
      own_mid: own?.metric === 'cf' ? +own.mid.toFixed(2) : null, own_low: own?.metric === 'cf' ? +own.low.toFixed(2) : null })
  } catch (e) {
    skipped.failed++
    firstError ??= e.message
  } finally {
    done++
    if (done === 8 && skipped.failed === 8) stop(`value-levels isn't answering (${firstError}) — it ships with the Value levels pull request and needs the Supabase project running.`)
  }
}, 250)
// Share of its group with a lower cash-flow multiple (itself left out; 6+ peers).
{
  const byGrp = new Map()
  for (const r of rows) if (r.grp && r.kind === 'company' && r.pfcf > 0) { if (!byGrp.has(r.grp)) byGrp.set(r.grp, []); byGrp.get(r.grp).push(r.pfcf) }
  for (const r of rows) {
    const g = r.grp && r.kind === 'company' && r.pfcf > 0 ? byGrp.get(r.grp) : null
    const others = g ? g.length - 1 : 0
    r.grp_above = others >= PEER.min ? +((g.filter((m) => m < r.pfcf).length) / others).toFixed(4) : null
  }
}
const above = rows.filter((r) => [r.own_above >= 0.95, r.grp_above >= 0.9, r.pfcf >= 40].filter(Boolean).length >= 2)
console.log(`far above (2+ of own top 5% / group top 10% / 40x): ${above.length} · ${above.slice(0, 25).map((r) => `${r.ticker}[${Math.round(r.pfcf)}x own ${r.own_above == null ? '—' : Math.round(r.own_above * 100)} grp ${r.grp_above == null ? '—' : Math.round(r.grp_above * 100)}]`).join(' ')}`)
const under = rows.filter((r) => r.at_levels.some((k) => k !== 'low'))
console.log(`at or under a company level: ${under.length} · ${under.slice(0, 25).map((r) => `${r.ticker}[${r.at_levels.join('+')} ${r.checks_met}/${r.checks_n}]`).join(' ')}`)
console.log(`rows ${rows.length} · no annual report / not a filer ${skipped.unknown} · split history unchecked ${skipped.splits} · failed ${skipped.failed}${firstError ? ` (first: ${firstError})` : ''}`)

// 3. Report by group.
const groups = new Map()
for (const r of rows) { const g = r.grp ?? '(moves on its own)'; if (!groups.has(g)) groups.set(g, []); groups.get(g).push(r) }
const x = (m) => (m == null ? '—' : `${m >= 10 ? m.toFixed(0) : m.toFixed(1)}×`)
console.log('\ngroup                    stocks   price / cash flow: lower quarter · typical · upper quarter   price / book: typical')
for (const [g, list] of [...groups].sort((a, b) => b[1].length - a[1].length)) {
  const cf = peerRange(list, { ticker: null, metric: 'cf', base: 1 })
  const bk = peerRange(list, { ticker: null, metric: 'book', base: 1 }, { ...PEER, min: 3 })
  const pbAll = list.map((r) => Number(r.pb)).filter((m) => m > 0).sort((a, b) => a - b)
  console.log(`${g.padEnd(24)} ${String(list.length).padStart(5)}    ${cf ? `${x(cf.low)} · ${x(cf.mid)} · ${x(cf.high)}  (${cf.n} with a multiple, ${cf.none} without)` : 'too few with a multiple'.padEnd(40)}   ${bk ? `banks ${x(bk.mid)}` : pbAll.length ? x(pbAll[Math.floor(pbAll.length / 2)]) : '—'}`)
}

if (DRY) { console.log('\nDry run — nothing written.'); process.exit(0) }
if (rows.length < tickers.length / 2) { console.error(`\nOnly ${rows.length} of ${tickers.length} tickers have a row — not writing; the stored rows stand.`); process.exit(1) }
for (let k = 0; k < rows.length; k += 200) {
  const { error } = await db.from('value_peers').upsert(rows.slice(k, k + 200).map((r) => ({ ...r, updated_at: new Date().toISOString() })), { onConflict: 'ticker' })
  if (error) { console.error('upsert failed', error.message); process.exit(1) }
}
console.log(`\nWrote ${rows.length} value_peers rows.`)
