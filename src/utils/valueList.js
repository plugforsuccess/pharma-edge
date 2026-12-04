// The value list (owner, 2026-12-04: "a new master list that pushes stocks
// trading below their value levels"). Every universe stock whose last close
// is at or under one of the levels the company's own numbers set — 15× or
// 10× free cash flow per share, book value (within 1.2×), or cash per share
// for companies that burn cash — from value_peers (written nightly by
// scripts/value-peers.mjs). The 52-week low is a price fact, not a company
// level, so it never puts a stock on the list (it shows as a chip).
//
// Order: the company checks first (a stock can be cheap because the business
// is failing — the checks are what tell the two apart), then how many levels
// it is under, then how far under its deepest one. Facts only: no score, no
// verdict, no buy / sell wording. Pure: npm run valuelist:check.

export const LIST_LEVELS = ['cf10', 'cf15', 'book', 'cash']
const RANK = { cf10: 0, cf15: 1, book: 2, cash: 3 }

// value_peers rows → [{ ...row, under: [level keys], deepest }] sorted.
// filter: 'checks' (every check met; the default — owner, 2026-12-04) | 'all' |
// 'cash' (cash burners, under cash per share) | 'banks' (banks and insurers,
// which often trade near book, so they sit on their own chip — owner, same day).
export function valueList(rows, { filter = 'checks', maxAgeDays = 10, today = null } = {}) {
  const fresh = (r) => !today || !r.as_of || (Date.parse(today) - Date.parse(r.as_of)) / 864e5 <= maxAgeDays
  const out = []
  for (const r of rows ?? []) {
    if (!fresh(r)) continue
    const under = (r.at_levels ?? []).filter((k) => LIST_LEVELS.includes(k)).sort((a, b) => RANK[a] - RANK[b])
    if (!under.length) continue
    // cf10 implies cf15; count the levels that add information.
    const counted = under.includes('cf10') ? under.filter((k) => k !== 'cf15') : under
    const gaps = (r.levels ?? []).filter((l) => under.includes(l.key) && l.gap != null).map((l) => l.gap)
    const deepest = gaps.length ? Math.min(...gaps) : 0
    const allChecks = r.checks_n > 0 && r.checks_met === r.checks_n
    const bank = r.kind === 'financial'
    if ((filter === 'banks') !== bank) continue
    if (filter === 'checks' && !allChecks) continue
    if (filter === 'cash' && !under.includes('cash')) continue
    out.push({ ...r, under, count: counted.length, deepest, allChecks })
  }
  const share = (r) => (r.checks_n > 0 ? r.checks_met / r.checks_n : -1)
  return out.sort((a, b) => share(b) - share(a) || b.count - a.count || a.deepest - b.deepest || a.ticker.localeCompare(b.ticker))
}

// Chip words for a level the close is at or under.
export function underLabel(key) {
  return key === 'cf10' ? 'Under 10× cash flow'
    : key === 'cf15' ? 'Under 15× cash flow'
    : key === 'book' ? 'Near book value'
    : key === 'cash' ? 'Under cash per share'
    : key
}

// Far above value levels (owner, 2026-12-04: "companies that are overvalued with
// likelihood of reversal should be pushed too" → facts now, a 5-year test before
// any reversal wording). Three facts, all about the price against the company's
// own cash flow; a stock is listed with ABOVE.min or more lit:
//   own    its price-to-free-cash-flow is higher than on 95% of days in its own
//          past 5 years (own_above, from ownRange / shareAbove)
//   group  higher than 90% of the stocks in its group (grp_above)
//   rich   40× free cash flow or more
// Companies with positive free cash flow only: banks have no cash-flow multiple
// and cash burners have no multiple at all (Stopped believing covers those).
// Nothing here says a stock will fall; scripts/value-above-test.mjs measures
// what such stocks did next.
export const ABOVE = Object.freeze({ ownShare: 0.95, groupShare: 0.9, pfcf: 40, min: 2 })

export function aboveFacts(r, p = ABOVE) {
  const out = []
  if (r?.kind !== 'company' || !(Number(r.pfcf) > 0)) return out
  if (r.own_above != null && Number(r.own_above) >= p.ownShare) out.push('own')
  if (r.grp_above != null && Number(r.grp_above) >= p.groupShare) out.push('group')
  if (Number(r.pfcf) >= p.pfcf) out.push('rich')
  return out
}

export function aboveList(rows, { maxAgeDays = 10, today = null } = {}, p = ABOVE) {
  const fresh = (r) => !today || !r.as_of || (Date.parse(today) - Date.parse(r.as_of)) / 864e5 <= maxAgeDays
  return (rows ?? []).filter(fresh).map((r) => ({ ...r, facts: aboveFacts(r, p) }))
    .filter((r) => r.facts.length >= p.min)
    .sort((a, b) => b.facts.length - a.facts.length || (Number(b.own_above) || 0) - (Number(a.own_above) || 0) || Number(b.pfcf) - Number(a.pfcf) || a.ticker.localeCompare(b.ticker))
}

export function aboveLabel(key, r) {
  const m = Number(r?.pfcf)
  const x = m >= 10 ? m.toFixed(0) : m.toFixed(1)
  return key === 'own' ? 'Highest 5% of its own 5 years'
    : key === 'group' ? `Top 10% of its group${r?.grp ? ` (${r.grp})` : ''}`
    : key === 'rich' ? `${x}× cash flow`
    : key
}

// One short word per company check for the list rows (owner, 2026-12-04:
// "what are the checks"). The full sentences live on the chart's Value levels card.
export const CHECK_NAMES = Object.freeze({
  cash: 'Cash flow', growth: 'Growing', debt: 'Debt', backing: 'Backed by cash',
  profit: 'Profitable', equity: 'Equity',
})
export function checkMarks(checks) {
  return (Array.isArray(checks) ? checks : []).filter((c) => CHECK_NAMES[c.key])
    .map((c) => ({ key: c.key, label: CHECK_NAMES[c.key], ok: c.ok === true ? true : c.ok === false ? false : null }))
}
