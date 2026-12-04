// The screens hub (owner, 2026-12-04: "Your leaning plus screens hubs idea.
// Build it"). Charts holds three lists of the same ~540 stocks, each a
// different lens: Strong (the Leaders rule), Value (Discount = at or under a
// level its own numbers set; Premium = far above its own cash flow) and
// Breaking (pre-revenue stocks whose last big jump didn't hold, plus fresh
// jumps). A stock on two lists gets a chip naming the other one, so overlaps
// like a Leader that is also at a Discount stand out. Facts only: a chip says
// which lists a stock is on, never what to do about it. Pure: npm run screens:check.
import { valueList, aboveList } from './valueList.js'
import { holdingRiskFacts, FRESH_DAYS, daysSince } from './holdingRisks.js'

export const SCREENS = Object.freeze([
  { key: 'strong', label: 'Strong' },
  { key: 'value', label: 'Value' },
  { key: 'breaking', label: 'Breaking' },
])

// The lists a stock can be on, and their chip words. Discount and Premium are
// two sides of the Value screen.
export const LISTS = Object.freeze({
  strong: { label: 'Strong', screen: 'strong' },
  discount: { label: 'Discount', screen: 'value' },
  premium: { label: 'Premium', screen: 'value' },
  breaking: { label: 'Breaking', screen: 'breaking' },
})

// ranks: confluence_ranks rows (buy side, rank not null = a leader today)
// peers: value_peers rows; risks: ticker_risks rows with scan = true.
// → { strong, discount, premium, breaking }: Sets of tickers.
export function screenMembers({ ranks = [], peers = [], risks = [] } = {}) {
  const strong = new Set((ranks ?? []).filter((r) => r.rank != null).map((r) => r.ticker))
  const asOf = (peers ?? []).reduce((m, r) => (r.as_of > m ? r.as_of : m), '') || null
  // Every stock under a company level, banks included (the Banks chip is a filter, not a different list).
  const discount = new Set([
    ...valueList(peers, { filter: 'all', today: asOf }),
    ...valueList(peers, { filter: 'banks', today: asOf }),
  ].map((r) => r.ticker))
  const premium = new Set(aboveList(peers, { today: asOf }).map((r) => r.ticker))
  // Breaking = both facts lit, or a fresh jump (the page's two lead sections).
  const breaking = new Set((risks ?? []).filter((r) => holdingRiskFacts(r).length === 2
    || (r.catalyst?.event && r.as_of && daysSince(r.catalyst.event, r.as_of) <= FRESH_DAYS)).map((r) => r.ticker))
  return { strong, discount, premium, breaking }
}

// The other lists a ticker is on, leaving out the screen being looked at.
export function alsoOn(members, ticker, screen) {
  if (!members || !ticker) return []
  return Object.entries(LISTS)
    .filter(([k, l]) => l.screen !== screen && members[k]?.has(ticker))
    .map(([k, l]) => ({ key: k, label: l.label }))
}

// How many stocks sit on two or more lists (for the hub's one-line summary).
export function overlapCount(members) {
  if (!members) return 0
  const n = new Map()
  for (const k of Object.keys(LISTS)) for (const t of members[k] ?? []) n.set(t, (n.get(t) ?? 0) + 1)
  return [...n.values()].filter((c) => c >= 2).length
}
