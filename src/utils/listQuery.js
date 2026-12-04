// Sort and filter for the screens (owner, 2026-12-04: "a robust sophisticated
// first class sort and filter functionality for these lists"). One pure query
// engine; each list (Strong, Value · Discount, Value · Premium, Breaking)
// (plus Value · All) describes its own sorts and filters in LIST_SPECS. Facts only: every sort
// and filter is a number already on the row, never a score.
// Pure: npm run listquery:check.

const num = (x) => (x == null || x === '' || !Number.isFinite(Number(x)) ? null : Number(x))
// Today's price ÷ cash flow over its own 5-year typical (own_mid): 0.25 = a
// quarter of its usual multiple. Null without both.
export function vsUsual(r) {
  const m = num(r?.pfcf), u = num(r?.own_mid)
  return m > 0 && u > 0 ? m / u : null
}
// 3-month move from a row's sparkline (63 closes).
export function sparkMove(spark) {
  const s = Array.isArray(spark) ? spark.map(Number).filter((v) => v > 0) : []
  return s.length >= 2 ? s[s.length - 1] / s[0] - 1 : null
}
// Ascending compare with nulls last whichever way the sort runs.
function cmp(a, b, dir) {
  if (a == null && b == null) return 0
  if (a == null) return 1
  if (b == null) return -1
  if (typeof a === 'string' || typeof b === 'string') return dir * String(a).localeCompare(String(b))
  return dir * (a - b)
}

