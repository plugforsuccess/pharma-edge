// npm run valuelist:check — src/utils/valueList.js
import { valueList, underLabel, LIST_LEVELS, aboveFacts, aboveList, ABOVE, checkMarks } from '../src/utils/valueList.js'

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
let l = valueList(rows, { today: '2026-12-04', filter: 'all' })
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
ok(valueList(rows, { filter: 'all' }).some((r) => r.ticker === 'OLD'), 'no today → no age filter')
ok(valueList(null).length === 0, 'null rows')

// Same checks share: more levels first, then deeper.
l = valueList([
  { ticker: 'X', at_levels: ['cf15'], levels: [lv('cf15', -0.3)], checks_met: 3, checks_n: 4 },
  { ticker: 'Y', at_levels: ['cf15'], levels: [lv('cf15', -0.1)], checks_met: 3, checks_n: 4 },
  { ticker: 'Z', at_levels: ['cf15', 'book'], levels: [lv('cf15', -0.01), lv('book', 0.1)], checks_met: 3, checks_n: 4 },
], { filter: 'all' })
ok(l.map((r) => r.ticker).join() === 'Z,X,Y', 'ties: levels then depth')
// No checks on file sorts after any checked row.
l = valueList([
  { ticker: 'N', at_levels: ['cf10'], levels: [lv('cf10', -0.6)], checks_met: null, checks_n: 0 },
  { ticker: 'M', at_levels: ['cf15'], levels: [lv('cf15', -0.01)], checks_met: 0, checks_n: 4 },
], { filter: 'all' })
ok(l.map((r) => r.ticker).join() === 'M,N', 'no checks last')

ok(underLabel('cf10') === 'Under 10× cash flow' && underLabel('book') === 'Near book value' && underLabel('cash') === 'Under cash per share', 'labels')

// Default filter = every check met; banks sit on their own chip.
const withBank = [...rows, { ticker: 'BNK', kind: 'financial', as_of: '2026-12-04', at_levels: ['book'], levels: [lv('book', 0.05)], checks_met: 2, checks_n: 2 }]
ok(valueList(withBank, { today: '2026-12-04' }).map((r) => r.ticker).join() === 'EEE,AAA', 'default = passes every check, no banks')
ok(!valueList(withBank, { today: '2026-12-04', filter: 'all' }).some((r) => r.ticker === 'BNK'), 'banks not in All')
ok(valueList(withBank, { today: '2026-12-04', filter: 'banks' }).map((r) => r.ticker).join() === 'BNK', 'banks chip')

// Far above.
ok(ABOVE.ownShare === 0.95 && ABOVE.groupShare === 0.9 && ABOVE.pfcf === 40 && ABOVE.min === 2, 'above thresholds')
const up = (t, o) => ({ ticker: t, kind: 'company', as_of: '2026-12-04', ...o })
ok(aboveFacts(up('A', { pfcf: 50, own_above: 0.97, grp_above: 0.95 })).join() === 'own,group,rich', 'all three facts')
ok(aboveFacts(up('B', { pfcf: 30, own_above: 0.94, grp_above: 0.89 })).length === 0, 'none just under')
ok(aboveFacts({ ticker: 'C', kind: 'financial', pfcf: null, pb: 3 }).length === 0, 'banks never')
ok(aboveFacts(up('D', { pfcf: null, own_above: 0.99 })).length === 0, 'no positive multiple never')
const al = aboveList([up('A', { pfcf: 50, own_above: 0.97, grp_above: 0.95 }), up('E', { pfcf: 45, own_above: 0.99, grp_above: 0.5 }), up('F', { pfcf: 60, own_above: 0.2, grp_above: 0.3 }), up('G', { pfcf: 20, own_above: 0.96, grp_above: 0.92 })], { today: '2026-12-04' })
ok(al.map((r) => r.ticker).join() === 'A,E,G', `above: 2+ facts, most facts first, then own share (${al.map((r) => r.ticker).join()})`)

const marks = checkMarks([{ key: 'cash', ok: false }, { key: 'debt', ok: true }, { key: 'growth', ok: null }, { key: 'nope', ok: true }])
ok('check marks keep order, name each check, keep "no data"', marks.map((m) => `${m.label}:${m.ok}`).join() === 'Cash flow:false,Debt:true,Growing:null')
ok('no checks stored → no marks', checkMarks(null).length === 0)
console.log(`${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
