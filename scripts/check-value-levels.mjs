// npm run valuelevels:check — src/utils/valueLevels.js
import { changeSinceReport, SINCE, companyFundamentals, applySplits, yearLow, valueLevels, valueRatios, valueChecks, isFinancialFacts, ownRange, shareAbove, peerRow, peerRange, cashPosition, impliedGrowth, sizeGroup, baseRate, VALUE, OWN, PEER } from '../src/utils/valueLevels.js'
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
const noDebt = { ...base }; delete noDebt.LongTermDebt
const dOf = (extra) => companyFundamentals(co({ ...noDebt, ...extra }), '2026-06-01').debt
ok('total debt incl. leases is read first (CMCSA)', dOf({ DebtAndCapitalLeaseObligations: ['USD', [inst(2026, 1200)]], LongTermDebt: ['USD', [inst(2026, 900)]] }) === 1200)
ok('no total → noncurrent + current (XOM)', dOf({ LongTermDebtAndCapitalLeaseObligations: ['USD', [inst(2026, 700)]], DebtCurrent: ['USD', [inst(2026, 200)]] }) === 900)
ok('an older balance never stands in (KO)', dOf({ LongTermDebt: ['USD', [inst(2025, 800)]] }) === null)
ok('no debt on file → unknown, debt check has no data', (() => { const g = companyFundamentals(co(noDebt), '2026-06-01'); return g.debt === null && valueChecks(g).find((c) => c.key === 'debt').ok === null })())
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


// --- Against its own history ---
ok('one history row per annual report, with the day it was first filed', f.history.length === 4 && f.history.map((h) => h.from).join() === '2023-02-20,2024-02-20,2025-02-20,2026-02-20' && f.history[0].fcf === 300 && f.history[3].shares === 100)
// A later report restating an old year keeps that year's first filing date but brings the restated count.
const restated = companyFundamentals(co({ ...base, WeightedAverageNumberOfDilutedSharesOutstanding: ['shares', [...years([100, 100, 100, 100]), fy(2023, 500, '2026-02-20')]] }), '2026-06-01')
ok('a restated share count keeps the first filing date', restated.history[0].from === '2023-02-20' && restated.history[0].shares === 500 && restated.history[0].sharesFiled === '2026-02-20')
// Weekday bars from a start date at a fixed close.
const wk = (start, n, c) => { const out = []; for (let d = 0; out.length < n; d++) { const dt = new Date(Date.parse(`${start}T00:00:00Z`) + d * 86400e3); if (dt.getUTCDay() % 6) out.push({ t: dt.toISOString().slice(0, 10), o: c, h: c, l: c, c }) } return out }
// f: FCF/share 3 (FY2022, from 2023-02-20) → 3.5 → 4 → 5. Close 60 throughout → multiples 20, 17.1, 15, 12.
const hb = wk('2023-01-02', 900, 60)
const own = ownRange(f, hb)
ok('days before the first report on file are skipped', own && own.since === '2023-02-20' && own.days < 900 && own.days > 850)
ok('multiples follow the report on file each day', close(own.sorted[0], 12) && close(own.sorted.at(-1), 20) && own.metric === 'cf' && close(own.base, 5))
ok('low / typical / high are the 5th / 50th / 95th percentile', close(own.low, 12) && close(own.high, 20) && own.mid > 12 && own.mid < 20 && OWN.lo === 0.05 && OWN.hi === 0.95)
ok('levels price each multiple on today\'s figure, highest first', own.levels.map((l) => l.key).join() === 'ownHigh,ownMid,ownLow' && close(own.levels[0].price, 100) && close(own.levels[2].price, 60) && own.levels[2].label === '3-yr cheapest vs cash flow' && own.levels[2].mult === 12 && own.years === 3)
ok('share of days above a multiple', shareAbove(own, 11) === 1 && shareAbove(own, 20) === 0 && shareAbove(own, 16) > 0.3 && shareAbove(own, 16) < 0.8 && shareAbove(null, 16) === null)
ok('under a year of days → nothing shown', ownRange(f, hb.slice(0, 200)) === null && ownRange(f, []) === null && ownRange({ known: false }, hb) === null)
ok('split history unchecked → no own range (an old share count could be on the wrong basis)', ownRange({ ...f, splitsChecked: false }, hb) === null && ownRange({ ...f, splitsChecked: true }, hb) !== null)
// A cash-burning year has no multiple on its days; they count as blank, not as zero.
const burnYear = { ...f, history: f.history.map((h, i) => (i === 1 ? { ...h, fcf: -50 } : h)) }
const ob = ownRange(burnYear, hb)
ok('negative cash-flow days carry no multiple', ob && ob.blank > 0.2 && ob.blank < 0.4 && ob.days < own.days && ob.sorted.every((m) => m > 0))
ok('today\'s cash flow negative → no own range', ownRange({ ...f, fcf: -10 }, hb) === null)
// Splits: a 5-for-1 after the FY2023 report restates the first two rows only (the later reports were filed after it).
const sp = applySplits(f, [{ date: '2024-06-03', ratio: 5 }])
ok('each past report is restated for splits after its own filing', sp.history.map((h) => h.shares).join() === '500,500,100,100' && sp.shares === 100 && !sp.splitFactor && sp !== f)
// Banks and insurers range on book value.
const bo = ownRange(bf, hb)
ok('a bank ranges on price-to-book', bo && bo.metric === 'book' && close(bo.base, 40) && bo.levels[0].label.endsWith('priciest vs book') && close(bo.sorted.at(-1), 60 / 35))


