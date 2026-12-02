// npm run valuelevels:check — src/utils/valueLevels.js
import { companyFundamentals, applySplits, yearLow, valueLevels, valueRatios, valueChecks, isFinancialFacts, VALUE } from '../src/utils/valueLevels.js'
let pass = 0, fail = 0
const ok = (name, cond) => { if (cond) pass++; else { fail++; console.log('FAIL', name) } }
const close = (a, b) => Math.abs(a - b) < 1e-9
const fy = (y, val, filed = `${y}-02-20`, form = '10-K') => ({ start: `${y - 1}-01-01`, end: `${y - 1}-12-31`, val, form, fp: 'FY', filed })
const inst = (y, val, filed = `${y}-02-20`) => ({ end: `${y - 1}-12-31`, val, form: '10-K', filed })
const co = (o) => ({ facts: { 'us-gaap': Object.fromEntries(Object.entries(o).map(([k, [unit, rows]]) => [k, { units: { [unit]: rows } }])) } })
const years = (vals) => vals.map((v, i) => fy(2023 + i, v))

// A healthy company: FCF 300 → 350 → 400 → 500 (latest FY2025), 100 shares, equity 4,000.
const base = {
  NetCashProvidedByUsedInOperatingActivities: ['USD', years([400, 450, 500, 600])],
  PaymentsToAcquirePropertyPlantAndEquipment: ['USD', years([100, 100, 100, 100])],
  ShareBasedCompensation: ['USD', years([40, 40, 50, 50])],
  NetIncomeLoss: ['USD', years([300, 350, 400, 500])],
  WeightedAverageNumberOfDilutedSharesOutstanding: ['shares', years([100, 100, 100, 100])],
  StockholdersEquity: ['USD', [inst(2025, 3500), inst(2026, 4000)]],
  LongTermDebt: ['USD', [inst(2026, 1000)]],
}
const f = companyFundamentals(co(base), '2026-06-01')
ok('latest fiscal year, free cash flow = operating cash flow − capex', f.known && f.kind === 'company' && f.end === '2025-12-31' && f.fcf === 500 && f.shares === 100)
ok('stock pay taken off separately', f.sbc === 50 && f.fcfAfterPay === 450)
ok('equity and debt at the fiscal year end', f.equity === 4000 && f.debt === 1000 && f.netIncome === 500)
ok('four years, oldest first', f.years.map((y) => y.fcf).join() === '300,350,400,500')
ok('point in time: before the 2026 report only FY2024 counts', companyFundamentals(co(base), '2026-01-15').fcf === 400)
ok('nothing filed → unknown', !companyFundamentals(co(base), '2022-06-01').known && !companyFundamentals(null, '2026-06-01').known)
// Capex reported negative (some filers) is still subtracted.
const neg = companyFundamentals(co({ ...base, PaymentsToAcquirePropertyPlantAndEquipment: ['USD', years([-100, -100, -100, -100])] }), '2026-06-01')
ok('capex sign does not matter', neg.fcf === 500)

// Per-share figures and the lines. Close 50: P/FCF 10, book $40 → P/B 1.25.
const r = valueRatios(f, 50)
ok('per-share figures', close(r.fps, 5) && close(r.fpsAfterPay, 4.5) && close(r.bvps, 40) && close(r.pfcf, 10) && close(r.pb, 1.25))
const lv = valueLevels(f, { close: 50, low: 40 })
ok('four lines, highest first', lv.map((l) => l.key).join() === 'cf15,cf10,book,low' && lv.map((l) => l.price).join() === '75,50,40,40')
ok('at or under 15× and 10× cash flow; not book (1.25×) or the low (25% above)', lv.map((l) => l.at).join() === 'true,true,false,false')
ok('gap = close vs the level', close(lv[0].gap, 50 / 75 - 1) && close(lv[3].gap, 0.25))
ok('book counts within 1.2×, the low within 5%', valueLevels(f, { close: 48, low: 46 }).filter((l) => l.at).map((l) => l.key).join() === 'cf15,cf10,low,book')
ok('boundaries', valueLevels(f, { close: 42, low: 40 }).find((l) => l.key === 'low').at && !valueLevels(f, { close: 42.01, low: 40 }).find((l) => l.key === 'low').at)
ok('no close → levels without at / gap', valueLevels(f, { low: 40 }).every((l) => !l.at && l.gap === null))

// Health checks.
const byKey = (rows) => Object.fromEntries(rows.map((x) => [x.key, x]))
const c = byKey(valueChecks(f))
ok('healthy company passes all four', ['cash', 'growth', 'debt', 'backing'].every((k) => c[k].ok === true))
ok('check figures', close(c.cash.avg3, (350 + 400 + 500) / 3) && c.growth.base === 300 && c.growth.positive === 4 && close(c.debt.ratio, 0.25) && close(c.backing.ratio, 1))
const mk = (o) => byKey(valueChecks(companyFundamentals(co({ ...base, ...o }), '2026-06-01')))
ok('cash burner fails cash, never gets a cash-flow line', mk({ NetCashProvidedByUsedInOperatingActivities: ['USD', years([400, 450, 500, -200])] }).cash.ok === false
  && !valueLevels(companyFundamentals(co({ ...base, NetCashProvidedByUsedInOperatingActivities: ['USD', years([400, 450, 500, -200])] }), '2026-06-01'), { close: 50, low: 40 }).some((l) => l.key.startsWith('cf')))
