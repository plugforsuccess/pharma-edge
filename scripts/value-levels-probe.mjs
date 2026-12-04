// Research probe (owner, 2026-12-02: value levels "for every stock"): for a
// few tickers, the real SEC record run through src/utils/valueLevels.js —
// the same path as the value-levels edge function — with Yahoo's split
// history and daily bars, so the levels on the entry chart can be read
// against the filings before anyone relies on them. Prints only.
import { dailyBars, yahooJson } from './lib/marketData.mjs'
import { cikMap, companyFacts } from './lib/sec.mjs'
import { isFund } from '../src/utils/quality.js'
import { changeSinceReport, companyFundamentals, applySplits, yearLow, valueLevels, valueRatios, valueChecks, ownRange, shareAbove } from '../src/utils/valueLevels.js'

const tickers = (process.env.TICKERS || 'NOW,MSFT,AAPL,JPM,INTC').split(',').map((s) => s.trim().toUpperCase()).filter(Boolean)
const today = new Date().toISOString().slice(0, 10)
const usd = (x) => (x == null ? '—' : `${x < 0 ? '−' : ''}$${Math.abs(x) >= 1e9 ? (Math.abs(x) / 1e9).toFixed(2) + 'B' : (Math.abs(x) / 1e6).toFixed(0) + 'M'}`)
const px = (x) => (x == null ? '—' : `$${x.toFixed(2)}`)
const ciks = await cikMap()

async function splitsOf(tk) {
  const { body, error } = await yahooJson(`/v8/finance/chart/${encodeURIComponent(tk.replace(/\./g, '-'))}?range=10y&interval=3mo&events=split`)
  if (!body) throw new Error(error ?? 'no answer')
  const ev = body?.chart?.result?.[0]?.events?.splits ?? {}
  return Object.values(ev).map((s) => ({ date: new Date(s.date * 1000).toISOString().slice(0, 10), ratio: s.numerator / s.denominator })).filter((s) => s.ratio > 0)
}

