// Value levels on the entry chart (owner, 2026-12-02: "I need to know what
// these fundamental levels for every stock"). Four prices a company's own
// numbers put under a stock, drawn as lines on the price chart and listed in
// the Value levels card:
//   15× and 10× free cash flow per share, book value per share, the 52-week low.
// Facts from the latest annual report (SEC XBRL companyfacts, the same source
// and free-cash-flow definition as quality.js: operating cash flow − capex),
// never a forecast and never buy / sell wording. Pure: npm run valuelevels:check.
//
//   companyFundamentals(facts, asOf)  the edge function (value-levels) runs this
//                                     on the SEC record and returns the small result
//   applySplits(f, splits)            share count restated for splits after the report
//   yearLow(bars)                     52-week low from the chart's daily bars
//   valueLevels(f, { close, low })    the lines
//   valueRatios(f, close)             per-share figures and price multiples
//   valueChecks(f)                    the health checks (data only; the card writes the words)
//   ownRange(f, bars)                 the stock against its own past 5 years (below)
//   peerRow(f, close) / peerRange()   the stock against its industry group (below)
//   cashPosition(facts, asOf)         cash per share for companies that burn cash (below)

import { compactFacts, quarterlyOcfAt } from './fade.js'

export const VALUE = Object.freeze({
  multiples: [15, 10],      // price lines at 15× and 10× free cash flow per share
  bookAt: 1.2,              // "at" book value when the price is within 1.2× of it
  lowAt: 0.05,              // "at" the 52-week low when within 5% above it
  debtToEquityMax: 1.5,     // debt under 1.5× shareholder equity
  cashPerProfitMin: 0.8,    // at least 80¢ of free cash flow per $1 of reported profit
  positiveYearsMin: 3,      // free cash flow positive in 3 of the last (up to) 4 years
  lowBars: 252,             // trading days in the 52-week low
})
// Against its own history (owner, 2026-12-02: "industry sector standard to see
// how far variances are known to stretch" → the stock's own range first, the
// sector comparison later): one fixed 15× fits no industry, so the card also
// shows where this stock's own multiple has sat. Low / high end = the 5th /
// 95th percentile of daily multiples ("9 days in 10 sat between them" — the
// raw extremes are a single day, and a thin-cash-flow year makes the top one
// meaningless); at least a year of days with a multiple, else nothing is shown.
export const OWN = Object.freeze({ lo: 0.05, hi: 0.95, minDays: 252, reports: 7 })