ok('negative 3-year average fails cash', mk({ NetCashProvidedByUsedInOperatingActivities: ['USD', years([400, -900, -900, 600])] }).cash.ok === false)
ok('below the level of 3 years ago fails growth', mk({ NetCashProvidedByUsedInOperatingActivities: ['USD', years([900, 450, 500, 600])] }).growth.ok === false)
ok('positive in only 2 of 4 years fails growth', mk({ NetCashProvidedByUsedInOperatingActivities: ['USD', years([50, 60, 80, 1500])], PaymentsToAcquirePropertyPlantAndEquipment: ['USD', years([100, 100, 40, 100])] }).growth.ok === false)
ok('debt at 1.5× equity fails (limit is under 1.5×)', mk({ LongTermDebt: ['USD', [inst(2026, 6000)]] }).debt.ok === false)
const negEq = companyFundamentals(co({ ...base, StockholdersEquity: ['USD', [inst(2026, -1000)]] }), '2026-06-01')
ok('negative equity: fails debt, no book line, no P/B', byKey(valueChecks(negEq)).debt.ok === false && byKey(valueChecks(negEq)).debt.negativeEquity
  && !valueLevels(negEq, { close: 50, low: 40 }).some((l) => l.key === 'book') && valueRatios(negEq, 50).pb === null)
ok('50¢ of cash per $1 of profit fails backing', mk({ NetIncomeLoss: ['USD', years([300, 350, 400, 1000])] }).backing.ok === false)
ok('a net loss fails backing', mk({ NetIncomeLoss: ['USD', years([300, 350, 400, -50])] }).backing.ok === false)
const short = byKey(valueChecks(companyFundamentals(co({ ...base, NetCashProvidedByUsedInOperatingActivities: ['USD', years([400, 450, 500, 600]).slice(-2)] }), '2026-06-01')))
ok('two years on file → cash and growth unknown, not failed', short.cash.ok === null && short.growth.ok === null)

// Shares: missing or zero → no per-share lines, no crash.
const noShares = companyFundamentals(co({ ...base, WeightedAverageNumberOfDilutedSharesOutstanding: ['shares', years([100, 100, 100, 0])] }), '2026-06-01')
ok('zero shares → only the 52-week low', noShares.shares === null && valueLevels(noShares, { close: 50, low: 40 }).map((l) => l.key).join() === 'low')
const stale = companyFundamentals(co({ ...base, WeightedAverageNumberOfDilutedSharesOutstanding: ['shares', years([100, 100, 100, 100]).slice(0, 3)] }), '2026-06-01')
ok('an older year\'s share count is never used', stale.shares === null)

// Splits after the report was filed restate the share count.
const split = applySplits(f, [{ date: '2025-06-01', ratio: 2 }, { date: '2026-05-01', ratio: 5 }])
ok('only splits after the filing count', split.shares === 500 && split.splitFactor === 5 && close(valueRatios(split, 10).fps, 1))
ok('no splits → unchanged', applySplits(f, []) === f && applySplits(f, null) === f)

// Banks and insurers: book value and the low only, their own two checks.
const bank = co({ ...base, Deposits: ['USD', [inst(2026, 90000)]], LongTermDebt: ['USD', [inst(2026, 40000)]] })
const bf = companyFundamentals(bank, '2026-06-01')
ok('a bank is detected from its record', isFinancialFacts(bank) && !isFinancialFacts(co(base)) && bf.kind === 'financial')
ok('bank: no cash-flow lines or multiples', valueLevels(bf, { close: 40, low: 30 }).map((l) => l.key).join() === 'book,low' && valueRatios(bf, 40).pfcf === null && valueRatios(bf, 40).fps === null)
ok('bank: profit and equity checks, no leverage check', valueChecks(bf).map((x) => `${x.key}:${x.ok}`).join() === 'profit:true,equity:true')

// 52-week low from daily bars.
const bars = Array.from({ length: 300 }, (_, i) => ({ t: `d${i}`, o: 50, h: 51, l: i === 10 ? 20 : i === 200 ? 35 : 45, c: 50 }))
ok('52-week low reads the last 252 bars only', yearLow(bars).price === 35 && yearLow(bars).t === 'd200' && yearLow([]) === null)
ok('unknown record → no checks, only the low line', valueChecks({ known: false }).length === 0 && valueLevels({ known: false }, { close: 50, low: 40 }).map((l) => l.key).join() === 'low')
ok('defaults', VALUE.multiples.join() === '15,10' && VALUE.bookAt === 1.2 && VALUE.debtToEquityMax === 1.5)

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