// --- Against its group ---
ok('a company\'s peer row carries both multiples', (() => { const r = peerRow({ ...f, splitsChecked: true }, 50); return r && r.kind === 'company' && close(r.pfcf, 10) && close(r.pb, 1.25) && r.fcf_negative === false && r.fiscal_end === '2025-12-31' })())
ok('a cash burner has no cash-flow multiple and is marked', (() => { const r = peerRow({ ...f, fcf: -10 }, 50); return r && r.pfcf === null && r.fcf_negative === true && close(r.pb, 1.25) })())
ok('a bank\'s peer row has book only', (() => { const r = peerRow(bf, 40); return r && r.kind === 'financial' && r.pfcf === null && close(r.pb, 1) && r.fcf_negative === false })())
ok('no row without a checked split history, a close or a known record', peerRow({ ...f, splitsChecked: false }, 50) === null && peerRow(f, null) === null && peerRow({ known: false }, 50) === null)
const grp = [8, 10, 12, 14, 16, 18, 20, 22, 24].map((m, i) => ({ ticker: `P${i}`, kind: 'company', pfcf: m, pb: m / 5, fcf_negative: false }))
const withSelf = [...grp, { ticker: 'SELF', kind: 'company', pfcf: 500, pb: 9 }, { ticker: 'BURN', kind: 'company', pfcf: null, pb: 2, fcf_negative: true }, { ticker: 'BANK', kind: 'financial', pfcf: null, pb: 1.1 }]
const pr = peerRange(withSelf, { ticker: 'SELF', metric: 'cf', base: 5 })
ok('group range leaves the stock itself and other kinds out', pr && pr.n === 9 && pr.none === 1 && pr.sorted.at(-1) === 24)
ok('lower quarter / typical / upper quarter', pr.low === 12 && pr.mid === 16 && pr.high === 20 && PEER.lo === 0.25 && PEER.hi === 0.75)
ok('group multiples priced on the stock\'s own figure', pr.levels.map((l) => l.key).join() === 'peerHigh,peerMid,peerLow' && close(pr.levels[1].price, 80) && pr.levels[1].label === 'Peers’ typical vs cash flow' && pr.levels[1].mult === 16)
ok('rank within the group', shareAbove(pr, 9) > 0.85 && shareAbove(pr, 30) === 0)
ok('under 6 peers with a multiple → nothing shown', peerRange(withSelf.slice(0, 5), { ticker: 'SELF', metric: 'cf', base: 5 }) === null && peerRange([], { ticker: 'SELF', metric: 'cf', base: 5 }) === null && peerRange(withSelf, { ticker: 'SELF', metric: 'book', base: 40 }) === null)
const banks = [0.8, 0.9, 1.0, 1.1, 1.2, 1.3, 1.5].map((m, i) => ({ ticker: `B${i}`, kind: 'financial', pfcf: null, pb: m }))
ok('banks compare on price-to-book', (() => { const b = peerRange(banks, { ticker: 'B9', metric: 'book', base: 40 }); return b && b.n === 7 && b.mid === 1.1 && close(b.levels[1].price, 44) && b.levels[1].label === 'Peers’ typical vs book' && b.levels[1].mult === 1.1 })())