for (const tk of tickers) {
  console.log(`\n=== ${tk}`)
  if (isFund(tk)) { console.log('  fund: 52-week low only'); continue }
  let bars = []
  try { bars = await dailyBars(tk) } catch (e) { console.log(`  bars: ${e.message}`) }
  const close = bars.at(-1)?.c ?? null
  const low = yearLow(bars)
  if (!ciks.get(tk)) { console.log('  not an SEC filer'); continue }
  const facts = (await companyFacts([tk], ciks)).facts.get(tk)
  let f = companyFundamentals(facts, today)
  if (!f.known) { console.log(`  ${f.why}`); continue }
  let splits = null
  try { splits = await splitsOf(tk) } catch (e) { console.log(`  splits: ${e.message}`) }
  console.log(`  ${facts.entityName} · ${f.kind} · fiscal year to ${f.end}, filed ${f.filed} · shares ${f.shares == null ? '—' : (f.shares / 1e6).toFixed(1) + 'M'} (filed ${f.sharesFiled ?? '—'})`)
  console.log(`  splits (10y): ${splits == null ? 'unavailable' : splits.length ? splits.map((s) => `${s.date} ×${s.ratio}`).join(', ') : 'none'}`)
  f = applySplits(f, splits ?? [])
  if (f.splitFactor) console.log(`  share count restated ×${f.splitFactor} → ${(f.shares / 1e6).toFixed(1)}M`)
  console.log(`  FCF ${usd(f.fcf)} · stock pay ${usd(f.sbc)} · FCF after pay ${usd(f.fcfAfterPay)} · net income ${usd(f.netIncome)} · equity ${usd(f.equity)} · debt ${usd(f.debt)}`)
  // Every investing outflow tagged for the latest fiscal year (2026-12-04: Comcast
  // reports software / intangibles apart from equipment — is it left out of capex?).
  const gaap = facts?.facts?.['us-gaap'] ?? {}
  const outs = Object.entries(gaap).filter(([k]) => /^Payments(To|For)/.test(k)).map(([k, v]) => {
    const hit = (v.units?.USD ?? []).filter((x) => /^10-K/.test(x.form ?? '') && x.end === f.end && x.start && (Date.parse(x.end) - Date.parse(x.start)) / 864e5 > 330)
      .sort((a, b) => b.filed.localeCompare(a.filed))[0]
    return hit ? [k, hit.val] : null
  }).filter(Boolean).sort((a, b) => b[1] - a[1]).slice(0, 12)
  // Every debt / borrowing balance tagged at the fiscal year end (2026-12-04: CMCSA read $0 debt).
  const debts = Object.entries(gaap).filter(([k]) => /Debt|Borrowing|NotesPayable|CommercialPaper/.test(k)).map(([k, v]) => {
    const hit = (v.units?.USD ?? []).filter((x) => /^10-K/.test(x.form ?? '') && x.end === f.end && !x.start).sort((a, b) => b.filed.localeCompare(a.filed))[0]
    return hit ? [k, hit.val] : null
  }).filter(Boolean).sort((a, b) => b[1] - a[1]).slice(0, 14)
  console.log(`  debt balances tagged at ${f.end}: ${debts.map(([k, v]) => `${k} ${usd(v)}`).join(' · ') || 'none'}`)
  console.log(`  investing outflows tagged for ${f.end}: ${outs.map(([k, v]) => `${k} ${usd(v)}`).join(' · ') || 'none'}`)
  console.log(`  FCF by year: ${f.years.map((y) => `${y.end.slice(0, 4)} ${usd(y.fcf)}`).join(' · ')}`)
  const r = valueRatios(f, close)
  console.log(`  close ${px(close)} · 52-week low ${px(low?.price)} (${low?.t ?? '—'}) · FCF/share ${px(r.fps)} (after pay ${px(r.fpsAfterPay)}) · book/share ${px(r.bvps)} · P/FCF ${r.pfcf?.toFixed(1) ?? '—'} · P/B ${r.pb?.toFixed(2) ?? '—'}`)
  for (const l of valueLevels(f, { close, low: low?.price ?? null })) console.log(`    ${l.at ? '●' : '○'} ${l.label.padEnd(14)} ${px(l.price).padStart(10)}  close ${l.gap == null ? '—' : `${(l.gap * 100).toFixed(1)}% ${l.gap >= 0 ? 'above' : 'below'}`}`)
  const per = (h) => (h.shares > 0 ? (f.kind === 'financial' ? h.equity : h.fcf) / h.shares : null)
  console.log(`  reports on file (${f.kind === 'financial' ? 'book' : 'FCF'}/share after splits): ${f.history.map((h) => `${h.from} ${px(per(h))} [${h.shares == null ? '—' : (h.shares / 1e6).toFixed(0) + 'M'}]`).join(' · ')}`)
  const own = ownRange(f, bars)
  if (own) console.log(`  own range since ${own.since} (${own.days} days, ${(own.blank * 100).toFixed(0)}% blank): low ${own.low.toFixed(1)}× · typical ${own.mid.toFixed(1)}× · high ${own.high.toFixed(1)}× → ${own.levels.map((l) => px(l.price)).reverse().join(' / ')} · today lower than ${((shareAbove(own, own.metric === 'cf' ? r.pfcf : r.pb) ?? 0) * 100).toFixed(0)}% of days`)
  else console.log(`  own range: not available (${bars.length} bars)`)
  if (f.cash) console.log(`  cash ${usd(f.cash.cash)} at ${f.cash.end} · latest quarter OCF ${usd(f.cash.burn)} · cover shares ${f.cash.sharesOut == null ? '—' : (f.cash.sharesOut / 1e6).toFixed(1) + 'M'} (filed ${f.cash.sharesOutFiled ?? '—'}) → cash/share ${px(r.cps)} · used/share ${px(r.burnps)}`)
  console.log(`  changed since report: ${JSON.stringify(changeSinceReport(f))} · since ${JSON.stringify(f.since)}`)
  console.log(`  checks: ${valueChecks(f).map((c) => `${c.key} ${c.ok === true ? 'met' : c.ok === false ? 'NOT met' : 'no data'}`).join(' · ')}`)
}
