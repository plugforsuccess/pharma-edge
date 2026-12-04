// "Also on" chips: the other screens a stock sits on today (owner,
// 2026-12-04: the screens hub). A Leader that is also at a Discount, or a
// Breaking stock under its cash per share, shows it on its row. Facts only.
import clsx from 'clsx'
import { useScreens } from '../hooks/useScreens'
import { alsoOn } from '../utils/screens'

const TONE = {
  strong: 'bg-green-400/10 text-green-300 border-green-400/25',
  discount: 'bg-amber-400/10 text-amber-300 border-amber-400/25',
  premium: 'bg-red-400/10 text-rose-300 border-red-400/25',
  breaking: 'bg-red-500/15 text-red-300 border-red-400/30',
}

export default function AlsoOn({ ticker, screen, className }) {
  const members = useScreens()
  const lists = alsoOn(members, ticker, screen)
  if (!lists.length) return null
  return (
    <span className={clsx('inline-flex flex-wrap gap-1', className)}>
      {lists.map((l) => (
        <span key={l.key} className={clsx('shrink-0 whitespace-nowrap px-1.5 py-px rounded-full border text-[11px] font-semibold', TONE[l.key])}>
          Also {l.label}
        </span>
      ))}
    </span>
  )
}
