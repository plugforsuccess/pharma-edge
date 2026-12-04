// npm run screens:check — src/utils/screens.js
import { screenMembers, alsoOn, overlapCount, SCREENS, LISTS } from '../src/utils/screens.js'

let pass = 0, fail = 0
const ok = (cond, msg) => { if (cond) pass++; else { fail++; console.error('FAIL', msg) } }
const lv = (key, gap) => ({ key, gap })
const D = '2026-12-04'
const ranks = [{ ticker: 'NVDA', rank: 1 }, { ticker: 'AAA', rank: 2 }, { ticker: 'OFF', rank: null }]
const peers = [
  { ticker: 'AAA', as_of: D, at_levels: ['cf15'], levels: [lv('cf15', -0.05)], checks_met: 4, checks_n: 4, pfcf: 14 },
  { ticker: 'BNK', as_of: D, kind: 'financial', at_levels: ['book'], levels: [lv('book', 0.1)], checks_met: 2, checks_n: 2 },
  { ticker: 'NVDA', as_of: D, kind: 'company', at_levels: [], levels: [], pfcf: 60, own_above: 0.97, grp_above: 0.95 },
  { ticker: 'LOW', as_of: D, at_levels: ['low'], levels: [lv('low', 0.01)], checks_met: 4, checks_n: 4 },
  { ticker: 'BRK1', as_of: D, at_levels: ['cash'], levels: [lv('cash', -0.3)], checks_met: 0, checks_n: 4 },
]
const both = { catalyst: { event: '2026-08-01', sessionsBelow: 60, level: 5, last: 3 }, shorts: { siChange: 0.3, priceChange: -0.2, spanDays: 40 } }
const risks = [
  { ticker: 'BRK1', as_of: D, ...both },
  { ticker: 'ONE', as_of: D, catalyst: { event: '2026-08-01', sessionsBelow: 60, level: 5, last: 3 } },
  { ticker: 'NEW', as_of: D, catalyst: { event: '2026-12-01', sessionsBelow: 0, level: 5, last: 4.5 } },
  { ticker: 'OLDJ', as_of: D, catalyst: { event: '2026-11-20', sessionsBelow: 9, level: 5, last: 4.5 } },
]
const m = screenMembers({ ranks, peers, risks })

ok(SCREENS.map((s) => s.key).join() === 'strong,value,breaking', 'three screens in order')
ok(LISTS.discount.screen === 'value' && LISTS.premium.screen === 'value', 'discount and premium are the value screen')
ok(m.strong.has('NVDA') && m.strong.has('AAA') && !m.strong.has('OFF'), 'strong = ranked leaders only')
ok(m.discount.has('AAA') && m.discount.has('BNK') && m.discount.has('BRK1'), 'discount includes banks and cash burners')
ok(!m.discount.has('LOW'), 'the 52-week low alone is not a discount')
ok(m.premium.has('NVDA') && !m.premium.has('AAA'), 'premium = two of the three facts')
ok(m.breaking.has('BRK1') && m.breaking.has('NEW'), 'breaking = both facts lit or a fresh jump')
ok(!m.breaking.has('ONE') && !m.breaking.has('OLDJ'), 'one fact, or a jump over a week old, is not breaking')

ok(alsoOn(m, 'AAA', 'strong').map((x) => x.label).join() === 'Discount', 'a leader at a discount, seen from Strong')
ok(alsoOn(m, 'AAA', 'value').map((x) => x.label).join() === 'Strong', 'the same stock seen from Value')
ok(alsoOn(m, 'NVDA', 'strong').map((x) => x.label).join() === 'Premium', 'a leader at a premium')
ok(alsoOn(m, 'BRK1', 'breaking').map((x) => x.label).join() === 'Discount', 'breaking under cash per share')
ok(alsoOn(m, 'BRK1', 'value').map((x) => x.label).join() === 'Breaking', 'value side never lists its own screen')
ok(alsoOn(m, 'ZZZ', 'strong').length === 0 && alsoOn(null, 'AAA', 'strong').length === 0, 'nothing → no chips')
ok(overlapCount(m) === 3, `three stocks on two lists (got ${overlapCount(m)})`)
ok(overlapCount(screenMembers()) === 0, 'empty inputs')

console.log(`screens: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
