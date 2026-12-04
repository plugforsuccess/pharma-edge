// Search, sort and filter for the screens (owner, 2026-12-04: "a robust
// sophisticated first class sort and filter functionality for these lists").
// One control bar per list: a search box, Sort and Filters buttons, the active
// choices as removable chips, and a sheet with every filter and a live count.
// The query itself (and every rule) is utils/listQuery.js; choices are kept
// on this device per list.
import { useMemo, useState } from 'react'
import clsx from 'clsx'
import { ArrowUpDown, Check, Search, SlidersHorizontal, X } from 'lucide-react'
import Modal from './Modal'
import { LIST_SPECS, EMPTY_QUERY, activeCount, groupsIn, queryRows } from '../utils/listQuery'

const LEVELS = [['cf10', 'Under 10× cash flow'], ['cf15', 'Under 15× cash flow'], ['book', 'Near book value'], ['cash', 'Under cash per share']]
const CHECKS = [['cash', 'Cash flow'], ['growth', 'Growing'], ['debt', 'Debt'], ['backing', 'Backed by cash'], ['profit', 'Profitable'], ['equity', 'Equity']]
const FACTS = [['own', 'Highest 5% of its own 5 years'], ['group', 'Top 10% of its group'], ['rich', '40× cash flow or more']]
const PFCF_MAX = [null, 5, 8, 10, 15]
const PFCF_MIN = [null, 20, 30, 40]
const USUAL_MIN = [null, 20, 30, 40]
const PB_MAX = [null, 0.8, 1, 1.5]
const TREND = [[null, 'Any'], ['up', 'Up'], ['down', 'Down']]

const load = (k) => { try { const v = JSON.parse(localStorage.getItem(k) ?? 'null'); return v && typeof v === 'object' ? { ...EMPTY_QUERY, ...v } : { ...EMPTY_QUERY } } catch { return { ...EMPTY_QUERY } } }
const save = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)) } catch { /* private mode */ } }

// The query for one list, kept on this device.
export function useListQuery(storageKey) {
  const [query, setState] = useState(() => load(storageKey))
  const setQuery = (next) => setState((prev) => { const v = typeof next === 'function' ? next(prev) : next; save(storageKey, v); return v })
  return [query, setQuery]
}

const toggle = (arr, v) => (arr.includes(v) ? arr.filter((x) => x !== v) : [...arr, v])
const times = (m) => `${m}×`

function Pill({ on, onClick, children, className }) {
  return (
    <button type="button" onClick={onClick} aria-pressed={on}
      className={clsx('shrink-0 min-h-[36px] px-3 rounded-full text-[13px] border inline-flex items-center gap-1.5 transition',
        on ? 'bg-fg text-bg border-fg font-medium' : 'border-border text-subtle hover:text-fg', className)}>
      {on && <Check size={13} aria-hidden />}{children}
    </button>
  )
}

function Section({ title, children }) {
  return (
    <div>
      <div className="text-[11px] uppercase tracking-[0.12em] text-muted font-semibold mb-2">{title}</div>
      <div className="flex flex-wrap gap-2">{children}</div>
    </div>
  )
}

