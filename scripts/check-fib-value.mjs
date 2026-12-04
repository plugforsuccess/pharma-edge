// npm run fibvalue:check — fibValueMatches in src/utils/fibValue.js.
import { fibValueMatches, fibName, FIB_VALUE } from '../src/utils/fibValue.js'
import { fibLevels } from '../src/utils/chartTools.js'

let pass = 0, fail = 0
const ok = (cond, msg) => { if (cond) pass++; else { fail++; console.error('FAIL', msg) } }
const near = (a, b, e = 1e-9) => Math.abs(a - b) <= e

// A swing from 100 (A) up to 200 (B): 61.8% retracement = 138.2, 50% = 150.
const fib = fibLevels([{ t: 1, p: 100 }, { t: 2, p: 200 }])
ok(fib.some((l) => l.kind === 'retracement' && near(l.price, 138.2)), 'fib 61.8% at 138.2')

ok(FIB_VALUE.tol === 0.03, 'default tolerance 3%')
ok(fibValueMatches([], [{ key: 'cf15', label: '15×', price: 140 }]).length === 0, 'no fib → none')
ok(fibValueMatches(fib, []).length === 0, 'no value → none')
ok(fibValueMatches(null, null).length === 0, 'nulls → none')

// 15× cash flow at 140: 1.3% from 138.2 → matches 61.8%.
let m = fibValueMatches(fib, [{ key: 'cf15', label: '15× cash flow', price: 140 }])
ok(m.length === 1, 'one match')
ok(m[0].fib.ratio === 0.618 && m[0].value.key === 'cf15', 'matches 61.8% with 15×')
ok(near(m[0].price, (138.2 + 140) / 2), 'drawn at the midpoint')
ok(near(m[0].gap, 1.8 / 140), 'gap as a share of the value level')
ok(m[0].key === 'match-cf15', 'key per value line')

// Outside 3%: 15× at 130 is 5.9% from 138.2 and 6.0% from 123.6 (78.6%) → none.
ok(fibValueMatches(fib, [{ key: 'cf15', label: '15×', price: 130 }]).length === 0, 'outside 3% → none')
// Just inside the edge counts: 150 is 2.7% above 146; 138.2 is 5.3% below.
m = fibValueMatches(fib, [{ key: 'x', label: 'x', price: 146 }])
ok(m.length === 1 && m[0].fib.ratio === 0.5, 'inside the edge counts')

// Two fib levels in range → the closest wins (150 vs 138.2 for a value at 146).
m = fibValueMatches(fib, [{ key: 'book', label: 'Book', price: 149 }])
ok(m.length === 1 && m[0].fib.ratio === 0.5, 'closest fib level wins')

// Several value lines; sorted high to low; each value line marks once.
m = fibValueMatches(fib, [
  { key: 'cf15', label: '15×', price: 140 },
  { key: 'book', label: 'Book', price: 101 },
  { key: 'low', label: '52-week low', price: 300 },
])
ok(m.length === 2, 'two of three match')
ok(m[0].value.key === 'cf15' && m[1].value.key === 'book', 'sorted by price, high first')
ok(m[1].fib.ratio === 1, 'book at 101 matches the 100% level (A)')

// Extensions count too: 161.8% = 261.8.
m = fibValueMatches(fib, [{ key: 'ownHigh', label: 'Own high', price: 265 }])
ok(m.length === 1 && m[0].fib.kind === 'extension' && m[0].fib.ratio === 1.618, 'extension match')
ok(fibName(m[0].fib) === 'Ext 161.8%', 'extension name')
ok(fibName(fib.find((l) => l.ratio === 0.618)) === 'Fib 61.8%', 'retracement name')

// Bad prices are skipped.
ok(fibValueMatches(fib, [{ key: 'x', label: 'x', price: 0 }, { key: 'y', label: 'y', price: null }]).length === 0, 'non-positive value prices skipped')

// A tighter tolerance drops the 1.3% pair.
ok(fibValueMatches(fib, [{ key: 'cf15', label: '15×', price: 140 }], 0.01).length === 0, 'tolerance is honoured')

console.log(`${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
