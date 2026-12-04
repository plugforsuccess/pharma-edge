// /charts/value — the value list (owner, 2026-12-04: "We need a new master
// list that pushes stocks trading below their value levels"). Every universe
// stock whose last close is at or under a level its own numbers set — 10× or
// 15× free cash flow per share, near book value, or (cash burners) cash per
// share — from value_peers, written after each close by scripts/value-peers.mjs.
// Since 2026-12-04 it is the Value screen of the hub on /charts (Strong ·
// Value · Breaking), sides Discount (under its numbers) · Premium (far above);
// /charts/value redirects there.
// The company checks lead the order: a stock can be cheap because the
// business is failing, and the checks are what tell those apart. Facts only;
// no score, verdict or buy / sell wording. Order and filters: utils/valueList.js.
import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import clsx from 'clsx'
import { ChevronRight } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { Sparkline } from '../components/ConfluenceLeaders'
import AlsoOn from '../components/AlsoOn'
import ListControls, { useListQuery } from '../components/ListControls'
import { queryRows, vsUsual } from '../utils/listQuery'
import { valueList, underLabel, aboveList, aboveLabel, checkMarks } from '../utils/valueList'

const FILTER_KEY = 'cm:value-list-filter:v2' // v2: opens on Passes every check (owner, 2026-12-04)
const SIDE_KEY = 'cm:value-list-side'
const FILTERS = [['checks', 'Passes every check'], ['all', 'All'], ['cash', 'Burning cash'], ['banks', 'Banks']]
const day = (t) => (t ? new Date(`${t}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }) : '')
const price = (x) => (x == null ? '—' : `$${x >= 100 ? x.toFixed(0) : x.toFixed(2)}`)
const pct = (g) => `${g < 0 ? '−' : '+'}${Math.abs(g * 100).toFixed(0)}%`
const load = (k, d) => { try { return localStorage.getItem(k) ?? d } catch { return d } }
const save = (k, v) => { try { localStorage.setItem(k, v) } catch { /* private mode */ } }

export default function ValueList() {
  const [rows, setRows] = useState(undefined)
  const [filter, setFilter] = useState(() => load(FILTER_KEY, 'checks'))
  const pick = (k) => { setFilter(k); save(FILTER_KEY, k) }
  // Under / Far above (owner, 2026-12-04: overvalued stocks "should be pushed too").
  const [side, setSide] = useState(() => load(SIDE_KEY, 'under'))
  const pickSide = (k) => { setSide(k); save(SIDE_KEY, k) }
  useEffect(() => {
    let cancelled = false
    supabase.from('value_peers').select('ticker, grp, kind, close, as_of, levels, at_levels, checks_met, checks_n, checks, since, spark, pfcf, pb, own_above, own_high, own_mid, own_low, grp_above').limit(2000)
      .then(({ data, error }) => { if (!cancelled) setRows(error ? null : data ?? []) })
    return () => { cancelled = true }
  }, [])
  const asOf = useMemo(() => (rows ?? []).reduce((m, r) => (r.as_of > m ? r.as_of : m), ''), [rows])
  const list = useMemo(() => valueList(rows, { filter, today: asOf || null }), [rows, filter, asOf])
  const counts = useMemo(() => Object.fromEntries(FILTERS.map(([k]) => [k, valueList(rows, { filter: k, today: asOf || null }).length])), [rows, asOf])
  const above = useMemo(() => aboveList(rows, { today: asOf || null }), [rows, asOf])
  const scanned = rows?.filter((r) => Array.isArray(r.levels)).length ?? 0
  // Search, sort and filter on top of the preset chips (owner, 2026-12-04).
  const [qUnder, setQUnder] = useListQuery('cm:list:under')
  const [qAbove, setQAbove] = useListQuery('cm:list:above')
  const shownUnder = useMemo(() => queryRows(list, qUnder, 'under'), [list, qUnder])
  const shownAbove = useMemo(() => queryRows(above, qAbove, 'above'), [above, qAbove])
  // All (owner, 2026-12-04: search by today's multiple and its usual one): every
  // fresh company row, lowest price ÷ cash flow first (no multiple last).
  const all = useMemo(() => (rows ?? []).filter((r) => Array.isArray(r.levels) && (!asOf || !r.as_of || (Date.parse(asOf) - Date.parse(r.as_of)) / 864e5 <= 10))
    .sort((a, b) => (Number(a.pfcf) > 0 ? Number(a.pfcf) : Infinity) - (Number(b.pfcf) > 0 ? Number(b.pfcf) : Infinity) || a.ticker.localeCompare(b.ticker)), [rows, asOf])
  const [qAll, setQAll] = useListQuery('cm:list:all')
  const shownAll = useMemo(() => queryRows(all, qAll, 'all'), [all, qAll])

  return (
    <section className="mb-5">
      <div className="text-[11px] text-muted">{asOf ? `As of ${day(asOf)} close` : 'Updated after each close'}{scanned ? ` · ${scanned} stocks checked` : ''}</div>
      <h2 className="mt-0.5 text-[28px] leading-9 font-semibold tracking-tight">Value</h2>
      <p className="text-sm text-subtle">{side === 'under'
        ? 'Discount: priced at or under a level the company’s own numbers set — 10× or 15× free cash flow, book value, or cash per share.'
        : side === 'above' ? 'Premium: priced far above the company’s own cash flow — at least two of the three facts below.'
        : 'All: every stock with company numbers — today’s price ÷ cash flow beside its usual one. Filter by either.'}</p>

      <div className="mt-3 grid grid-cols-3 p-1 rounded-full bg-card border border-border">
        {[['under', 'Discount', counts.checks], ['above', 'Premium', above.length], ['all', 'All', all.length]].map(([k, label, n]) => (
          <button key={k} type="button" onClick={() => pickSide(k)}
            className={clsx('min-h-[36px] rounded-full text-sm', side === k ? 'bg-fg text-bg font-medium' : 'text-subtle hover:text-fg')}>
            {label}{n ? ` · ${n}` : ''}
          </button>
        ))}
      </div>

      {side === 'under' && (
        <div className="mt-3 flex gap-2 overflow-x-auto -mx-1 px-1">
          {FILTERS.map(([k, label]) => (
            <button key={k} type="button" onClick={() => pick(k)}
              className={clsx('shrink-0 min-h-[36px] px-3.5 rounded-full text-sm border', filter === k ? 'bg-fg text-bg border-fg' : 'border-border text-subtle hover:text-fg')}>
              {label}{counts[k] ? ` ${counts[k]}` : ''}
            </button>
          ))}
        </div>
      )}

      {side === 'under' && <ListControls specKey="under" rows={list} query={qUnder} setQuery={setQUnder} shown={shownUnder.length} />}
      {side === 'all' && <ListControls specKey="all" rows={all} query={qAll} setQuery={setQAll} shown={shownAll.length} />}
      {side === 'above' && <ListControls specKey="above" rows={above} query={qAbove} setQuery={setQAbove} shown={shownAbove.length} />}

      {rows === undefined && <div className="mt-6 text-sm text-muted">Loading…</div>}
      {rows === null && <div className="mt-6 text-sm text-red-300">Couldn't load the list.</div>}
      {rows?.length > 0 && !scanned && <div className="mt-6 text-sm text-muted">The list fills after tonight's close. Check back tomorrow.</div>}
      {side === 'under' && scanned > 0 && list.length === 0 && <div className="mt-6 text-sm text-subtle">No stock fits this filter today.</div>}
      {side === 'under' && list.length > 0 && shownUnder.length === 0 && <div className="mt-6 text-sm text-subtle">No stock matches these filters.</div>}
      {side === 'under' && shownUnder.length > 0 && (
        <ul className="mt-4 bg-card border border-border rounded-2xl divide-y divide-hairline overflow-hidden">
          {shownUnder.map((r) => <Row key={r.ticker} r={r} />)}
        </ul>
      )}

      {side === 'above' && scanned > 0 && above.length === 0 && <div className="mt-6 text-sm text-subtle">No stock has two of the facts today.</div>}
      {side === 'above' && above.length > 0 && shownAbove.length === 0 && <div className="mt-6 text-sm text-subtle">No stock matches these filters.</div>}
      {side === 'above' && shownAbove.length > 0 && (
        <ul className="mt-4 bg-card border border-border rounded-2xl divide-y divide-hairline overflow-hidden">
          {shownAbove.map((r) => <AboveRow key={r.ticker} r={r} />)}
        </ul>
      )}
      {side === 'all' && all.length > 0 && shownAll.length === 0 && <div className="mt-6 text-sm text-subtle">No stock matches these filters.</div>}
      {side === 'all' && shownAll.length > 0 && (
        <ul className="mt-4 bg-card border border-border rounded-2xl divide-y divide-hairline overflow-hidden">
          {shownAll.slice(0, 300).map((r) => <AllRow key={r.ticker} r={r} />)}
        </ul>
      )}
      {side === 'all' && shownAll.length > 300 && <div className="mt-2 text-[11px] text-muted">Showing 300 of {shownAll.length} — search or filter to narrow it.</div>}
      {side === 'all' && (
        <p className="mt-4 text-[11px] text-muted">
          Usual = the middle of its daily price ÷ free cash flow over the past 5 years, each day priced against the annual report on file that day. A stock can stay far under its usual multiple for years if the market expects less growth.
        </p>
      )}
      {side === 'above' && (
        <p className="mt-4 text-[11px] text-muted">
          The facts: its price-to-free-cash-flow is in the highest 5% of its own past 5 years; it is higher than 90% of the stocks it trades with; it is 40× free cash flow or more. Expensive stocks can keep rising for a long time. These are prices, not a call that they will fall.
        </p>
      )}

      {side === 'under' && <p className="mt-4 text-[11px] text-muted">
        The checks: Cash flow = free cash flow positive this year and over 3 years · Growing = above 3 years ago, positive in 3 of 4 · Debt = under 1.5× equity · Backed by cash = 80¢+ of free cash flow per $1 of profit (banks: profitable, equity). – = not enough reports yet.
      </p>}
      {side === 'under' && <p className="mt-2 text-[11px] text-muted">
        Levels come from each company's latest annual report (cash per share from its latest quarter), checked against the last close. A stock can be cheap because the business is shrinking; the checks show free cash flow, its trend, debt and whether profit is backed by cash. The list covers the app's {scanned || '~540'} tracked stocks, not the whole market.
      </p>}
      <p className="mt-2 text-[11px] text-muted">General information, the same for every subscriber — not personalized investment advice. Not a forecast: a stock can fall through every level.</p>
    </section>
  )
}

// Ticker + price + sparkline, then one chip per level it's under (with how
// far under), the checks met, and its group. Tap → the entry chart.
function Row({ r }) {
  const spark = Array.isArray(r.spark) && r.spark.length > 2 ? r.spark.map(Number) : null
  const up = spark ? spark[spark.length - 1] >= spark[0] : true
  const gapOf = (k) => r.levels?.find((l) => l.key === k)?.gap
  // cf10 implies cf15: show the deeper one only.
  const shown = r.under.includes('cf10') ? r.under.filter((k) => k !== 'cf15') : r.under
  return (
    <li>
      <Link to={`/charts/entry/${encodeURIComponent(r.ticker)}?from=value`} className="flex items-start gap-3 px-4 py-3 hover:bg-white/[0.02]">
        <div className="flex-1 min-w-0">
          <div className="flex items-baseline gap-2">
            <span className="text-base font-semibold text-fg">{r.ticker}</span>
            <span className="text-sm font-mono-tab text-subtle">{price(Number(r.close))}</span>
            {r.grp && <span className="text-[11px] text-muted truncate">{r.grp}</span>}
          </div>
          <AlsoOn ticker={r.ticker} screen="value" className="mt-1" />
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {shown.map((k) => {
              const g = gapOf(k)
              return (
                <span key={k} className="text-[11px] px-2 py-0.5 rounded-full bg-amber-400/10 text-amber-300 border border-amber-400/20 whitespace-nowrap">
                  {underLabel(k)}{g != null && k !== 'book' ? ` ${pct(g)}` : ''}
                </span>
              )
            })}
          </div>
          <div className={clsx('mt-1.5 text-[11px]', r.allChecks ? 'text-green-400' : r.checks_n ? 'text-subtle' : 'text-muted')}>
            {r.checks_n ? `${r.checks_met} of ${r.checks_n} company checks met` : 'No company checks on file'}
          </div>
          <CheckMarks checks={r.checks} />
          {r.since && <SinceChip since={r.since} />}
        </div>
        <div className="shrink-0 flex items-center gap-2 pt-1">
          <Sparkline values={spark} className={clsx('w-16', up ? 'text-green-400' : 'text-red-400')} height={28} />
          <ChevronRight size={14} className="text-muted" aria-hidden />
        </div>
      </Link>
    </li>
  )
}

// Far above: ticker, price, group, one red-tinted chip per fact lit. Tap → the chart.
function AboveRow({ r }) {
  const spark = Array.isArray(r.spark) && r.spark.length > 2 ? r.spark.map(Number) : null
  const up = spark ? spark[spark.length - 1] >= spark[0] : true
  return (
    <li>
      <Link to={`/charts/entry/${encodeURIComponent(r.ticker)}?from=value`} className="flex items-start gap-3 px-4 py-3 hover:bg-white/[0.02]">
        <div className="flex-1 min-w-0">
          <div className="flex items-baseline gap-2">
            <span className="text-base font-semibold text-fg">{r.ticker}</span>
            <span className="text-sm font-mono-tab text-subtle">{price(Number(r.close))}</span>
            {r.grp && <span className="text-[11px] text-muted truncate">{r.grp}</span>}
          </div>
          <AlsoOn ticker={r.ticker} screen="value" className="mt-1" />
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {r.facts.map((k) => (
              <span key={k} className="text-[11px] px-2 py-0.5 rounded-full bg-red-400/10 text-rose-300 border border-red-400/20 whitespace-nowrap">{aboveLabel(k, r)}</span>
            ))}
          </div>
          {r.own_high > 0 && <div className="mt-1.5 text-[11px] text-subtle">Its own high end: {Number(r.own_high) >= 10 ? Number(r.own_high).toFixed(0) : Number(r.own_high).toFixed(1)}× cash flow</div>}
        </div>
        <div className="shrink-0 flex items-center gap-2 pt-1">
          <Sparkline values={spark} className={clsx('w-16', up ? 'text-green-400' : 'text-red-400')} height={28} />
          <ChevronRight size={14} className="text-muted" aria-hidden />
        </div>
      </Link>
    </li>
  )
}

// All: ticker, price, group, today's multiple and its usual one, checks met.
const mult = (m) => `${m >= 10 ? m.toFixed(0) : m.toFixed(1)}×`
function AllRow({ r }) {
  const spark = Array.isArray(r.spark) && r.spark.length > 2 ? r.spark.map(Number) : null
  const up = spark ? spark[spark.length - 1] >= spark[0] : true
  const m = Number(r.pfcf), u = Number(r.own_mid), v = vsUsual(r)
  return (
    <li>
      <Link to={`/charts/entry/${encodeURIComponent(r.ticker)}?from=value`} className="flex items-start gap-3 px-4 py-3 hover:bg-white/[0.02]">
        <div className="flex-1 min-w-0">
          <div className="flex items-baseline gap-2">
            <span className="text-base font-semibold text-fg">{r.ticker}</span>
            <span className="text-sm font-mono-tab text-subtle">{price(Number(r.close))}</span>
            {r.grp && <span className="text-[11px] text-muted truncate">{r.grp}</span>}
          </div>
          <AlsoOn ticker={r.ticker} screen="value" className="mt-1" />
          <div className="mt-1.5 text-sm text-fg">
            {m > 0 ? <><span className="font-mono-tab">{mult(m)}</span> cash flow</> : Number(r.pb) > 0 ? <><span className="font-mono-tab">{Number(r.pb).toFixed(2)}×</span> book</> : 'No cash flow multiple'}
            {u > 0 && <span className="text-subtle"> · usually <span className="font-mono-tab">{mult(u)}</span></span>}
          </div>
          {v != null && <div className={clsx('mt-0.5 text-[11px]', v < 1 ? 'text-amber-300' : 'text-subtle')}>{v < 1 ? `${Math.round((1 - v) * 100)}% under its usual multiple` : `${Math.round((v - 1) * 100)}% over its usual multiple`}</div>}
          <div className={clsx('mt-1 text-[11px]', r.checks_n && r.checks_met === r.checks_n ? 'text-green-400' : 'text-muted')}>
            {r.checks_n ? `${r.checks_met} of ${r.checks_n} company checks met` : 'No company checks on file'}
          </div>
          {r.since && <SinceChip since={r.since} />}
        </div>
        <div className="shrink-0 flex items-center gap-2 pt-1">
          <Sparkline values={spark} className={clsx('w-16', up ? 'text-green-400' : 'text-red-400')} height={28} />
          <ChevronRight size={14} className="text-muted" aria-hidden />
        </div>
      </Link>
    </li>
  )
}

// Each company check by name (owner, 2026-12-04: "what are the checks"):
// ✓ met, ✗ not met, – no data yet (a young company has too few reports).
function CheckMarks({ checks }) {
  const marks = checkMarks(checks)
  if (!marks.length) return null
  return (
    <div className="mt-1 flex flex-wrap gap-x-2.5 gap-y-0.5 text-[11px]">
      {marks.map((m) => (
        <span key={m.key} className={clsx('whitespace-nowrap', m.ok === true ? 'text-green-400' : m.ok === false ? 'text-rose-300/80' : 'text-muted')}>
          {m.ok === true ? '✓' : m.ok === false ? '✗' : '–'} {m.label}
        </span>
      ))}
    </div>
  )
}

// Shares or debt moved a lot since the annual report the levels use (a merger,
// a big stock sale, new borrowing) — the levels are rough until the next one.
function SinceChip({ since }) {
  const bits = [since.disposal && (since.disposal === 'spinoff' ? 'spin-off' : 'business split off'), since.shares != null && `shares ${since.shares >= 0 ? '+' : '−'}${Math.round(Math.abs(since.shares) * 100)}%`,
    since.debt != null && `debt ${since.debt >= 0 ? '+' : '−'}${Math.round(Math.abs(since.debt) * 100)}%`].filter(Boolean)
  return (
    <div className="mt-1.5 inline-flex text-[11px] px-2 py-0.5 rounded-full border border-amber-400/30 text-amber-200/90 whitespace-nowrap">
      Changed since its last report · {bits.join(' · ')}
    </div>
  )
}