// Cash per share (pre-revenue): burns cash, so no cash-flow lines; cash per share
// from the latest balance sheet (a 10-Q) and the latest cover share count.
const q = (end, val, filed, form = '10-Q') => ({ end, val, form, filed })
const dur = (start, end, val, filed, form = '10-Q') => ({ start, end, val, form, filed })
const burner = co({
  ...base,
  NetCashProvidedByUsedInOperatingActivities: ['USD', [...years([-300, -350, -400, -500]),
    dur('2026-01-01', '2026-03-31', -120, '2026-05-05'), dur('2026-01-01', '2026-06-30', -250, '2026-08-05')]],
  CashAndCashEquivalentsAtCarryingValue: ['USD', [inst(2026, 2000), q('2026-03-31', 1800, '2026-05-05'), q('2026-06-30', 1600, '2026-08-05')]],
  StockholdersEquity: ['USD', [inst(2026, 1500)]],
})
burner.facts.dei = { EntityCommonStockSharesOutstanding: { units: { shares: [{ end: '2026-04-30', val: 160, filed: '2026-05-05' }, { end: '2026-07-31', val: 200, filed: '2026-08-05' }] } } }
const pf = companyFundamentals(burner, '2026-09-01')
ok('short-term investments on the same balance sheet count', (() => { const b2 = co({ ...burner.facts['us-gaap'] && {}, ...Object.fromEntries(Object.entries(burner.facts['us-gaap']).map(([k, v]) => [k, [Object.keys(v.units)[0], Object.values(v.units)[0]]])), ShortTermInvestments: ['USD', [q('2026-06-30', 400, '2026-08-05'), q('2026-03-31', 999, '2026-05-05')]] }); b2.facts.dei = burner.facts.dei; const x = companyFundamentals(b2, '2026-09-01').cash; return x.cash === 2000 && x.cashOnly === 1600 && x.investments === 400 })())
ok('investments from another date are not added', (() => { const b3 = co({ ...Object.fromEntries(Object.entries(burner.facts['us-gaap']).map(([k, v]) => [k, [Object.keys(v.units)[0], Object.values(v.units)[0]]])), ShortTermInvestments: ['USD', [q('2026-03-31', 999, '2026-05-05')]] }); b3.facts.dei = burner.facts.dei; return companyFundamentals(b3, '2026-09-01').cash.cash === 1600 })())
ok('a stale cover share count is dropped', (() => { const b4 = co(Object.fromEntries(Object.entries(burner.facts['us-gaap']).map(([k, v]) => [k, [Object.keys(v.units)[0], Object.values(v.units)[0]]]))); b4.facts.dei = { EntityCommonStockSharesOutstanding: { units: { shares: [{ end: '2022-02-01', val: 9, filed: '2022-02-28' }] } } }; const x = companyFundamentals(b4, '2026-09-01'); return x.cash.sharesOut === null && close(valueRatios(x, 6).cps, 1600 / 100) })())
ok('cash position: latest 10-Q cash, quarter burn, cover shares', pf.cash && pf.cash.cash === 1600 && pf.cash.end === '2026-06-30' && pf.cash.burn === -130 && pf.cash.sharesOut === 200)
ok('point in time: before the Aug 10-Q, the May one', (() => { const p2 = companyFundamentals(burner, '2026-06-01'); return p2.cash.cash === 1800 && p2.cash.burn === -120 && p2.cash.sharesOut === 160 })())
const pcr = valueRatios(pf, 6)
ok('cash per share uses the cover share count', close(pcr.cps, 8) && close(pcr.burnps, 0.65))
const plv = valueLevels(pf, { close: 6, low: 5 })
ok('burner: no cash-flow lines, a cash-per-share line', !plv.some((l) => l.key.startsWith('cf')) && plv.some((l) => l.key === 'cash' && close(l.price, 8) && l.at === true))
ok('profitable company: no cash-per-share line', !valueLevels(f, { close: 50, low: 40 }).some((l) => l.key === 'cash'))
ok('no cash figure → no cash position', cashPosition(co(base), '2026-06-01') === null)
const pfSplit = applySplits(pf, [{ date: '2026-08-20', ratio: 2 }])
ok('split after the cover restates its share count', pfSplit.cash.sharesOut === 400 && close(valueRatios(pfSplit, 3).cps, 4))
ok('split before the cover leaves it', applySplits(pf, [{ date: '2026-08-01', ratio: 2 }]).cash.sharesOut === 200)
ok('bank: no cash-per-share line', (() => { const b = companyFundamentals(co({ ...base, Deposits: ['USD', [inst(2026, 90000)]], CashAndCashEquivalentsAtCarryingValue: ['USD', [inst(2026, 500)]], NetCashProvidedByUsedInOperatingActivities: ['USD', years([-1, -1, -1, -1])] }), '2026-06-01'); return !valueLevels(b, { close: 10 }).some((l) => l.key === 'cash') })())