// Cash per share (owner, 2026-12-04: "If a stock is pre revenue then what?" →
// add it): a company that spends more cash than it makes has no cash-flow
// level, so the card shows the cash in the bank per share instead — from the
// latest balance sheet (10-Q or 10-K, so it moves every quarter) and the latest
// share count on a filing's cover, beside what the latest quarter used. Shown
// only when the latest year's free cash flow isn't positive; a profitable
// company's cash is already inside its cash-flow levels. Cash = cash and
// equivalents (the risk card's cash line, fade.js) plus short-term
// investments on the same balance sheet.
// A big change since the annual report (owner, 2026-12-04: GPN's levels came from
// the year before it bought Worldpay): shares outstanding moved 8%+ or debt 25%+.
export const SINCE = Object.freeze({ shares: 0.08, debt: 0.25 })
// → null, or { shares: change | null, sharesNow, sharesNowFiled, debt: change | null, debtNow, debtEnd }
// with only the moves past the thresholds filled in.
export function changeSinceReport(f, p = SINCE) {
  const sn = f?.known ? f.since : null
  if (!sn) return null
  const sh = sn.sharesBase > 0 && sn.sharesNow > 0 ? sn.sharesNow / sn.sharesBase - 1 : null
  const dt = sn.debtBase > 0 && sn.debtNow != null ? sn.debtNow / sn.debtBase - 1 : null
  const shares = sh != null && Math.abs(sh) >= p.shares ? sh : null
  const debt = dt != null && Math.abs(dt) >= p.debt ? dt : null
  const disposal = sn.disposal ?? null
  if (shares == null && debt == null && !disposal) return null
  return { shares, sharesNow: sn.sharesNow, sharesNowFiled: sn.sharesNowFiled, debt, debtNow: sn.debtNow, debtEnd: sn.debtEnd, disposal }
}
// A business spun off or sold since the annual report (owner, 2026-12-04: Aptiv
// spun off its wiring business on Apr 1, 2026; shares and debt barely moved, so
// the share / debt test missed it). Read from filings made after the 10-K:
//   spinoff       the equity line for a spin-off, 5%+ of equity
//   discontinued  a business newly reported as discontinued — its revenue in a
//                 later period at 5%+ of the 10-K's annual revenue, where the
//                 10-K itself showed none that size
// → { how: 'spinoff' | 'discontinued', filed } | null
export const DISPOSAL = Object.freeze({ spinoffEquity: 0.05, revenueShare: 0.05 })
const DISC_REVENUE = ['DisposalGroupIncludingDiscontinuedOperationRevenue']
const SPINOFF = ['StockholdersEquityNoteSpinoffTransaction']
const REVENUE_TAGS = ['Revenues', 'RevenueFromContractWithCustomerExcludingAssessedTax', 'RevenueFromContractWithCustomerIncludingAssessedTax', 'SalesRevenueNet']
function disposalSince(facts, { end, filed, asOf, equity }, p = DISPOSAL) {
  const after = (f) => f.filed && f.filed > filed && f.filed <= asOf
  const spin = factsFor(facts, SPINOFF, 'USD').filter((f) => after(f) && f.end > end && Math.abs(f.val) > 0)
    .sort((a, b) => a.filed.localeCompare(b.filed))
  const big = spin.find((f) => !(equity > 0) || Math.abs(f.val) >= equity * p.spinoffEquity)
  if (big) return { how: 'spinoff', filed: big.filed }
  const yearRev = factsFor(facts, REVENUE_TAGS, 'USD').filter((f) => isAnnualForm(f.form) && f.start && f.end && Math.abs(Date.parse(f.end) - Date.parse(end)) <= 7 * DAY && f.filed <= asOf)
    .reduce((m, f) => Math.max(m, Math.abs(f.val)), 0)
  if (!(yearRev > 0)) return null
  const disc = factsFor(facts, DISC_REVENUE, 'USD')
  const inReport = disc.filter((f) => f.filed <= filed && f.start && Math.abs(Date.parse(f.end) - Date.parse(end)) <= 7 * DAY)
    .reduce((m, f) => Math.max(m, Math.abs(f.val)), 0)
  if (inReport >= yearRev * p.revenueShare) return null // already reported as discontinued in the annual report
  const later = disc.filter((f) => after(f) && f.start && f.end > end && Math.abs(f.val) >= yearRev * p.revenueShare * ((Date.parse(f.end) - Date.parse(f.start)) / (365.25 * DAY)))
    .sort((a, b) => a.filed.localeCompare(b.filed))
  return later.length ? { how: 'discontinued', filed: later[0].filed } : null
}
export const CASH = Object.freeze({
  at: 0,           // "at" cash per share when the close is at or under it
  staleDays: 200,  // a cover share count filed this long before the balance sheet isn't used
})