// specKey: 'under' | 'all' | 'above' | 'strong' | 'breaking'. rows: the list before the
// query (for group chips and the live count). The list renders queryRows itself.
export default function ListControls({ specKey, rows, query, setQuery, shown, placeholder = 'Search ticker or group' }) {
  const spec = LIST_SPECS[specKey]
  const has = (k) => spec.filters.includes(k)
  const [sortOpen, setSortOpen] = useState(false)
  const [filterOpen, setFilterOpen] = useState(false)
  const [draft, setDraft] = useState(query)
  const groups = useMemo(() => groupsIn(rows), [rows])
  const draftCount = useMemo(() => (filterOpen ? queryRows(rows, draft, specKey).length : 0), [filterOpen, rows, draft, specKey])
  const sort = spec.sorts.find((s) => s.key === query.sort) ?? spec.sorts[0]
  const nActive = activeCount(query)
  const set = (patch) => setQuery({ ...query, ...patch })
  const openFilters = () => { setDraft(query); setFilterOpen(true) }
  const d = (patch) => setDraft((q) => ({ ...q, ...patch }))

  // Active choices as removable chips.
  const chips = []
  if (sort.key !== spec.sorts[0].key) chips.push({ key: 'sort', label: sort.label, clear: { sort: null } })
  if (query.groups.length) chips.push({ key: 'groups', label: query.groups.join(', '), clear: { groups: [] } })
  if (query.levels.length) chips.push({ key: 'levels', label: query.levels.map((k) => LEVELS.find((l) => l[0] === k)?.[1]).join(' or '), clear: { levels: [] } })
  if (query.checks.length) chips.push({ key: 'checks', label: `Passes ${query.checks.map((k) => CHECKS.find((c) => c[0] === k)?.[1]).join(' + ')}`, clear: { checks: [] } })
  if (query.facts.length) chips.push({ key: 'facts', label: query.facts.map((k) => FACTS.find((f) => f[0] === k)?.[1]).join(' + '), clear: { facts: [] } })
  if (query.pfcfMin != null) chips.push({ key: 'pfcfMin', label: `≥ ${times(query.pfcfMin)} cash flow`, clear: { pfcfMin: null } })
  if (query.usualMin != null) chips.push({ key: 'usualMin', label: `Usually ${times(query.usualMin)}+`, clear: { usualMin: null } })
  if (query.underUsual) chips.push({ key: 'underUsual', label: 'Under its usual now', clear: { underUsual: false } })
  if (query.pfcfMax != null) chips.push({ key: 'pfcf', label: `≤ ${times(query.pfcfMax)} cash flow`, clear: { pfcfMax: null } })
  if (query.pbMax != null) chips.push({ key: 'pb', label: `≤ ${times(query.pbMax)} book`, clear: { pbMax: null } })
  if (query.trend) chips.push({ key: 'trend', label: query.trend === 'up' ? 'Up over 3 months' : 'Down over 3 months', clear: { trend: null } })
  if (query.priceMin != null || query.priceMax != null) chips.push({ key: 'price', label: `Price ${query.priceMin != null ? `$${query.priceMin}` : ''}–${query.priceMax != null ? `$${query.priceMax}` : ''}`, clear: { priceMin: null, priceMax: null } })
  if (query.hideChanged) chips.push({ key: 'changed', label: 'No big change since report', clear: { hideChanged: false } })

  return (
    <div className="mt-3">
      <div className="flex items-center gap-2">
        <label className="flex-1 min-w-0 h-11 px-3.5 rounded-full bg-card border border-border flex items-center gap-2 focus-within:border-amber-400/50">
          <Search size={15} className="text-muted shrink-0" aria-hidden />
          <input value={query.q} onChange={(e) => set({ q: e.target.value })} placeholder={placeholder} aria-label="Search this list"
            autoCapitalize="characters" autoCorrect="off" spellCheck={false}
            className="flex-1 min-w-0 bg-transparent text-[16px] text-fg placeholder:text-muted outline-none" />
          {query.q && <button type="button" onClick={() => set({ q: '' })} aria-label="Clear search" className="text-muted hover:text-fg"><X size={15} /></button>}
        </label>
        <button type="button" onClick={() => setSortOpen(true)} aria-label={`Sort: ${sort.label}`}
          className={clsx('h-11 w-11 rounded-full border flex items-center justify-center', sort.key !== spec.sorts[0].key ? 'border-amber-400/50 text-amber-300' : 'border-border text-subtle hover:text-fg')}>
          <ArrowUpDown size={17} aria-hidden />
        </button>
        <button type="button" onClick={openFilters} aria-label={`Filters${nActive ? `, ${nActive} on` : ''}`}
          className={clsx('relative h-11 w-11 rounded-full border flex items-center justify-center', nActive ? 'border-amber-400/50 text-amber-300' : 'border-border text-subtle hover:text-fg')}>
          <SlidersHorizontal size={17} aria-hidden />
          {nActive > 0 && <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-amber-400 text-bg text-[11px] font-semibold leading-[18px] text-center">{nActive}</span>}
        </button>
      </div>

      {(chips.length > 0 || query.q) && (
        <div className="mt-2 flex items-center gap-2 overflow-x-auto no-scrollbar -mx-1 px-1">
          <span className="shrink-0 text-[11px] text-muted">{shown} shown</span>
          {chips.map((c) => (
            <button key={c.key} type="button" onClick={() => set(c.clear)}
              className="shrink-0 h-8 pl-3 pr-2 rounded-full bg-amber-400/10 border border-amber-400/30 text-[12px] text-amber-200 inline-flex items-center gap-1 whitespace-nowrap">
              {c.label} <X size={13} aria-hidden />
            </button>
          ))}
          {chips.length > 1 && <button type="button" onClick={() => setQuery({ ...EMPTY_QUERY, q: query.q })} className="shrink-0 h-8 px-2 text-[12px] text-subtle hover:text-fg">Clear all</button>}
        </div>
      )}

      <Modal open={sortOpen} onClose={() => setSortOpen(false)} ariaLabel="Sort" size="md">
        <div className="flex items-center"><h2 className="flex-1 text-base font-semibold">Sort by</h2>
          <button type="button" onClick={() => setSortOpen(false)} aria-label="Close" className="-mr-2 min-h-[44px] min-w-[44px] flex items-center justify-center text-subtle hover:text-fg"><X size={18} /></button></div>
        <ul className="-mx-2">
          {spec.sorts.map((s, i) => (
            <li key={s.key}>
              <button type="button" onClick={() => { set({ sort: i === 0 ? null : s.key }); setSortOpen(false) }}
                className={clsx('w-full min-h-[48px] px-2 rounded-xl flex items-center gap-3 text-left text-sm', s.key === sort.key ? 'text-fg font-semibold' : 'text-subtle hover:text-fg')}>
                <span className="flex-1">{s.label}{i === 0 ? ' (default)' : ''}</span>
                {s.key === sort.key && <Check size={16} className="text-amber-300" aria-hidden />}
              </button>
            </li>
          ))}
        </ul>
      </Modal>

      <Modal open={filterOpen} onClose={() => setFilterOpen(false)} ariaLabel="Filters" size="lg">
        <div className="flex items-center"><h2 className="flex-1 text-base font-semibold">Filters</h2>
          <button type="button" onClick={() => setFilterOpen(false)} aria-label="Close" className="-mr-2 min-h-[44px] min-w-[44px] flex items-center justify-center text-subtle hover:text-fg"><X size={18} /></button></div>

        {has('groups') && groups.length > 1 && (
          <Section title="Group">
            {groups.map((g) => <Pill key={g.name} on={draft.groups.includes(g.name)} onClick={() => d({ groups: toggle(draft.groups, g.name) })}>{g.name} <span className="opacity-60">{g.count}</span></Pill>)}
          </Section>
        )}
        {has('levels') && (
          <Section title="Under which level (any)">
            {LEVELS.map(([k, label]) => <Pill key={k} on={draft.levels.includes(k)} onClick={() => d({ levels: toggle(draft.levels, k) })}>{label}</Pill>)}
          </Section>
        )}
        {has('checks') && (
          <Section title="Must pass">
            {CHECKS.filter(([k]) => (rows ?? []).some((r) => (r.checks ?? []).some((c) => c.key === k))).map(([k, label]) => <Pill key={k} on={draft.checks.includes(k)} onClick={() => d({ checks: toggle(draft.checks, k) })}>{label}</Pill>)}
          </Section>
        )}
        {has('facts') && (
          <Section title="Must have">
            {FACTS.map(([k, label]) => <Pill key={k} on={draft.facts.includes(k)} onClick={() => d({ facts: toggle(draft.facts, k) })}>{label}</Pill>)}
          </Section>
        )}
        {has('pfcfMin') && (
          <Section title="Price ÷ cash flow today, at least">
            {PFCF_MIN.map((m) => <Pill key={String(m)} on={draft.pfcfMin === m} onClick={() => d({ pfcfMin: m })}>{m == null ? 'Any' : times(m)}</Pill>)}
          </Section>
        )}
        {has('usualMin') && (
          <Section title="Its usual multiple (5-yr typical), at least">
            {USUAL_MIN.map((m) => <Pill key={String(m)} on={draft.usualMin === m} onClick={() => d({ usualMin: m })}>{m == null ? 'Any' : times(m)}</Pill>)}
            {has('underUsual') && <Pill on={draft.underUsual} onClick={() => d({ underUsual: !draft.underUsual })}>And under it today</Pill>}
          </Section>
        )}
        {has('pfcfMax') && (
          <Section title="Price ÷ cash flow at most">
            {PFCF_MAX.map((m) => <Pill key={String(m)} on={draft.pfcfMax === m} onClick={() => d({ pfcfMax: m })}>{m == null ? 'Any' : times(m)}</Pill>)}
          </Section>
        )}
        {has('pbMax') && (
          <Section title="Price ÷ book at most">
            {PB_MAX.map((m) => <Pill key={String(m)} on={draft.pbMax === m} onClick={() => d({ pbMax: m })}>{m == null ? 'Any' : times(m)}</Pill>)}
          </Section>
        )}
        {has('trend') && (
          <Section title="Past 3 months">
            {TREND.map(([k, label]) => <Pill key={String(k)} on={draft.trend === k} onClick={() => d({ trend: k })}>{label}</Pill>)}
          </Section>
        )}
        {has('price') && (
          <Section title="Share price">
            <div className="flex items-center gap-2 w-full">
              {[['priceMin', 'Min'], ['priceMax', 'Max']].map(([k, label]) => (
                <label key={k} className="flex-1 h-11 px-3 rounded-xl bg-card border border-border flex items-center gap-1 text-subtle">
                  <span className="text-[12px]">{label} $</span>
                  <input inputMode="decimal" value={draft[k] ?? ''} onChange={(e) => { const v = e.target.value.replace(/[^0-9.]/g, ''); d({ [k]: v === '' ? null : v }) }}
                    className="flex-1 min-w-0 bg-transparent text-[16px] text-fg outline-none" aria-label={`${label} price`} />
                </label>
              ))}
            </div>
          </Section>
        )}
        {has('hideChanged') && (
          <Section title="Since the annual report">
            <Pill on={draft.hideChanged} onClick={() => d({ hideChanged: !draft.hideChanged })}>Hide companies that changed a lot</Pill>
          </Section>
        )}

        <div className="sticky bottom-0 -mx-5 -mb-5 px-5 py-3 bg-bg-elev border-t border-hairline flex items-center gap-3">
          <button type="button" onClick={() => setDraft({ ...EMPTY_QUERY, q: query.q, sort: query.sort })} className="min-h-[44px] px-2 text-sm text-subtle hover:text-fg">Reset</button>
          <button type="button" onClick={() => { setQuery({ ...draft, q: query.q, sort: query.sort }); setFilterOpen(false) }}
            className="flex-1 min-h-[44px] rounded-full bg-fg text-bg text-sm font-semibold">
            Show {draftCount} stock{draftCount === 1 ? '' : 's'}
          </button>
        </div>
      </Modal>
    </div>
  )
}
