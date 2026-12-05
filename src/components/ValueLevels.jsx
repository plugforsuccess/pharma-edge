import clsx from 'clsx'
import { Check, Minus, X } from 'lucide-react'
import { VALUE, valueLevels, valueRatios, valueChecks, shareAbove, changeSinceReport, impliedGrowth, sizeGroup, baseRate } from '../utils/valueLevels'
import GROWTH_RATES from '../data/growthBaseRates.json'

// The entry chart's Value levels card (owner, 2026-12-02: "I need to know what
// these fundamental levels for every stock"): the prices a company's own
// numbers put under the stock — 15× and 10× free cash flow per share, book
// value per share, the 52-week low — each against the last close, then the
// company checks. The same levels draw as gold dashed lines on the price
// chart ("On price → Value levels"). Facts only: no score, no verdict, no
// buy / sell wording; "at or under" is gold, never green or red.
//   f      useValueLevels(ticker): undefined loading · null failed ·
//          { known: false, why } · companyFundamentals
//   close  the last close      low  yearLow(bars) → { price, t }
//   own    ownRange(f, bars): the stock against its own past 5 years (owner,
//          2026-12-02: "how far variances are known to stretch") — today's
//          multiple, where it ranks among those days, and the low / typical /
//          high multiple priced on today's figure. A fixed 15× fits no
//          industry; this is the stock's own yardstick. null = not shown.
//   peers  peerRange(...) + { grp, asOf }: the stock against its industry
//          group (value_peers, nightly) — today's multiple and its rank in
//          the group, then the group's lower quarter / typical / upper
//          quarter multiple, each as the price it makes on this stock's own
//          figure. The group is the industry fund the stock trades with
//          (themes.js), not an official sector code. null = not shown.