const DAY = 86400e3
const SCALE_SLIP = 1000 // a share count this many times under the cover count was tagged in thousands / millions
// The SEC readers below mirror quality.js (same tags, same point-in-time rules)
// and are kept here rather than imported: a change to quality.js re-ranks the
// production Leaders list from a feature branch (confluence-rank.yml), which a
// chart overlay should never trigger. Keep the two in step.
const TAGS = {
  ocf: ['NetCashProvidedByUsedInOperatingActivities', 'NetCashProvidedByUsedInOperatingActivitiesContinuingOperations'],
  // quality.js reads the first three. Oil producers and REITs tag their capital
  // spending under their own names; without them COP and KRC read operating
  // cash flow as free cash flow (2026-12-04).
  capex: ['PaymentsToAcquirePropertyPlantAndEquipment', 'PaymentsToAcquireProductiveAssets', 'PaymentsForCapitalImprovements',
    'PaymentsToAcquireOilAndGasPropertyAndEquipment', 'PaymentsToAcquireOilAndGasProperty', 'PaymentsToExploreAndDevelopOilAndGasProperties',
    'PaymentsToDevelopRealEstateAssets', 'PaymentsToAcquireAndDevelopRealEstate', 'PaymentsToAcquireOtherProductiveAssets'],
  // Software and other intangibles some companies report apart from equipment
  // (Comcast: $2.7B in 2025 beside $11.8B of equipment; its own free-cash-flow
  // figure subtracts both). Added to capex when under half of it — a bigger
  // figure is a one-off purchase (wireless spectrum, licences), not upkeep.
  capexExtra: ['PaymentsToAcquireIntangibleAssets', 'PaymentsToDevelopSoftware', 'PaymentsForSoftware'],
  // Total debt, first tag on file at the fiscal year end (2026-12-04: CMCSA tags
  // only DebtAndCapitalLeaseObligations and read as $0 debt; KO tags no
  // LongTermDebt that year and an old balance stood in).
  debtTotal: ['DebtAndCapitalLeaseObligations', 'LongTermDebtAndCapitalLeaseObligationsIncludingCurrentMaturities', 'LongTermDebt'],
  debtNoncurrent: ['LongTermDebtNoncurrent', 'LongTermDebtAndCapitalLeaseObligations'],
  debtCurrent: ['DebtCurrent', 'LongTermDebtCurrent', 'LongTermDebtAndCapitalLeaseObligationsCurrent'],
  shares: ['WeightedAverageNumberOfDilutedSharesOutstanding'],
  shortTerm: ['ShortTermInvestments', 'MarketableSecuritiesCurrent', 'AvailableForSaleSecuritiesDebtSecuritiesCurrent'],
}
const CAPEX_EXTRA_MAX = 0.5
const isAnnualForm = (f) => /^10-K/.test(f ?? '')
// Every fact across the tags, each marked with its tag's priority (0 = first).
function factsFor(facts, tags, unit) {
  const g = facts?.facts?.['us-gaap'] ?? {}
  return tags.flatMap((t, rank) => (g[t]?.units?.[unit] ?? []).map((f) => ({ ...f, rank })))
}
// Annual (≈ 1-year duration) values from 10-Ks filed by asOf, keyed by period end, oldest first.
function annualSeries(facts, tags, unit, asOf) {
  const out = new Map()
  for (const f of factsFor(facts, tags, unit)) {
    if (!isAnnualForm(f.form) || !f.start || !f.end || f.filed > asOf) continue
    const days = (Date.parse(f.end) - Date.parse(f.start)) / DAY
    if (days < 330 || days > 400) continue
    const prev = out.get(f.end)
    if (!prev || f.rank < prev.rank || (f.rank === prev.rank && f.filed > prev.filed)) out.set(f.end, { end: f.end, val: f.val, filed: f.filed, rank: f.rank })
  }
  return [...out.values()].sort((x, y) => x.end.localeCompare(y.end))
}
// A balance dated at the period end (±7 days) in a 10-K filed by asOf: the
// first tag in the list that has one, its latest filing. null when none does.
function balanceAt(facts, tags, end, asOf, anyForm = false) {
  let best = null
  for (const f of factsFor(facts, tags, 'USD')) {
    if (f.start || !f.end || !f.filed || f.filed > asOf || (!anyForm && !isAnnualForm(f.form))) continue
    if (Math.abs(Date.parse(f.end) - Date.parse(end)) > 7 * DAY) continue
    if (!best || f.rank < best.rank || (f.rank === best.rank && f.filed > best.filed)) best = f
  }
  return best ? best.val : null
}
// Total debt at a balance-sheet date: the first total tag, else noncurrent + current.
function debtAt(facts, end, asOf, anyForm = false) {
  const nonCur = balanceAt(facts, TAGS.debtNoncurrent, end, asOf, anyForm)
  const cur = balanceAt(facts, TAGS.debtCurrent, end, asOf, anyForm)
  return balanceAt(facts, TAGS.debtTotal, end, asOf, anyForm) ?? (nonCur == null && cur == null ? null : (nonCur ?? 0) + (cur ?? 0))
}
// The latest balance-sheet date after `after` that carries a debt figure (10-Q or 10-K).
function latestDebt(facts, after, asOf) {
  const ends = new Set()
  for (const t of [...TAGS.debtTotal, ...TAGS.debtNoncurrent, ...TAGS.debtCurrent]) for (const f of factsFor(facts, [t], 'USD')) {
    if (!f.start && f.end > after && f.filed && f.filed <= asOf) ends.add(f.end)
  }
  for (const end of [...ends].sort().reverse()) { const v = debtAt(facts, end, asOf, true); if (v != null) return { val: v, end } }
  return null
}
// The point-in-time value at (or just before) a period end, from filings by asOf.
function instantAt(facts, tags, unit, end, asOf) {
  let best = null
  for (const f of factsFor(facts, tags, unit)) {
    if (f.start || !f.end || f.filed > asOf || f.end > end) continue
    if (!best || f.end > best.end || (f.end === best.end && (f.rank < best.rank || (f.rank === best.rank && f.filed > best.filed)))) best = f
  }
  return best ? best.val : null
}

