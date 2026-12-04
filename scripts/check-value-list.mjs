// npm run valuelist:check — src/utils/valueList.js
import { valueList, underLabel, LIST_LEVELS } from '../src/utils/valueList.js'

let pass = 0, fail = 0
const ok = (cond, msg) => { if (cond) pass++; else { fail++; console.error('FAIL', msg) } }
const lv = (key, gap) => ({ key, gap })
const rows = [
  { ticker: 'AAA', as_of: '2026-12-04', at_levels: ['cf15'], levels: [lv('cf15', -0.05)], checks_met: 4, checks_n: 4 },
  { ticker: 'BBB', as_of: '2026-12-04', at_levels: ['cf10', 'cf15', 'book'], levels: [lv('cf10', -0.2), lv('cf15', -0.47), lv('book', 0.1)], checks_met: 2, checks_n: 4 },
  { ticker: 'CCC', as_of: '2026-12-04', at_levels: ['low'], levels: [lv('low', 0.02)], checks_met: 4, checks_n: 4 },
  { ticker: 'DDD', as_of: '2026-12-04', at_levels: ['cash'], levels: [lv('cash', -0.3)], checks_met: 0, checks_n: 4 },
  { ticker: 'EEE', as_of: '2026-12-04', at_levels: ['cf15', 'book'], levels: [lv('cf15', -0.1), lv('book', 0.05)], checks_met: 4, checks_n: 4 },
  { ticker: 'OLD', as_of: '2026-11-01', at_levels: ['cf10'], levels: [lv('cf10', -0.5)], checks_met: 4, checks_n: 4 },
  { ticker: 'NIL', as_of: '2026-12-04', at_levels: [], levels: [], checks_met: 4, checks_n: 4 },
]

ok(LIST_LEVELS.join() === 'cf10,cf15,book,cash', 'list levels')
let l = valueList(rows, { today: '2026-12-04' })
ok(!l.some((r) => r.ticker === 'CCC'), 'the 52-week low alone does not list a stock')
ok(!l.some((r) => r.ticker === 'NIL'), 'no level → not listed')
ok(!l.some((r) => r.ticker === 'OLD'), 'stale rows dropped')
ok(l.map((r) => r.ticker).join() === 'EEE,AAA,BBB,DDD', `order: checks, then levels, then depth (${l.map((r) => r.ticker).join()})`)
ok(l.find((r) => r.ticker === 'BBB').count === 2, 'cf10 implies cf15: counted once')
ok(l.find((r) => r.ticker === 'BBB').under.join() === 'cf10,cf15,book', 'levels in order')
ok(l.find((r) => r.ticker === 'BBB').deepest === -0.47, 'deepest gap')
ok(l.find((r) => r.ticker === 'EEE').allChecks === true && l.find((r) => r.ticker === 'BBB').allChecks === false, 'all checks flag')

l = valueList(rows, { today: '2026-12-04', filter: 'checks' })
ok(l.map((r) => r.ticker).join() === 'EEE,AAA', 'checks filter')
l = valueList(rows, { today: '2026-12-04', filter: 'cash' })
ok(l.map((r) => r.ticker).join() === 'DDD', 'cash filter')
ok(valueList(rows).some((r) => r.ticker === 'OLD'), 'no today → no age filter')
ok(valueList(null).length === 0, 'null rows')

// Same checks share: more levels first, then deeper.
l = valueList([
  { ticker: 'X', at_levels: ['cf15'], levels: [lv('cf15', -0.3)], checks_met: 3, checks_n: 4 },
  { ticker: 'Y', at_levels: ['cf15'], levels: [lv('cf15', -0.1)], checks_met: 3, checks_n: 4 },
  { ticker: 'Z', at_levels: ['cf15', 'book'], levels: [lv('cf15', -0.01), lv('book', 0.1)], checks_met: 3, checks_n: 4 },
])
ok(l.map((r) => r.ticker).join() === 'Z,X,Y', 'ties: levels then depth')
// No checks on file sorts after any checked row.
l = valueList([
  { ticker: 'N', at_levels: ['cf10'], levels: [lv('cf10', -0.6)], checks_met: null, checks_n: 0 },
  { ticker: 'M', at_levels: ['cf15'], levels: [lv('cf15', -0.01)], checks_met: 0, checks_n: 4 },
])
ok(l.map((r) => r.ticker).join() === 'M,N', 'no checks last')

ok(underLabel('cf10') === 'Under 10× cash flow' && underLabel('book') === 'Near book value' && underLabel('cash') === 'Under cash per share', 'labels')

console.log(`${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