// A share count tagged in millions (MCD 2025: 716.8) is dropped; the 10-K cover count stands in.
const mcd = co({ ...base, WeightedAverageNumberOfDilutedSharesOutstanding: ['shares', [...years([100e6, 100e6, 100e6]), fy(2026, 100)]] })
ok('without a cover count the slip can\'t be seen', companyFundamentals(mcd, '2026-06-01').shares === 100)
mcd.facts.dei = { EntityCommonStockSharesOutstanding: { units: { shares: [{ end: '2026-01-31', val: 99e6, filed: '2026-02-20' }] } } }
const mf = companyFundamentals(mcd, '2026-06-01')
ok('a count tagged in millions is dropped; the 10-K cover count stands in', mf.shares === 99e6 && mf.sharesFiled === '2026-02-20')
ok('the history keeps the good years', mf.history.filter((h) => h.shares === 100e6).length === 3)

// No capital spending on file → free cash flow unknown, not operating cash flow.
const noCap = { ...base }; delete noCap.PaymentsToAcquirePropertyPlantAndEquipment
const nc = companyFundamentals(co(noCap), '2026-06-01')
ok('no capex → fcf unknown', nc.fcf === null && nc.years.every((y) => y.fcf === null) && nc.fcfAfterPay === null)
ok('no capex → no cash-flow or cash lines', !valueLevels(nc, { close: 50, low: 40 }).some((l) => l.key.startsWith('cf') || l.key === 'cash'))
ok('no capex → cash-flow checks have no data', (() => { const c = byKey(valueChecks(nc)); return c.cash.ok === null && c.growth.ok === null && c.backing.ok === null && c.debt.ok === true })())
ok('oil capex tag is read', companyFundamentals(co({ ...noCap, PaymentsToAcquireOilAndGasPropertyAndEquipment: ['USD', years([100, 100, 100, 100])] }), '2026-06-01').fcf === 500)
ok('telecom capex tag is read (VZ)', companyFundamentals(co({ ...noCap, PaymentsToAcquireOtherProductiveAssets: ['USD', years([100, 100, 100, 100])] }), '2026-06-01').fcf === 500)
ok('software / intangibles under half of capex are subtracted too (CMCSA)', companyFundamentals(co({ ...base, PaymentsToAcquireIntangibleAssets: ['USD', years([30, 30, 30, 30])] }), '2026-06-01').fcf === 470)
ok('a purchase half of capex or more is a one-off (spectrum), left out', companyFundamentals(co({ ...base, PaymentsToAcquireIntangibleAssets: ['USD', years([80, 80, 80, 80])] }), '2026-06-01').fcf === 500)
ok('intangibles alone are not capex', companyFundamentals(co({ ...noCap, PaymentsToAcquireIntangibleAssets: ['USD', years([30, 30, 30, 30])] }), '2026-06-01').fcf === null)