const T = {
  equity: ['StockholdersEquity', 'StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest'],
  netIncome: ['NetIncomeLoss', 'ProfitLoss'],
  sbc: ['ShareBasedCompensation', 'AllocatedShareBasedCompensationExpense'],
}
// Banks and insurers: deposits and premiums run through operating cash flow, so
// free cash flow says nothing about them. They get book value and the 52-week
// low only. Detected from the record itself (the SEC facts carry no sector).
const FINANCIAL_TAGS = ['Deposits', 'InterestExpenseDeposits', 'PremiumsEarnedNet']
const has = (facts, tag) => (facts?.facts?.['us-gaap']?.[tag]?.units?.USD?.length ?? 0) > 0
export const isFinancialFacts = (facts) => FINANCIAL_TAGS.some((t) => has(facts, t))
const near = (rows, end) => rows.find((r) => Math.abs(Date.parse(r.end) - Date.parse(end)) <= 7 * DAY)
// The day each fiscal year's annual report first reached the SEC (annualSeries
// keeps the latest filing of a period, which may be a later restatement).
function firstFiledByEnd(facts, tags, unit, asOf) {
  const out = new Map()
  for (const f of factsFor(facts, tags, unit)) {
    if (!isAnnualForm(f.form) || !f.start || !f.end || !f.filed || f.filed > asOf) continue
    const days = (Date.parse(f.end) - Date.parse(f.start)) / DAY
    if (days < 330 || days > 400) continue
    if (!out.has(f.end) || f.filed < out.get(f.end)) out.set(f.end, f.filed)
  }
  return out
}

// → { known, kind: 'company' | 'financial', end, filed, shares, sharesFiled, fcf, sbc,
//     fcfAfterPay, netIncome, equity, debt, years: [{ end, fcf }] oldest first (≤ 4),
//     history: [{ end, from, fcf, equity, shares, sharesFiled }] oldest first (≤ 7) —
//     one row per annual report, `from` = the day it was first filed (ownRange) }
// from annual reports filed on or before asOf. Everything is as of the latest
// fiscal year end, so the card can name one date.
export function companyFundamentals(facts, asOf) {
  const ocfS = annualSeries(facts, TAGS.ocf, 'USD', asOf)
  if (!ocfS.length) return { known: false, why: 'no annual report' }
  const capS = annualSeries(facts, TAGS.capex, 'USD', asOf)
  // No capital spending on file for the year → free cash flow unknown (null),
  // never operating cash flow passed off as free cash flow.
  const extraS = annualSeries(facts, TAGS.capexExtra, 'USD', asOf)
  const fcfOf = (o) => {
    const c = near(capS, o.end)
    if (!c) return null
    const x = near(extraS, o.end)
    const extra = x && Math.abs(x.val) < Math.abs(c.val) * CAPEX_EXTRA_MAX ? Math.abs(x.val) : 0
    return o.val - Math.abs(c.val) - extra
  }
  const last = ocfS[ocfS.length - 1]
  const end = last.end
  // Shares for this fiscal year only — an older count would misprice every level.
  // Some filers tag the count in millions (MCD's 2025 10-K: 716.8 "shares").
  // A count a thousand times smaller than the company's own cover count is a
  // tagging slip: it's dropped and that 10-K's cover count stands in.
  const covers = (compactFacts(facts).sharesOut ?? []).filter((x) => x.filed <= asOf && x.val > 0)
  const coverMax = covers.reduce((m, x) => Math.max(m, x.val), 0)
  // …and the other way (PKG's 2025 10-K: 89,213M against 89M on the cover).
  const coverMin = covers.reduce((m, x) => Math.min(m, x.val), Infinity)
  const shS = annualSeries(facts, TAGS.shares, 'shares', asOf)
    .filter((x) => !(coverMax > 0 && x.val * SCALE_SLIP < coverMax) && !(coverMin < Infinity && x.val > coverMin * SCALE_SLIP))
  let sh = near(shS, end)
  if (!sh) {
    const cover = covers.filter((x) => x.filed >= last.filed && Date.parse(x.filed) - Date.parse(last.filed) <= 120 * DAY)
      .sort((a, b) => a.filed.localeCompare(b.filed))[0]
    if (cover) sh = { val: cover.val, filed: cover.filed }
  }
  const firsts = firstFiledByEnd(facts, TAGS.ocf, 'USD', asOf)
  const sbc = near(annualSeries(facts, T.sbc, 'USD', asOf), end)?.val ?? null
  const fcf = fcfOf(last)
  // Debt as of this fiscal year end only — never an older balance. Nothing on
  // file for the year = unknown (the debt check reads "no data"), not zero.
  const debt = debtAt(facts, end, asOf)
  // What has moved since this report (owner, 2026-12-04, after GPN bought Worldpay):
  // the shares the levels divide by against the latest cover count, and debt
  // at the latest quarter-end against debt at the fiscal year end.
  const baseCover = covers.filter((x) => x.filed >= last.filed && Date.parse(x.filed) - Date.parse(last.filed) <= 120 * DAY)
    .sort((a, b) => a.filed.localeCompare(b.filed))[0] ?? null
  const nowCover = covers.reduce((b, x) => (!b || x.filed > b.filed ? x : b), null)
  const debtNow = latestDebt(facts, end, asOf)
  const disposal = disposalSince(facts, { end, filed: last.filed, asOf, equity: instantAt(facts, T.equity, 'USD', end, asOf) })
  const since = {
    disposal,
    // The base is the count the per-share levels divide by (the fiscal year's
    // weighted average): GPN closed Worldpay after its year end but before the
    // 10-K was filed, so the 10-K's own cover count already held the new shares.
    sharesBase: sh?.val > 0 ? sh.val : baseCover?.val ?? null, sharesBaseFiled: sh?.val > 0 ? (sh.filed ?? last.filed) : baseCover?.filed ?? null,
    sharesNow: nowCover && nowCover.filed >= last.filed ? nowCover.val : null, sharesNowFiled: nowCover?.filed ?? null,
    debtBase: debt, debtNow: debtNow?.val ?? null, debtEnd: debtNow?.end ?? null,
  }
  return {
    known: true,
    kind: isFinancialFacts(facts) ? 'financial' : 'company',
    end, filed: last.filed,
    shares: sh?.val > 0 ? sh.val : null, sharesFiled: sh?.filed ?? null,
    fcf, sbc, fcfAfterPay: sbc == null || fcf == null ? null : fcf - Math.abs(sbc),
    netIncome: near(annualSeries(facts, T.netIncome, 'USD', asOf), end)?.val ?? null,
    equity: instantAt(facts, T.equity, 'USD', end, asOf),
    debt, since,
    cash: cashPosition(facts, asOf),
    years: ocfS.slice(-4).map((o) => ({ end: o.end, fcf: fcfOf(o) })),
    history: ocfS.slice(-OWN.reports).map((o) => {
      const s = near(shS, o.end)
      return { end: o.end, from: firsts.get(o.end) ?? o.filed, fcf: fcfOf(o), equity: instantAt(facts, T.equity, 'USD', o.end, asOf), shares: s?.val > 0 ? s.val : null, sharesFiled: s?.filed ?? null }
    }),
  }
}

