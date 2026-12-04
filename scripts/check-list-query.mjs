// npm run listquery:check — src/utils/listQuery.js
import { queryRows, activeCount, groupsIn, sparkMove, LIST_SPECS, EMPTY_QUERY, vsUsual } from '../src/utils/listQuery.js'

let pass = 0, fail = 0
const ok = (cond, msg) => { if (cond) pass++; else { fail++; console.error('FAIL', msg) } }
const t = (rows) => rows.map((r) => r.ticker).join()
const rows = [
  { ticker: 'AAA', grp: 'Oil', close: 50, pfcf: 6, pb: 0.9, own_above: 0.2, deepest: -0.3, under: ['cf10', 'cf15'], checks: [{ key: 'cash', ok: true }, { key: 'debt', ok: true }], spark: [10, 12], since: null },
  { ticker: 'BBB', grp: 'Chips • AI', close: 120, pfcf: 12, pb: 3, own_above: 0.5, deepest: -0.1, under: ['cf15'], checks: [{ key: 'cash', ok: true }, { key: 'debt', ok: false }], spark: [10, 8], since: { shares: 0.1 } },
  { ticker: 'CCC', grp: 'Oil', close: 8, pfcf: null, pb: 0.7, own_above: null, deepest: -0.05, under: ['book', 'cash'], checks: [{ key: 'cash', ok: false }, { key: 'debt', ok: true }], spark: [10, 9], since: null },
]
ok(t(queryRows(rows, {}, 'under')) === 'AAA,BBB,CCC', 'default sort keeps the list order')
ok(t(queryRows(rows, { sort: 'pfcf' }, 'under')) === 'AAA,BBB,CCC', 'lowest price ÷ cash flow, no multiple last')
ok(t(queryRows(rows, { sort: 'pb' }, 'under')) === 'CCC,AAA,BBB', 'lowest price ÷ book')
ok(t(queryRows(rows, { sort: 'drop' }, 'under')) === 'BBB,CCC,AAA', 'biggest 3-month drop first')
ok(t(queryRows(rows, { sort: 'gain' }, 'under')) === 'AAA,CCC,BBB', 'biggest 3-month gain first')
ok(t(queryRows(rows, { sort: 'history' }, 'under')) === 'AAA,BBB,CCC', 'cheapest vs its own history, none last')
ok(t(queryRows(rows, { q: 'oi' }, 'under')) === 'AAA,CCC' && t(queryRows(rows, { q: 'bb' }, 'under')) === 'BBB', 'search matches ticker or group')
ok(t(queryRows(rows, { groups: ['Oil'] }, 'under')) === 'AAA,CCC', 'group filter')
ok(t(queryRows(rows, { levels: ['book'] }, 'under')) === 'CCC' && t(queryRows(rows, { levels: ['cf15', 'cash'] }, 'under')) === 'AAA,BBB,CCC', 'under any chosen level')
ok(t(queryRows(rows, { checks: ['cash', 'debt'] }, 'under')) === 'AAA', 'must pass every chosen check')
ok(t(queryRows(rows, { pfcfMax: 10 }, 'under')) === 'AAA' && t(queryRows(rows, { pbMax: 1 }, 'under')) === 'AAA,CCC', 'multiple caps (no multiple = out)')
ok(t(queryRows(rows, { trend: 'up' }, 'under')) === 'AAA' && t(queryRows(rows, { trend: 'down' }, 'under')) === 'BBB,CCC', '3-month trend')
ok(t(queryRows(rows, { priceMin: 10, priceMax: 100 }, 'under')) === 'AAA', 'price range')
ok(t(queryRows(rows, { hideChanged: true }, 'under')) === 'AAA,CCC', 'hide changed since report')
ok(activeCount({ groups: ['Oil'], trend: 'up', q: 'x', sort: 'pb', priceMin: 5 }) === 3 && activeCount(EMPTY_QUERY) === 0, 'active filter count ignores search and sort')
ok(groupsIn(rows).map((g) => `${g.name}:${g.count}`).join() === 'Oil:2,Chips • AI:1', 'groups by count')
ok(sparkMove([10, 15]) === 0.5 && sparkMove([]) === null, 'spark move')
const lead = [{ ticker: 'X', leader_traits: { mom12: 0.5, since: { gain: 0.1, on: '2026-11-01' }, vs200: 0.3, theme: { name: 'Oil' } } }, { ticker: 'Y', leader_traits: { mom12: 0.9, since: { gain: 0.05, on: '2026-11-20' }, vs200: 0.1 } }]
ok(t(queryRows(lead, { sort: 'year' }, 'strong')) === 'Y,X' && t(queryRows(lead, { sort: 'newest' }, 'strong')) === 'Y,X' && t(queryRows(lead, { groups: ['Oil'] }, 'strong')) === 'X', 'strong sorts and theme groups')
const br = [{ ticker: 'P', catalyst: { level: 10, last: 5 }, shorts: { siPct: 0.1 }, runway: { cash: 5e7 } }, { ticker: 'Q', catalyst: { level: 10, last: 8 }, shorts: { siPct: 0.3 }, runway: { cash: 1e7 } }]
ok(t(queryRows(br, { sort: 'since' }, 'breaking')) === 'P,Q' && t(queryRows(br, { sort: 'shorts' }, 'breaking')) === 'Q,P' && t(queryRows(br, { sort: 'cash' }, 'breaking')) === 'Q,P', 'breaking sorts')
ok(Object.values(LIST_SPECS).every((s) => s.sorts[0].get === null), 'the default sort keeps each list’s own order')
const mu = [{ ticker: 'INTU', pfcf: 8.9, own_mid: 35 }, { ticker: 'NOW', pfcf: 45, own_mid: 60 }, { ticker: 'KO', pfcf: 25, own_mid: 22 }, { ticker: 'NEW', pfcf: 30 }]
ok(t(queryRows(mu, { pfcfMin: 20 }, 'all')) === 'NOW,KO,NEW', 'at least 20× today')
ok(t(queryRows(mu, { usualMin: 30 }, 'all')) === 'INTU,NOW', 'usually 30×+ (no history = out)')
ok(t(queryRows(mu, { usualMin: 20, underUsual: true }, 'all')) === 'INTU,NOW', 'usually 20×+ and under its usual now')
ok(t(queryRows(mu, { sort: 'usual' }, 'all')) === 'INTU,NOW,KO,NEW' && vsUsual(mu[0]).toFixed(2) === '0.25', 'furthest below its usual first')
ok(activeCount({ pfcfMin: 20, usualMin: 30, underUsual: true }) === 3, 'new filters count')
console.log(`${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