// Each spec: sorts [{ key, label, get(row), dir: 1 asc | -1 desc }], the first is
// the default ('rank' keeps the list's own order); filters describe what the
// filter sheet offers. get() reads the row as each page already shapes it.
export const LIST_SPECS = Object.freeze({
  under: {
    sorts: [
      { key: 'checks', label: 'Most company checks met', get: null },
      { key: 'deepest', label: 'Furthest under a level', get: (r) => num(r.deepest), dir: 1 },
      { key: 'pfcf', label: 'Lowest price ÷ cash flow', get: (r) => (num(r.pfcf) > 0 ? num(r.pfcf) : null), dir: 1 },
      { key: 'pb', label: 'Lowest price ÷ book', get: (r) => (num(r.pb) > 0 ? num(r.pb) : null), dir: 1 },
      { key: 'history', label: 'Cheapest vs its own 5 years', get: (r) => num(r.own_above), dir: 1 },
      { key: 'usual', label: 'Furthest below its usual multiple', get: vsUsual, dir: 1 },
      { key: 'drop', label: 'Biggest 3-month drop', get: (r) => sparkMove(r.spark), dir: 1 },
      { key: 'gain', label: 'Biggest 3-month gain', get: (r) => sparkMove(r.spark), dir: -1 },
      { key: 'ticker', label: 'Ticker A–Z', get: (r) => r.ticker, dir: 1 },
    ],
    filters: ['q', 'groups', 'levels', 'checks', 'pfcfMin', 'pfcfMax', 'usualMin', 'underUsual', 'pbMax', 'trend', 'price', 'hideChanged'],
  },
  // Every company with value data (owner, 2026-12-04: "can I search for companies
  // that are +20x or more?" → "Both": today's multiple and its usual one).
  // Rows arrive lowest price ÷ cash flow first.
  all: {
    sorts: [
      { key: 'low', label: 'Lowest price ÷ cash flow', get: null },
      { key: 'pfcf', label: 'Highest price ÷ cash flow', get: (r) => (num(r.pfcf) > 0 ? num(r.pfcf) : null), dir: -1 },
      { key: 'usual', label: 'Furthest below its usual multiple', get: vsUsual, dir: 1 },
      { key: 'usualHigh', label: 'Highest usual multiple', get: (r) => num(r.own_mid), dir: -1 },
      { key: 'history', label: 'Cheapest vs its own 5 years', get: (r) => num(r.own_above), dir: 1 },
      { key: 'pb', label: 'Lowest price ÷ book', get: (r) => (num(r.pb) > 0 ? num(r.pb) : null), dir: 1 },
      { key: 'drop', label: 'Biggest 3-month drop', get: (r) => sparkMove(r.spark), dir: 1 },
      { key: 'gain', label: 'Biggest 3-month gain', get: (r) => sparkMove(r.spark), dir: -1 },
      { key: 'ticker', label: 'Ticker A–Z', get: (r) => r.ticker, dir: 1 },
    ],
    filters: ['q', 'groups', 'pfcfMin', 'pfcfMax', 'usualMin', 'underUsual', 'pbMax', 'checks', 'trend', 'price', 'hideChanged'],
  },
  above: {
    sorts: [
      { key: 'facts', label: 'Most facts lit', get: null },
      { key: 'pfcf', label: 'Highest price ÷ cash flow', get: (r) => num(r.pfcf), dir: -1 },
      { key: 'history', label: 'Priciest vs its own 5 years', get: (r) => num(r.own_above), dir: -1 },
      { key: 'group', label: 'Priciest vs its group', get: (r) => num(r.grp_above), dir: -1 },
      { key: 'usualHigh', label: 'Highest usual multiple', get: (r) => num(r.own_mid), dir: -1 },
      { key: 'gain', label: 'Biggest 3-month gain', get: (r) => sparkMove(r.spark), dir: -1 },
      { key: 'drop', label: 'Biggest 3-month drop', get: (r) => sparkMove(r.spark), dir: 1 },
      { key: 'ticker', label: 'Ticker A–Z', get: (r) => r.ticker, dir: 1 },
    ],
    filters: ['q', 'groups', 'facts', 'pfcfMin', 'usualMin', 'trend', 'price', 'hideChanged'],
  },
  strong: {
    sorts: [
      { key: 'rank', label: 'Rank', get: null },
      { key: 'year', label: 'Biggest past-year gain', get: (r) => num(r.leader_traits?.mom12), dir: -1 },
      { key: 'since', label: 'Biggest gain since joining', get: (r) => num(r.leader_traits?.since?.gain), dir: -1 },
      { key: 'newest', label: 'Newest on the list', get: (r) => r.leader_traits?.since?.on ?? null, dir: -1 },
      { key: 'stretch', label: 'Least stretched above its 200-day', get: (r) => num(r.leader_traits?.vs200), dir: 1 },
      { key: 'move', label: 'Biggest 3-month gain', get: (r) => sparkMove(r.spark), dir: -1 },
      { key: 'ticker', label: 'Ticker A–Z', get: (r) => r.ticker, dir: 1 },
    ],
    filters: ['q', 'groups', 'trend', 'price'],
  },
  breaking: {
    sorts: [
      { key: 'longest', label: 'Longest below its jump', get: null },
      { key: 'since', label: 'Biggest drop since the jump', get: (r) => (r.catalyst?.level > 0 && r.catalyst?.last > 0 ? r.catalyst.last / r.catalyst.level - 1 : null), dir: 1 },
      { key: 'shorts', label: 'Most shares sold short', get: (r) => num(r.shorts?.siPct), dir: -1 },
      { key: 'shortsUp', label: 'Shorts rising fastest', get: (r) => num(r.shorts?.siChange), dir: -1 },
      { key: 'cash', label: 'Least cash', get: (r) => num(r.runway?.cash), dir: 1 },
      { key: 'ticker', label: 'Ticker A–Z', get: (r) => r.ticker, dir: 1 },
    ],
    filters: ['q', 'trend', 'price'],
  },
})

export const EMPTY_QUERY = Object.freeze({ sort: null, q: '', groups: [], levels: [], checks: [], facts: [], pfcfMin: null, pfcfMax: null, usualMin: null, underUsual: false, pbMax: null, trend: null, priceMin: null, priceMax: null, hideChanged: false })