// → { cash, end, filed, burn (latest quarter's operating cash flow, negative = used),
//     sharesOut, sharesOutFiled } from filings by asOf; null without a cash figure.
export function cashPosition(facts, asOf) {
  const fin = compactFacts(facts)
  const pick = (rows) => (rows ?? []).filter((r) => r.filed <= asOf)
    .reduce((b, r) => (!b || r.end > b.end || (r.end === b.end && r.filed > b.filed) ? r : b), null)
  const c = pick(fin.cash)
  if (!c || !(c.val >= 0)) return null
  // Short-term investments on the same balance sheet count too (many cash
  // burners hold most of their money in Treasuries, not "cash").
  const sti = instantAt(facts, TAGS.shortTerm, 'USD', c.end, asOf)
  const stiEnd = sti == null ? null : factsFor(facts, TAGS.shortTerm, 'USD').some((f) => !f.start && f.end === c.end && f.filed <= asOf)
  const invest = stiEnd && sti > 0 ? sti : 0
  // A cover share count from long before this balance sheet is stale (a
  // company can stop tagging it); fall back to the annual report's count.
  let so = pick(fin.sharesOut)
  if (so && Date.parse(c.filed) - Date.parse(so.filed) > CASH.staleDays * DAY) so = null
  return { cash: c.val + invest, cashOnly: c.val, investments: invest || null, end: c.end, filed: c.filed, burn: quarterlyOcfAt(fin, asOf), sharesOut: so?.val ?? null, sharesOutFiled: so?.filed ?? null }
}

// A split after the report was filed changes the share count the report shows
// (reports filed after a split already restate it). splits: [{ date, ratio }],
// ratio = new shares per old share (a 5-for-1 split is 5).
export function applySplits(f, splits) {
  if (!f?.known) return f
  const factorSince = (since) => (splits ?? []).reduce((a, s) => (s.date > since && s.ratio > 0 ? a * s.ratio : a), 1)
  const factor = f.shares > 0 ? factorSince(f.sharesFiled ?? f.filed) : 1
  // Each past report's count is on the share basis of the day it was filed.
  let changed = factor !== 1
  const history = (f.history ?? []).map((h) => {
    const k = h.shares > 0 ? factorSince(h.sharesFiled ?? h.from) : 1
    if (k === 1) return h
    changed = true
    return { ...h, shares: h.shares * k }
  })
  // The cover's share count is on the basis of the day that filing reached the SEC.
  const cp = f.cash
  const kc = cp?.sharesOut > 0 ? factorSince(cp.sharesOutFiled ?? cp.filed) : 1
  if (kc !== 1) changed = true
  // Both cover counts in `since` onto today's basis, so a split never reads as new shares.
  const sn = f.since
  const kb = sn?.sharesBase > 0 ? factorSince(sn.sharesBaseFiled) : 1
  const kn = sn?.sharesNow > 0 ? factorSince(sn.sharesNowFiled) : 1
  if (kb !== 1 || kn !== 1) changed = true
  if (!changed) return f
  return { ...f, ...(factor !== 1 ? { shares: f.shares * factor, splitFactor: factor } : {}), ...(f.history ? { history } : {}),
    ...(kc !== 1 ? { cash: { ...cp, sharesOut: cp.sharesOut * kc } } : {}),
    ...(kb !== 1 || kn !== 1 ? { since: { ...sn, sharesBase: sn.sharesBase > 0 ? sn.sharesBase * kb : sn.sharesBase, sharesNow: sn.sharesNow > 0 ? sn.sharesNow * kn : sn.sharesNow } } : {}) }
}