// …and a count a thousand times over the cover count (PKG 2025: 89,213M vs 89M).
const pkg = co({ ...base, WeightedAverageNumberOfDilutedSharesOutstanding: ['shares', [...years([100e6, 100e6, 100e6]), fy(2026, 100e9)]] })
pkg.facts.dei = { EntityCommonStockSharesOutstanding: { units: { shares: [{ end: '2026-01-31', val: 99e6, filed: '2026-02-20' }] } } }
ok('a count tagged a thousand times too large is dropped for the cover count', companyFundamentals(pkg, '2026-06-01').shares === 99e6)


// Changed since the report (GPN after Worldpay): cover shares +10%, debt +50% at a later 10-Q.
const withDei = (o, covers) => { const c = co(o); c.facts.dei = { EntityCommonStockSharesOutstanding: { units: { shares: covers } } }; return c }
const cov = (end, val, filed) => ({ end, val, filed })
const deal = withDei({ ...base, LongTermDebt: ['USD', [inst(2026, 1000), { end: '2026-09-30', val: 1500, form: '10-Q', filed: '2026-11-05' }]] },
  [cov('2026-01-31', 100, '2026-02-20'), cov('2026-10-31', 110, '2026-11-05')])
const fd = companyFundamentals(deal, '2026-12-01')
const ch = changeSinceReport(fd)
ok('since the report: shares +10%, debt +50% at the latest quarter', ch && Math.abs(ch.shares - 0.1) < 1e-9 && Math.abs(ch.debt - 0.5) < 1e-9 && ch.debtEnd === '2026-09-30' && ch.sharesNowFiled === '2026-11-05')
ok('small moves are not flagged', changeSinceReport(companyFundamentals(withDei({ ...base, LongTermDebt: ['USD', [inst(2026, 1000), { end: '2026-09-30', val: 1100, form: '10-Q', filed: '2026-11-05' }]] },
  [cov('2026-01-31', 100, '2026-02-20'), cov('2026-10-31', 103, '2026-11-05')]), '2026-12-01')) === null)
ok('only the moves past the thresholds are filled in', (() => { const c = changeSinceReport(companyFundamentals(withDei(base, [cov('2026-01-31', 100, '2026-02-20'), cov('2026-10-31', 112, '2026-11-05')]), '2026-12-01')); return c && c.debt === null && c.shares > 0.11 })())
ok('shares the levels use vs the latest cover: a deal closed before the 10-K was filed still counts (GPN)', (() => { const c = changeSinceReport(companyFundamentals(withDei(base, [cov('2026-01-31', 116, '2026-02-20'), cov('2026-10-31', 110, '2026-11-05')]), '2026-12-01')); return c && Math.abs(c.shares - 0.1) < 1e-9 })())
ok('a split after the report is not new shares', changeSinceReport(applySplits(companyFundamentals(withDei(base, [cov('2026-01-31', 100, '2026-02-20'), cov('2026-10-31', 400, '2026-11-05')]), '2026-12-01'), [{ date: '2026-06-01', ratio: 4 }])) === null)
ok('no later filing → nothing', changeSinceReport(companyFundamentals(withDei(base, [cov('2026-01-31', 100, '2026-02-20')]), '2026-12-01')) === null && changeSinceReport(null) === null && SINCE.shares === 0.08)