// A row's group (theme) and price, whichever page shaped it.
export const groupOf = (r) => r.grp ?? r.leader_traits?.theme?.name ?? null
export const priceOf = (r) => num(r.close) ?? num(r.catalyst?.last)

// rows → rows filtered and sorted by query, for one spec. The list's own order
// is kept for the default sort (rows arrive already in it) and as the tie-break.
export function queryRows(rows, query, specKey) {
  const spec = LIST_SPECS[specKey]
  const qy = { ...EMPTY_QUERY, ...(query ?? {}) }
  const text = String(qy.q ?? '').trim().toLowerCase()
  const out = (rows ?? []).map((r, i) => ({ r, i })).filter(({ r }) => {
    if (text && !(r.ticker?.toLowerCase().includes(text) || String(groupOf(r) ?? '').toLowerCase().includes(text))) return false
    if (qy.groups.length && !qy.groups.includes(groupOf(r))) return false
    if (qy.levels.length && !qy.levels.some((k) => (r.under ?? r.at_levels ?? []).includes(k))) return false
    if (qy.checks.length) {
      const ok = new Map((r.checks ?? []).map((c) => [c.key, c.ok]))
      if (!qy.checks.every((k) => ok.get(k) === true)) return false
    }
    if (qy.facts.length && !qy.facts.every((k) => (r.facts ?? []).includes(k))) return false
    if (num(qy.pfcfMin) != null && !(num(r.pfcf) >= num(qy.pfcfMin))) return false
    if (num(qy.usualMin) != null && !(num(r.own_mid) >= num(qy.usualMin))) return false
    if (qy.underUsual && !(vsUsual(r) < 1)) return false
    if (num(qy.pfcfMax) != null && !(num(r.pfcf) > 0 && num(r.pfcf) <= num(qy.pfcfMax))) return false
    if (num(qy.pbMax) != null && !(num(r.pb) > 0 && num(r.pb) <= num(qy.pbMax))) return false
    if (qy.trend) {
      const m = sparkMove(r.spark)
      if (m == null || (qy.trend === 'up' ? m < 0 : m >= 0)) return false
    }
    const p = priceOf(r)
    if (num(qy.priceMin) != null && !(p != null && p >= num(qy.priceMin))) return false
    if (num(qy.priceMax) != null && !(p != null && p <= num(qy.priceMax))) return false
    if (qy.hideChanged && r.since) return false
    return true
  })
  const sort = spec?.sorts.find((s) => s.key === qy.sort) ?? spec?.sorts[0]
  if (sort?.get) out.sort((a, b) => cmp(sort.get(a.r), sort.get(b.r), sort.dir) || a.i - b.i)
  return out.map((x) => x.r)
}

// How many filters are on (the badge on the Filters button); the sort and the
// search box don't count.
export function activeCount(query) {
  const q = { ...EMPTY_QUERY, ...(query ?? {}) }
  return (q.groups.length ? 1 : 0) + (q.levels.length ? 1 : 0) + (q.checks.length ? 1 : 0) + (q.facts.length ? 1 : 0)
    + (num(q.pfcfMin) != null ? 1 : 0) + (num(q.usualMin) != null ? 1 : 0) + (q.underUsual ? 1 : 0)
    + (num(q.pfcfMax) != null ? 1 : 0) + (num(q.pbMax) != null ? 1 : 0) + (q.trend ? 1 : 0)
    + (num(q.priceMin) != null || num(q.priceMax) != null ? 1 : 0) + (q.hideChanged ? 1 : 0)
}

// Groups present in the rows, most common first (the filter sheet's chips).
export function groupsIn(rows) {
  const n = new Map()
  for (const r of rows ?? []) { const g = groupOf(r); if (g) n.set(g, (n.get(g) ?? 0) + 1) }
  return [...n.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([name, count]) => ({ name, count }))
}