// The lowest low of the last 252 daily bars → { price, t } (null without bars).
export function yearLow(bars, n = VALUE.lowBars) {
  let best = null
  for (const b of (bars ?? []).slice(-n)) if (b.l > 0 && (!best || b.l < best.price)) best = { price: b.l, t: b.t }
  return best
}

const perShare = (x, f) => (x != null && f?.shares > 0 ? x / f.shares : null)

// Per-share figures and the price multiples (null where they don't apply:
// no cash-flow figures for banks and insurers, no multiple on a negative base).
export function valueRatios(f, close = null) {
  if (!f?.known) return { fps: null, fpsAfterPay: null, bvps: null, pfcf: null, pb: null, cps: null, burnps: null }
  const company = f.kind === 'company'
  const fps = company ? perShare(f.fcf, f) : null
  const bvps = perShare(f.equity, f)
  // Cash per share: the latest cover's share count, else the annual report's.
  const cp = company ? f.cash : null
  const csh = cp?.sharesOut > 0 ? cp.sharesOut : f.shares > 0 ? f.shares : null
  const cps = cp && csh ? cp.cash / csh : null
  const burnps = cp?.burn != null && csh ? -cp.burn / csh : null
  return {
    fps, bvps, cps, burnps,
    fpsAfterPay: company ? perShare(f.fcfAfterPay, f) : null,
    pfcf: close > 0 && fps > 0 ? close / fps : null,
    pb: close > 0 && bvps > 0 ? close / bvps : null,
  }
}

// The lines, highest price first: { key, label, price, at, gap }. `at` = the
// last close is at or under the level (book: within 1.2×; low: within 5%);
// gap = how far the close sits above (+) or below (−) the level.
export function valueLevels(f, { close = null, low = null } = {}, p = VALUE) {
  const { fps, bvps, cps } = valueRatios(f, close)
  const out = []
  if (fps > 0) for (const m of p.multiples) out.push({ key: `cf${m}`, label: `${m}× cash flow`, price: fps * m, at: close != null && close <= fps * m })
  if (bvps > 0) out.push({ key: 'book', label: 'Book value', price: bvps, at: close != null && close <= bvps * p.bookAt })
  if (low > 0) out.push({ key: 'low', label: '52-week low', price: low, at: close != null && close <= low * (1 + p.lowAt) })
  if (f?.known && f.kind === 'company' && f.fcf != null && f.fcf <= 0 && cps > 0) out.push({ key: 'cash', label: 'Cash per share', price: cps, at: close != null && close <= cps * (1 + CASH.at) })
  return out.map((l) => ({ ...l, gap: close > 0 ? close / l.price - 1 : null })).sort((a, b) => b.price - a.price)
}

// Health checks → [{ key, ok (true / false / null = no data), ...figures }].
// Companies: cash (free cash flow positive, latest year and 3-year average),
// growth (above the level of 3 years ago and positive in 3 of 4 years), debt
// (positive equity, debt under 1.5× of it), backing (profit, and ≥ 80¢ of free
// cash flow per $1 of it). Banks and insurers: profit and equity only.
export function valueChecks(f, p = VALUE) {
  if (!f?.known) return []
  const profit = { key: 'profit', ok: f.netIncome == null ? null : f.netIncome > 0, netIncome: f.netIncome }
  if (f.kind === 'financial') return [profit, { key: 'equity', ok: f.equity == null ? null : f.equity > 0, equity: f.equity }]
  const ys = f.years ?? []
  const n = ys.length
  const known = f.fcf != null && ys.every((y) => y.fcf != null)
  const avg3 = known && n >= 3 ? ys.slice(-3).reduce((a, y) => a + y.fcf, 0) / 3 : null
  const base = n >= 3 ? ys[0] : null // 3 fiscal years before the latest (2 when only 3 are on file)
  const positive = ys.filter((y) => y.fcf > 0).length
  const de = f.equity > 0 && f.debt != null ? f.debt / f.equity : null
  const backing = f.netIncome > 0 && f.fcf != null ? f.fcf / f.netIncome : null
  return [
    { key: 'cash', ok: avg3 == null ? null : f.fcf > 0 && avg3 > 0, fcf: f.fcf, avg3 },
    { key: 'growth', ok: base == null || !known ? null : f.fcf > base.fcf && positive >= Math.min(p.positiveYearsMin, n), base: base?.fcf ?? null, baseEnd: base?.end ?? null, positive, n },
    { key: 'debt', ok: f.equity == null ? null : f.equity <= 0 ? false : f.debt == null ? null : de < p.debtToEquityMax, ratio: f.debt == null ? null : de, negativeEquity: f.equity != null && f.equity <= 0 },
    { key: 'backing', ok: f.netIncome == null || f.fcf == null ? null : f.netIncome > 0 && backing >= p.cashPerProfitMin, ratio: backing, netIncome: f.netIncome },
  ]
}

