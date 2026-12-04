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
// filter: 'all' | 'checks' (every check met) | 'cash' (cash burners, under cash per share)
export function valueList(rows, { filter = 'all', maxAgeDays = 10, today = null } = {}) {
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