const money = (x) => (x == null ? '—' : `$${Number(x).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`)
function big(x) {
  if (x == null) return '—'
  const a = Math.abs(x)
  const s = a >= 1e9 ? `${(a / 1e9).toFixed(a >= 1e10 ? 0 : 1)}B` : a >= 1e6 ? `${(a / 1e6).toFixed(a >= 1e7 ? 0 : 1)}M` : a >= 1e3 ? `${(a / 1e3).toFixed(0)}K` : a.toFixed(0)
  return `${x < 0 ? '−' : ''}$${s}`
}
const dayLabel = (t) => (t ? new Date(`${t}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) : '')
const cents = (ratio) => `${Math.round(ratio * 100)}¢ per $1`

function gapText(gap) {
  if (gap == null) return null
  const p = Math.abs(gap * 100)
  if (p < 0.5) return 'price is at it'
  return `price is ${p >= 10 ? p.toFixed(0) : p.toFixed(1)}% ${gap > 0 ? 'above' : 'below'}`
}

// One level row's detail line.
function levelSub(l, r, low, cp = null) {
  if (l.key === 'book') return 'equity per share'
  if (l.key === 'low') return low?.t ? `set ${dayLabel(low.t)}` : null
  if (l.key === 'cash') {
    const used = r.burnps > 0 ? ` · ${money(r.burnps)} a share used in the latest quarter` : r.burnps != null && r.burnps <= 0 ? ' · none used in the latest quarter' : ''
    return `${big(cp?.cash)} in ${cp?.investments ? 'cash and short-term investments' : 'cash'} at ${dayLabel(cp?.end)}${used}`
  }
  return `${money(r.fps)} of free cash flow a share`
}

// Check rows in words: [label, value, sub].
function checkWords(c) {
  switch (c.key) {
    case 'cash': return ['Free cash flow positive', big(c.fcf), c.avg3 == null ? 'under 3 years on file' : `3-year average ${big(c.avg3)}`]
    case 'growth': return ['Above its level 3 years ago', c.base == null ? '—' : `${big(c.base)} then`, c.n ? `positive ${c.positive} of ${c.n} years` : null]
    case 'debt': return [`Debt under ${VALUE.debtToEquityMax}× equity`, c.negativeEquity ? 'negative equity' : c.ratio == null ? '—' : `${c.ratio.toFixed(2)}×`, null]
    case 'backing': return ['Profit backed by cash', c.ratio == null ? (c.netIncome != null && c.netIncome <= 0 ? 'no profit' : '—') : cents(c.ratio), `needs ${cents(VALUE.cashPerProfitMin)} of profit`]
    case 'profit': return ['Profitable last year', big(c.netIncome), null]
    case 'equity': return ['Equity positive', big(c.equity), null]
    default: return [c.key, '—', null]
  }
}

const WHY = {
  fund: 'A fund has no company numbers, so only the 52-week low applies.',
  'not an SEC filer': 'No US annual report is on file for this ticker, so only the 52-week low is shown.',
  'no annual report': 'No annual report is on file yet, so only the 52-week low is shown.',
}

const monthLabel = (t) => (t ? new Date(`${t}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' }) : '')
const times = (m) => `${m >= 10 ? m.toFixed(0) : m.toFixed(1)}×`

// "Against its own history", reimagined (owner, 2026-12-04: "it needs to be
// reimagined"): one plain headline (where today sits among the past days), the
// usual multiple beside today's, and one range bar — the band 9 days in 10 sat
// in, a tick at the typical multiple, a gold dot for today (log scale: multiples
// skew). The three prices sit under the bar, each on today's own figure.
const pct = (x) => `${x >= 0 ? '+' : '−'}${Math.abs(x * 100) >= 10 ? Math.abs(x * 100).toFixed(0) : Math.abs(x * 100).toFixed(1)}%`
function OwnRange({ own, r, close }) {
  const word = own.metric === 'cf' ? 'cash flow' : 'book'
  const today = own.metric === 'cf' ? r.pfcf : r.pb
  const above = shareAbove(own, today)
  const head = above == null ? 'Not enough history to rank today'
    : above >= 0.995 ? `Cheaper than every day since ${monthLabel(own.since)}`
    : above <= 0.005 ? `Pricier than every day since ${monthLabel(own.since)}`
    : above >= 0.5 ? `Cheaper than ${Math.round(above * 100)}% of days`
    : `Pricier than ${Math.round((1 - above) * 100)}% of days`
  const vals = [own.low, own.high, today].filter((v) => v > 0)
  const lo = Math.log(Math.min(...vals) * 0.85), hi = Math.log(Math.max(...vals) * 1.15)
  const pos = (m) => `${Math.min(100, Math.max(0, ((Math.log(m) - lo) / (hi - lo)) * 100))}%`
  const lv = Object.fromEntries(own.levels.map((l) => [l.key, l]))
  const col = (l, label, align) => l && (
    <div className={clsx('min-w-0', align)}>
      <div className="text-[11px] text-muted">{label}</div>
      <div className="text-sm font-mono-tab text-fg">{times(l.mult)}</div>
      <div className="text-[11px] font-mono-tab text-subtle">{money(l.price)}{close > 0 ? ` · ${pct(l.price / close - 1)}` : ''}</div>
    </div>
  )
  return (
    <div className="px-5 py-4 border-t border-hairline">
      <div className="text-[11px] uppercase tracking-[0.12em] text-muted font-semibold">Against its own history · since {monthLabel(own.since)}</div>
      <div className="mt-2 text-lg font-semibold text-fg leading-snug">{head}</div>
      <div className="text-sm text-subtle">
        {today == null ? `No ${word} multiple today` : <>Now <span className="text-amber-300 font-mono-tab">{times(today)}</span> {word} · usually <span className="font-mono-tab text-fg">{times(own.mid)}</span></>}
      </div>
      <div className="relative h-8 mt-4" aria-hidden>
        <div className="absolute inset-x-0 top-1/2 -translate-y-1/2 h-1.5 rounded-full bg-white/[0.06]" />
        <div className="absolute top-1/2 -translate-y-1/2 h-1.5 rounded-full bg-white/20" style={{ left: pos(own.low), width: `calc(${pos(own.high)} - ${pos(own.low)})` }} />
        <div className="absolute top-1/2 -translate-y-1/2 w-0.5 h-4 bg-fg/70" style={{ left: pos(own.mid) }} />
        {today > 0 && <div className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-4 h-4 rounded-full bg-amber-400 ring-4 ring-card" style={{ left: pos(today) }} />}
      </div>
      <div className="mt-2 grid grid-cols-3 gap-2">
        {col(lv.ownLow, 'Cheapest end', 'text-left')}
        {col(lv.ownMid, 'Typical', 'text-center')}
        {col(lv.ownHigh, 'Priciest end', 'text-right')}
      </div>
      <p className="mt-3 text-xs text-subtle">
        Prices use today's {own.metric === 'cf' ? 'cash flow' : 'book value'}; the % is the move from today's price. The light band is where 9 days in 10 sat; each day is priced against the annual report on file that day.
        {own.blank >= 0.05 ? ` ${Math.round(own.blank * 100)}% of days had no multiple (${own.metric === 'cf' ? 'cash flow' : 'book value'} negative or missing).` : ''}
      </p>
    </div>
  )
}

// "Against its group": the same layout as OwnRange, on the group's multiples.
function PeerRange({ peers, r, close }) {
  const word = peers.metric === 'cf' ? 'cash flow' : 'book'
  const today = peers.metric === 'cf' ? r.pfcf : r.pb
  const above = shareAbove(peers, today)
  const rank = above == null ? null : above >= 0.5 ? `lower than ${Math.round(above * 100)}% of the group` : `higher than ${Math.round((1 - above) * 100)}% of the group`
  const names = { peerHigh: 'Upper quarter', peerMid: 'Typical', peerLow: 'Lower quarter' }
  return (
    <>
      <div className="px-5 pt-3 pb-1 border-t border-hairline text-[11px] uppercase tracking-[0.12em] text-muted font-semibold">Against its group · {peers.grp}</div>
      <ul className="divide-y divide-hairline">
        <li className="px-5 py-3 flex items-center gap-3 min-h-[56px]">
          <span className="flex-1 min-w-0 text-sm text-fg">Today</span>
          <span className="text-right shrink-0">
            <span className="block text-sm font-mono-tab text-fg whitespace-nowrap">{today == null ? `no ${word} multiple` : `${times(today)} ${word}`}</span>
            {rank && <span className="block text-[11px] text-amber-300 whitespace-nowrap">{rank}</span>}
          </span>
        </li>
        {peers.levels.map((l) => (
          <li key={l.key} className="px-5 py-3 flex items-center gap-3 min-h-[56px]">
            <span className="flex-1 min-w-0">
              <span className="block text-sm text-fg">{names[l.key]}</span>
              <span className="block text-[11px] text-muted">{times(l.mult)} {word}</span>
            </span>
            {l.price > 0 && (
              <span className="text-right shrink-0">
                <span className="block text-sm font-mono-tab text-fg whitespace-nowrap">{money(l.price)}</span>
                <span className="block text-[11px] text-muted whitespace-nowrap">{gapText(close > 0 ? close / l.price - 1 : null)}</span>
              </span>
            )}
          </li>
        ))}
      </ul>
      <p className="px-5 py-3 border-t border-hairline text-xs text-subtle">
        Half of the {peers.n} stocks in this group sit between the lower and upper quarter{peers.none ? `; ${peers.none} more have no ${word} multiple` : ''}. Prices show each group multiple on this stock's own {peers.metric === 'cf' ? 'cash flow' : 'book value'}. The group is the industry fund it trades with, as of the {dayLabel(peers.asOf)} close.
      </p>
    </>
  )
}

// How often companies of this size cleared that bar, 5 and 10 years (SEC, all filers).
function BaseRates({ fcf, growth }) {
  const size = sizeGroup(GROWTH_RATES, fcf)
  if (!size || growth == null) return null
  const rows = [5, 10].map((years) => ({ years, r: baseRate(GROWTH_RATES, { metric: 'fcf', years, size, growth }) })).filter((x) => x.r)
  if (!rows.length) return null
  const inN = (x) => (x < 0.005 ? 'under 1 in 100' : x > 0.995 ? 'almost all' : `${Math.round(x * 100)} in 100`)
  const verb = growth >= 0.005 ? `grew cash flow ${g100(growth)}+ a year` : growth <= -0.005 ? `kept cash flow from shrinking more than ${g100(-growth).replace('−', '')} a year` : 'kept cash flow from shrinking'
  return (
    <div className="mt-3 rounded-xl bg-white/[0.03] border border-hairline px-3.5 py-3">
      <div className="text-sm text-fg">How often companies managed it</div>
      <div className="mt-0.5 text-[12px] text-subtle">Companies with {size} of free cash flow that {verb}:</div>
      <div className="mt-2 grid grid-cols-2 gap-3">
        {rows.map(({ years, r }) => (
          <div key={years}>
            <div className="text-lg font-semibold font-mono-tab text-amber-300">{inN(r.share)}</div>
            <div className="text-[11px] text-muted">over {years} years · {r.n.toLocaleString()} cases</div>
          </div>
        ))}
      </div>
      <div className="mt-2 text-[11px] text-muted">Past US companies in SEC filings since 2009. Companies that stopped filing before the end — bought out or failed — aren't counted. A base rate for companies like it, not this company's chance.</div>
    </div>
  )
}

// What the price expects: the cash-flow growth today's multiple needs.
const g100 = (x) => `${x >= 0 ? '' : '−'}${Math.abs(x * 100).toFixed(0)}%`
function PricedFor({ pfcf, fcf }) {
  const g = impliedGrowth(pfcf)
  if (!g) return null
  const line = (x) => (x >= 0.005 ? `grow ${g100(x)} a year` : x <= -0.005 ? `shrink ${g100(-x).replace('−', '')} a year` : 'stay about the same')
  return (
    <div className="px-5 py-4 border-t border-hairline">
      <div className="text-[11px] uppercase tracking-[0.12em] text-muted font-semibold">What the price expects</div>
      <div className="mt-1.5 text-[17px] leading-6 font-semibold text-fg">
        Cash flow has to {line(g.flat)} for {g.years} years just to hold this price
      </div>
      <div className="mt-1 text-sm text-subtle">For a 10% a year return: {line(g.withReturn)}.</div>
      <BaseRates fcf={fcf} growth={g.flat} />
      <div className="mt-2 text-[11px] text-muted">Assumes it trades at {g.endMultiple}× cash flow in {g.years} years, a typical multiple for a mature company. Arithmetic, not a forecast.</div>
    </div>
  )
}

export default function ValueLevels({ f, close, low, own = null, peers = null }) {
  const levels = valueLevels(f, { close, low: low?.price ?? null })
  const r = valueRatios(f, close)
  const checks = valueChecks(f)
  const at = levels.filter((l) => l.at).length
  const company = f?.known && f.kind === 'company'
  // Stock pay matters once it is a tenth of free cash flow.
  const payShare = company && f.fcf > 0 && f.sbc != null ? Math.abs(f.sbc) / f.fcf : null
  const note = f === undefined ? 'Loading the company\'s numbers…'
    : f === null ? 'Company numbers aren\'t available right now. The 52-week low is from the chart.'
    : !f.known ? WHY[f.why] ?? WHY['no annual report']
    : f.kind === 'financial' ? 'Banks and insurers show book value only: deposits and premiums run through their cash flow, so cash-flow levels don\'t apply.'
    : f.shares == null ? 'The latest annual report gives no share count, so per-share levels can\'t be worked out.'
    : f.fcf == null ? 'No cash-flow levels: the latest annual report doesn\'t tag its capital spending in a form the app reads, so free cash flow can\'t be worked out.'
    : !(f.fcf > 0) ? `No cash-flow levels: the company spent more cash than it made in its latest fiscal year.${r.cps > 0 ? ' Cash per share shows what is in the bank for each share instead; it shrinks as the cash is spent.' : ''}`
    : null
  return (
    <section className="bg-card border border-border rounded-2xl mb-4 overflow-hidden">
      <div className="px-5 pt-5 pb-4">
        <div className="text-[11px] uppercase tracking-[0.14em] text-muted font-semibold">Value levels{f?.known ? ` · fiscal year to ${dayLabel(f.end)}` : ''}</div>
        <div className="mt-2 text-[22px] leading-7 font-semibold tracking-tight text-fg">
          {!levels.length ? 'No levels yet'
            : levels.length === 1 ? `${at ? 'At' : 'Above'} its ${levels[0].label.toLowerCase()}`
            : at ? `At or under ${at} of ${levels.length} levels` : `Above all ${levels.length} levels`}
        </div>
        <div className="text-sm text-subtle">
          Last close {money(close)}
          {r.pfcf != null && <> · {r.pfcf.toFixed(1)}× cash flow</>}
          {r.pb != null && <> · {r.pb.toFixed(2)}× book</>}
        </div>
      </div>
      <PricedFor pfcf={r.pfcf} fcf={company ? f.fcf : null} />
      <SinceReport f={f} />
      {levels.length > 0 && (
        <ul className="border-t border-hairline divide-y divide-hairline">
          {levels.map((l) => {
            const sub = levelSub(l, r, low, f?.cash)
            return (
              <li key={l.key} className="px-5 py-3 flex items-center gap-3 min-h-[56px]">
                <span className={clsx('shrink-0 h-2.5 w-2.5 rounded-full border', l.at ? 'bg-amber-400 border-amber-400' : 'border-border-hover')} aria-hidden />
                <span className="flex-1 min-w-0">
                  <span className="block text-sm text-fg">{l.label}</span>
                  {sub && <span className="block text-[11px] text-muted">{sub}</span>}
                </span>
                <span className="text-right shrink-0">
                  <span className="block text-sm font-mono-tab text-fg whitespace-nowrap">{money(l.price)}</span>
                  <span className={clsx('block text-[11px] whitespace-nowrap', l.at ? 'text-amber-300' : 'text-muted')}>{gapText(l.gap)}</span>
                </span>
              </li>
            )
          })}
        </ul>
      )}
      {note && <p className="px-5 py-3 border-t border-hairline text-xs text-subtle">{note}</p>}
      {payShare != null && payShare >= 0.1 && r.fpsAfterPay != null && (
        <p className="px-5 py-3 border-t border-hairline text-xs text-subtle">
          Stock pay was {Math.round(payShare * 100)}% of free cash flow. After it, {money(r.fpsAfterPay)} a share
          {r.fpsAfterPay > 0 ? <>: {VALUE.multiples.map((m) => `${m}× = ${money(r.fpsAfterPay * m)}`).join(' · ')}.</> : ', so nothing is left for a cash-flow level.'}
        </p>
      )}
      {own && <OwnRange own={own} r={r} close={close} />}
      {peers && <PeerRange peers={peers} r={r} close={close} />}
      {checks.length > 0 && (
        <>
          <div className="px-5 pt-3 pb-1 border-t border-hairline text-[11px] uppercase tracking-[0.12em] text-muted font-semibold">Company checks</div>
          <ul className="divide-y divide-hairline">
            {checks.map((c) => {
              const [label, value, sub] = checkWords(c)
              return (
                <li key={c.key} className="px-5 py-3 flex items-center gap-3 min-h-[56px]">
                  <span className={clsx('shrink-0 h-7 w-7 rounded-full flex items-center justify-center',
                    c.ok === true ? 'bg-green-400/15 text-green-400' : c.ok === false ? 'bg-red-400/15 text-red-400' : 'bg-bg-elev text-muted')}>
                    {c.ok === true ? <Check size={15} aria-label="met" /> : c.ok === false ? <X size={15} aria-label="not met" /> : <Minus size={15} aria-label="no data" />}
                  </span>
                  <span className="flex-1 min-w-0 text-sm text-fg">{label}</span>
                  <span className="text-right shrink-0">
                    <span className="block text-sm font-mono-tab text-fg whitespace-nowrap">{value}</span>
                    {sub && <span className="block text-[11px] text-muted">{sub}</span>}
                  </span>
                </li>
              )
            })}
          </ul>
        </>
      )}
      <p className="px-5 py-3 border-t border-hairline text-[11px] text-muted">
        {f?.known ? `From the annual report filed ${dayLabel(f.filed)} and past prices. ` : 'From past prices. '}
        {f?.splitFactor ? 'Share count restated for a split since the report. ' : ''}
        {f?.known && f.splitsChecked === false ? 'Split history couldn\'t be checked: if the stock has split since the report, the per-share levels are off. ' : ''}
        General information, the same for every subscriber. Not a forecast: a stock can fall through every level.
      </p>
    </section>
  )
}

// A big change since the annual report the levels come from (owner, 2026-12-04:
// GPN's levels were from the year before it bought Worldpay). Facts only.
const bigNum = (x) => { const a = Math.abs(x); return a >= 1e9 ? `${(x / 1e9).toFixed(a >= 1e10 ? 0 : 1)}B` : a >= 1e6 ? `${Math.round(x / 1e6)}M` : `${Math.round(x).toLocaleString('en-US')}` }
const moreLess = (x) => `${Math.round(Math.abs(x) * 100)}% ${x >= 0 ? 'more' : 'fewer'}`
// One plain reason line, from what moved.
function whyLine(ch) {
  if (ch.disposal) return 'Its cash flow and book value in that report include the part that is gone.'
  const why = []
  if (ch.shares > 0) why.push('a merger or a big stock sale')
  if (ch.shares < 0) why.push('large buybacks')
  if (ch.debt > 0) why.push('new borrowing')
  if (ch.debt < 0) why.push('paying down debt')
  return why.length ? `That usually means ${why.join(' or ')}.` : ''
}
export function SinceReport({ f, className = 'mx-5 mb-4' }) {
  const ch = changeSinceReport(f)
  if (!ch) return null
  const parts = []
  if (ch.shares != null) parts.push(`${moreLess(ch.shares)} shares (${bigNum(ch.sharesNow)} as of ${dayLabel(ch.sharesNowFiled)})`)
  if (ch.disposal) parts.push(`${ch.disposal.how === 'spinoff' ? 'spun off part of its business' : 'split off part of its business to sell or spin off'} (reported ${dayLabel(ch.disposal.filed)})`)
  if (ch.debt != null) parts.push(`${Math.round(Math.abs(ch.debt) * 100)}% ${ch.debt >= 0 ? 'more' : 'less'} debt ($${bigNum(ch.debtNow)} on ${dayLabel(ch.debtEnd)})`)
  return (
    <div className={clsx('rounded-xl border border-amber-400/30 bg-amber-400/10 px-3.5 py-2.5 text-[13px] leading-5', className)}>
      <div className="font-semibold text-amber-300">The company has changed since this report</div>
      <div className="text-subtle">
        Since its {f.end?.slice(0, 4)} annual report it has {parts.join(' and ')}. {whyLine(ch)} The levels here still use the old report, so treat them as rough until the next annual report comes out.
      </div>
    </div>
  )
}