// The stock against its own past: each day's close over the per-share figure in
// the annual report on file that day (free cash flow for companies, book value
// for banks and insurers) → where the multiple has sat, and the prices those
// multiples make on today's figure. bars: daily [{ t: 'YYYY-MM-DD', c }], split-
// adjusted like the share counts (applySplits). Days with a negative or missing
// figure have no multiple (`blank` = their share). null when under a year of
// days has one, today's figure isn't positive, or the split history couldn't
// be checked (`splitsChecked === false`): an old report's share count on the
// wrong basis would put a 5× error into every multiple of its year (seen on
// the probe: NOW's pre-split reports read $10.68 a share against $2.63 after).
//   → { metric: 'cf' | 'book', base, low, mid, high, days, since, blank,
//       sorted, levels: [{ key, label, price, mult }] }
export function ownRange(f, bars, p = OWN) {
  if (!f?.known || !f.history?.length || !bars?.length || f.splitsChecked === false) return null
  const metric = f.kind === 'financial' ? 'book' : 'cf'
  const r = valueRatios(f)
  const base = metric === 'cf' ? r.fps : r.bvps
  if (!(base > 0)) return null
  const steps = f.history.filter((h) => h.from).map((h) => ({ from: h.from, per: perShare(metric === 'cf' ? h.fcf : h.equity, h) })).sort((a, b) => a.from.localeCompare(b.from))
  const mults = []
  let covered = 0, k = -1, since = null
  for (const b of bars) {
    const t = String(b.t)
    while (k + 1 < steps.length && steps[k + 1].from <= t) k++
    if (k < 0 || !(b.c > 0)) continue
    covered++
    since ??= t
    if (steps[k].per > 0) mults.push(b.c / steps[k].per)
  }
  if (mults.length < p.minDays) return null
  const sorted = mults.sort((a, b) => a - b)
  const at = (q) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.round(q * (sorted.length - 1))))]
  const low = at(p.lo), mid = at(0.5), high = at(p.hi)
  // Plain chart labels (owner, 2026-12-04: "Own low 4.0× cash flow" wasn't clear):
  // "5-yr cheapest vs cash flow" — the years the range covers; the multiple and what it
  // means are in the "What these lines mean" pop-up (components/ValueLinesHelp.jsx).
  const lastT = String(bars[bars.length - 1].t)
  const years = since ? Math.max(1, Math.round((Date.parse(lastT) - Date.parse(since)) / (365.25 * 864e5))) : null
  // "vs cash flow" / "vs book" (owner, 2026-12-04): without it the line read as the cheapest price.
  const word = metric === 'cf' ? 'cash flow' : 'book'
  const mk = (key, name, m) => ({ key, label: `${years ? `${years}-yr` : 'Its'} ${name} vs ${word}`, price: m * base, mult: m })
  return { metric, base, low, mid, high, days: sorted.length, years, since, blank: covered ? 1 - sorted.length / covered : 0, sorted,
    levels: [mk('ownHigh', 'priciest', high), mk('ownMid', 'typical', mid), mk('ownLow', 'cheapest', low)] }
}
// Share of those days whose multiple was above m ("lower than 78% of days").
export function shareAbove(range, m) {
  if (!range?.sorted?.length || !(m > 0)) return null
  let lo = 0, hi = range.sorted.length
  while (lo < hi) { const mid = (lo + hi) >> 1; if (range.sorted[mid] <= m) lo = mid + 1; else hi = mid }
  return 1 - lo / range.sorted.length
}