// A spin-off or a business newly reported as discontinued after the report (APTV, Apr 2026).
const rev = { Revenues: ['USD', years([1000, 1000, 1000, 1000])] }
const qx = (start, end, val, filed) => ({ start, end, val, form: '10-Q', filed })
const spun = companyFundamentals(co({ ...base, ...rev, StockholdersEquityNoteSpinoffTransaction: ['USD', [qx('2026-01-01', '2026-06-30', -900, '2026-08-01')]] }), '2026-12-01')
ok('a spin-off after the report is flagged', changeSinceReport(spun)?.disposal?.how === 'spinoff' && changeSinceReport(spun).disposal.filed === '2026-08-01')
ok('a tiny spin-off is not', changeSinceReport(companyFundamentals(co({ ...base, ...rev, StockholdersEquityNoteSpinoffTransaction: ['USD', [qx('2026-01-01', '2026-06-30', -50, '2026-08-01')]] }), '2026-12-01')) === null)
const disc = companyFundamentals(co({ ...base, ...rev, DisposalGroupIncludingDiscontinuedOperationRevenue: ['USD', [qx('2026-01-01', '2026-03-31', 300, '2026-05-01')]] }), '2026-12-01')
ok('a business newly reported as discontinued is flagged', changeSinceReport(disc)?.disposal?.how === 'discontinued')
ok('discontinued already in the annual report is not new', changeSinceReport(companyFundamentals(co({ ...base, ...rev, DisposalGroupIncludingDiscontinuedOperationRevenue: ['USD', [fy(2026, 400), qx('2026-01-01', '2026-03-31', 100, '2026-05-01')]] }), '2026-12-01')) === null)
ok('a small discontinued piece is not flagged', changeSinceReport(companyFundamentals(co({ ...base, ...rev, DisposalGroupIncludingDiscontinuedOperationRevenue: ['USD', [qx('2026-01-01', '2026-03-31', 5, '2026-05-01')]] }), '2026-12-01')) === null)
{ const g = impliedGrowth(216); ok('priced for: 216× → ~24% a year flat, ~37% for a 10% return', Math.abs(g.flat - 0.240) < 0.002 && Math.abs(g.withReturn - 0.364) < 0.003) }
{ const g = impliedGrowth(25); ok('priced for: 25× needs no growth for a flat price', Math.abs(g.flat) < 1e-9) }
ok('priced for: no multiple → nothing', impliedGrowth(null) === null && impliedGrowth(-5) === null)
{ const rates = { sizes: ['under $100M', '$100M–$1B', '$1B–$10B', '$10B+'], groups: { 'fcf|5|$1B–$10B': { n: 1000, q: Array.from({ length: 101 }, (_, i) => -0.5 + i / 100) } } }
  ok('size group by free cash flow', sizeGroup(rates, 2e9) === '$1B–$10B' && sizeGroup(rates, 5e7) === 'under $100M' && sizeGroup(rates, 2e10) === '$10B+' && sizeGroup(rates, -1) === null)
  const r = baseRate(rates, { years: 5, size: '$1B–$10B', growth: 0.24 })
  ok('base rate: share at or above the bar (uniform −50%…+50% → 26%)', Math.abs(r.share - 0.26) < 0.011 && r.n === 1000)
  ok('base rate: past both ends', baseRate(rates, { years: 5, size: '$1B–$10B', growth: 0.9 }).share === 0 && baseRate(rates, { years: 5, size: '$1B–$10B', growth: -0.9 }).share === 1)
  ok('base rate: no group → null', baseRate(rates, { years: 10, size: '$1B–$10B', growth: 0.2 }) === null) }
console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
