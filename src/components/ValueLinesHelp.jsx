// "What these lines mean" (owner, 2026-12-04: the chart's value lines weren't
// clear — "add an icon that opens a pop-up modal"). One plain sentence per line
// on this chart, with this stock's numbers, then where the price sits against
// it. Facts only: what each price is, never what to do at it.
import { useState } from 'react'
import { Info, X } from 'lucide-react'
import Modal from './Modal'

const money = (x) => (x == null ? '—' : `$${x >= 100 ? x.toFixed(0) : x.toFixed(2)}`)
const times = (m) => `${m >= 10 ? m.toFixed(0) : m.toFixed(1)}×`
const vs = (close, price) => {
  if (!(close > 0) || !(price > 0)) return null
  const g = close / price - 1
  if (Math.abs(g) < 0.005) return 'The price is right at it.'
  return `The price is ${Math.round(Math.abs(g) * 100)}% ${g > 0 ? 'above' : 'below'} it.`
}

// line: { key, label, price, mult? }; ctx: { fps, bvps, cps, years, grp, word }
function explain(line, ctx) {
  const k = line.key
  const word = ctx.word ?? 'cash flow'
  if (k === 'cf15' || k === 'cf10') {
    const m = k === 'cf15' ? 15 : 10
    return {
      title: `${m}× cash flow`,
      body: `Free cash flow is the cash the business keeps each year after paying to run and maintain itself${ctx.fps ? ` — ${money(ctx.fps)} a share last fiscal year` : ''}. ${m}× means the price an investor would pay for ${m} years of that cash.`,
    }
  }
  if (k === 'book') return { title: 'Book value', body: 'What the company owns minus what it owes, per share, from its latest annual report. Trading under it means the market values the business at less than its accounting net worth.' }
  if (k === 'low') return { title: '52-week low', body: 'The lowest price in the past year.' }
  if (k === 'cash') return { title: 'Cash per share', body: 'Cash and short-term investments on the latest balance sheet, per share. Shown when the company spends more cash than it makes, so it has no cash-flow level; this figure shrinks as the cash is spent.' }
  if (k === 'ownLow' || k === 'ownMid' || k === 'ownHigh') {
    const yrs = ctx.years ? `${ctx.years} year${ctx.years === 1 ? '' : 's'}` : 'its history'
    const what = word === 'book' ? 'its book value' : 'its cash flow'
    const m = line.mult ? times(line.mult) : ''
    if (k === 'ownLow') return { title: `Cheapest in ${yrs}`, body: `Over the past ${yrs}, the stock rarely traded below ${m} ${what} — only 1 day in 20. At today's ${word === 'book' ? 'book value' : 'cash flow'}, ${m} works out to this price.` }
    if (k === 'ownHigh') return { title: `Priciest in ${yrs}`, body: `Over the past ${yrs}, the stock rarely traded above ${m} ${what} — only 1 day in 20. At today's ${word === 'book' ? 'book value' : 'cash flow'}, ${m} works out to this price.` }
    return { title: `Typical for ${yrs}`, body: `Over the past ${yrs}, the stock's middle price was ${m} ${what}. At today's ${word === 'book' ? 'book value' : 'cash flow'}, ${m} works out to this price.` }
  }
  if (k === 'peerMid') return { title: 'Peers’ typical', body: `Stocks that trade with it${ctx.grp ? ` (${ctx.grp})` : ''} are typically priced at ${line.mult ? times(line.mult) : 'this multiple of'} ${word === 'book' ? 'book value' : 'cash flow'}. This is what that multiple makes on this company's own ${word === 'book' ? 'book value' : 'cash flow'}.` }
  if (k.startsWith('match')) return { title: line.label, body: 'A Fibonacci level and a value line within 3% of each other, drawn as one bright line at the midpoint.' }
  return { title: line.label, body: '' }
}

export function ValueLinesModal({ open, onClose, lines = [], close, ctx = {}, z }) {
  const rows = [...(lines ?? [])].filter((l) => l.price > 0).sort((a, b) => b.price - a.price)
  return (
    <Modal open={open} onClose={onClose} ariaLabel="What these lines mean" z={z} size="md">
      <div className="flex items-start gap-2">
        <h2 className="flex-1 text-base font-semibold text-fg">What these lines mean</h2>
        <button type="button" onClick={onClose} aria-label="Close" className="-mt-2 -mr-2 min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-subtle hover:text-fg"><X size={18} /></button>
      </div>
      <p className="text-sm text-subtle -mt-2">Gold lines are prices set by the company’s own numbers{close > 0 ? `. Last close ${money(close)}` : ''}.</p>
      <ul className="space-y-3">
        {rows.map((l) => {
          const e = explain(l, ctx)
          const where = vs(close, l.price)
          return (
            <li key={l.key} className="rounded-xl bg-card border border-border px-3.5 py-3">
              <div className="flex items-baseline gap-2">
                <span className="flex-1 min-w-0 text-sm font-semibold text-amber-300">{e.title}</span>
                <span className="text-sm font-mono-tab text-fg">{money(l.price)}</span>
              </div>
              {e.body && <p className="mt-1 text-[13px] leading-5 text-subtle">{e.body}</p>}
              {where && <p className="mt-1 text-[13px] leading-5 text-fg">{where}</p>}
            </li>
          )
        })}
      </ul>
      <p className="text-[11px] text-muted">These are prices from the company’s reports, not predictions. A stock can trade below all of them for a long time.</p>
    </Modal>
  )
}

// The (i) button that opens it.
export default function ValueLinesHelp({ lines, close, ctx, z, label = 'What these lines mean', className = '' }) {
  const [open, setOpen] = useState(false)
  if (!lines?.length) return null
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} aria-label={label}
        className={`min-h-[44px] inline-flex items-center gap-1.5 text-[13px] text-amber-300 hover:text-amber-200 ${className}`}>
        <Info size={16} aria-hidden /> {label}
      </button>
      <ValueLinesModal open={open} onClose={() => setOpen(false)} lines={lines} close={close} ctx={ctx} z={z} />
    </>
  )
}