// Against its group (owner, 2026-12-02: "industry sector standard to see how
// far variances are known to stretch" → "Build it"): the same multiple across
// the stocks that trade with it. The group is the industry fund a stock's daily
// moves have tracked most closely (themes.js — Chips • AI, Oil, Regional banks
// …), the grouping Leaders already uses; it is co-movement, not an official
// sector code. One value_peers row per universe ticker, written nightly by
// scripts/value-peers.mjs. Lower / upper quarter = the 25th / 75th percentile
// ("half the group sits between them" — groups are a few dozen names, too few
// for the 5th / 95th); under 6 peers with a multiple nothing is shown.
export const PEER = Object.freeze({ lo: 0.25, hi: 0.75, min: 6 })

// A ticker's row for value_peers, from its fundamentals and last close.
// pfcf / pb are null where they don't apply (banks have no cash-flow multiple,
// a negative base has none); fcf_negative marks companies burning cash so the
// card can say how many peers have no multiple. null when the record is
// unknown or its split history couldn't be checked (the basis may be wrong).
export function peerRow(f, close) {
  if (!f?.known || f.splitsChecked === false || !(close > 0)) return null
  const r = valueRatios(f, close)
  return { kind: f.kind, pfcf: r.pfcf, pb: r.pb, fcf_negative: f.kind === 'company' && f.fcf != null && f.fcf <= 0, fiscal_end: f.end }
}

// rows: value_peers rows of one group. metric 'cf' compares companies on
// price-to-cash-flow, 'book' compares banks and insurers on price-to-book; the
// ticker itself is left out. base = the ticker's own per-share figure today, so
// each group multiple reads as a price on this stock.
//   → { metric, n, none, low, mid, high, sorted, levels: [{ key, label, price, mult }] } | null
export function peerRange(rows, { ticker, metric, base }, p = PEER) {
  const kind = metric === 'cf' ? 'company' : 'financial'
  const peers = (rows ?? []).filter((r) => r.ticker !== ticker && r.kind === kind)
  const sorted = peers.map((r) => Number(metric === 'cf' ? r.pfcf : r.pb)).filter((m) => m > 0).sort((a, b) => a - b)
  if (sorted.length < p.min) return null
  const at = (q) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.round(q * (sorted.length - 1))))]
  const low = at(p.lo), mid = at(0.5), high = at(p.hi)
  const word = metric === 'cf' ? 'cash flow' : 'book'
  const mk = (key, name, m) => ({ key, label: `${name} vs ${word}`, price: base > 0 ? m * base : null, mult: m })
  return { metric, n: sorted.length, none: peers.length - sorted.length, low, mid, high, sorted,
    levels: [mk('peerHigh', 'Peers’ pricier quarter', high), mk('peerMid', 'Peers’ typical', mid), mk('peerLow', 'Peers’ cheaper quarter', low)] }
}

// What the price expects (owner, 2026-12-04: "Some expectations can't be met" →
// "Yes but that card needs to be prioritized"): the yearly free-cash-flow
// growth that takes today's price ÷ cash flow to a mature multiple in a fixed
// number of years, for a flat price and for a 10% a year return. Arithmetic on
// one assumption (the end multiple), never a forecast.
export const PRICED = Object.freeze({ endMultiple: 25, years: 10, ret: 0.1 })
export function impliedGrowth(pfcf, p = PRICED) {
  if (!(pfcf > 0)) return null
  const g = (r) => Math.pow((pfcf * Math.pow(1 + r, p.years)) / p.endMultiple, 1 / p.years) - 1
  return { flat: g(0), withReturn: g(p.ret), endMultiple: p.endMultiple, years: p.years, ret: p.ret }
}

// How often companies cleared a growth bar (owner, 2026-12-04: "can we
// calculate probability from this card?" → "Yes"): the share of past company
// stretches, in the same size group, whose yearly growth over H years was at
// least g — read from the quantiles in src/data/growthBaseRates.json
// (scripts/growth-base-rates.mjs). A base rate for companies like it, not this
// company's chance.
export function sizeGroup(rates, value) {
  if (!(value > 0) || !rates?.sizes) return null
  const cuts = [1e8, 1e9, 1e10]
  return rates.sizes[cuts.filter((c) => value >= c).length] ?? null
}
export function baseRate(rates, { metric = 'fcf', years, size, growth }) {
  const grp = rates?.groups?.[`${metric}|${years}|${size}`]
  if (!grp || growth == null) return null
  const q = grp.q
  if (growth <= q[0]) return { share: 1, n: grp.n }
  if (growth > q[100]) return { share: 0, n: grp.n }
  let i = 0
  while (i < 100 && q[i + 1] < growth) i++
  // q[i] < growth ≤ q[i + 1]: interpolate the percentile.
  const span = q[i + 1] - q[i]
  const pctl = (i + (span > 0 ? (growth - q[i]) / span : 1)) / 100
  return { share: Math.max(0, Math.min(1, 1 - pctl)), n: grp.n }
}
