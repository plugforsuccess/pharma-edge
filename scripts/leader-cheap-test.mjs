// Research only, no DB writes. Strong stocks bought in their cheap months vs
// on any month (owner, 2026-12-04: "Yes" to "Strong stocks, bought only in
// their cheap months, against buying them on any day"). Rules fixed in
// docs/signal-engine/variants.md before the run.
//
// Every month end over 10 years of prices where the stock meets the Leaders
// rule (LEADER in src/utils/leaders.js, the live rule). Its multiple today ÷ its
// usual (median of its own prior daily price ÷ free cash flow over 12 / 36 / 60
// months, reports on file then). Groups: under its usual by 20%+, under by
// 0–20%, over by 0–25%, over by 25%+, and no multiple (free cash flow not
// positive). Outcome: stock return 3 / 6 / 12 months later, minus SPY over the
// same days. Also the same stock against itself. Survivors only.
import { CHART_TICKERS } from '../src/lib/chartTickers.js'
import { isFund } from '../src/utils/quality.js'
import { THEMES } from '../src/utils/themes.js'
import { leaderSeries, isLeader } from '../src/utils/leaders.js'
import { dailyBars, mapLimit, sources } from './lib/marketData.mjs'

const url = process.env.SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY
if (!url || !key) { console.error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required'); process.exit(1) }
let tickers = CHART_TICKERS.filter((t) => !isFund(t.symbol, t.label ?? '') && !THEMES.some(([etf]) => etf === t.symbol)).map((t) => t.symbol)
if (process.env.TICKERS) tickers = process.env.TICKERS.split(',').map((s) => s.trim().toUpperCase()).filter(Boolean)
const H = [[63, '3M'], [126, '6M'], [252, '12M']]
const WINDOWS = [12, 36, 60]
const GROUPS = [['under 20%+', (v) => v != null && v <= 0.8], ['under 0–20%', (v) => v != null && v > 0.8 && v <= 1], ['over 0–25%', (v) => v != null && v > 1 && v <= 1.25], ['over 25%+', (v) => v != null && v > 1.25]]

const spyBars = await dailyBars('SPY', { range: '10y' })
const spyIdx = new Map(spyBars.map((b, i) => [String(b.t), i]))
const spyFwd = (t, h) => { const i = spyIdx.get(t); return i != null && spyBars[i + h] ? spyBars[i + h].c / spyBars[i].c - 1 : null }
async function fundamentals(tk) {
  const resp = await fetch(`${url}/functions/v1/value-levels`, {
    method: 'POST', headers: { Authorization: `Bearer ${key}`, apikey: key, 'Content-Type': 'application/json' },
    body: JSON.stringify({ ticker: tk }), signal: AbortSignal.timeout(45000),
  })
  const body = await resp.json().catch(() => null)
  if (!resp.ok || !body?.success) throw new Error(`value-levels ${resp.status}`)
  return { ...body.fundamentals, splitsChecked: body.splits_checked === true }
}

const median = (xs) => { const s = xs.filter((x) => x != null).sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : null }
const pct = (x) => (x == null ? '—' : `${x >= 0 ? '+' : '−'}${Math.abs(x * 100).toFixed(1)}%`)
const share = (x) => (x == null ? '—' : `${Math.round(x * 100)}%`)
const all = []
let failed = 0, used = 0
await mapLimit(tickers, 2, async (tk) => {
  try {
    const [bars, f] = await Promise.all([dailyBars(tk, { range: '10y' }), fundamentals(tk).catch(() => ({ known: false }))])
    if (bars.length < 300) return
    const ls = leaderSeries(bars, spyBars)
    const steps = f.known && f.kind === 'company' && f.splitsChecked !== false && f.history?.length
      ? f.history.filter((h) => h.from && h.shares > 0 && h.fcf != null).map((h) => ({ from: h.from, per: h.fcf / h.shares })).sort((a, b) => a.from.localeCompare(b.from)) : []
    const n = bars.length, mult = new Array(n).fill(null)
    let k = -1
    for (let i = 0; i < n; i++) {
      const t = String(bars[i].t)
      while (k + 1 < steps.length && steps[k + 1].from <= t) k++
      if (k >= 0 && steps[k].per > 0 && bars[i].c > 0) mult[i] = bars[i].c / steps[k].per
    }
    used++
    for (let i = 260; i < n; i++) {
      const t = String(bars[i].t), next = bars[i + 1] ? String(bars[i + 1].t) : null
      if (next && next.slice(0, 7) === t.slice(0, 7)) continue
      const tr = ls.at(i)
      if (!tr || !isLeader(tr)) continue
      const vs = {}
      for (const w of WINDOWS) {
        const span = w * 21
        if (i < span || mult[i] == null) continue
        const prior = mult.slice(i - span, i).filter((m) => m != null)
        if (prior.length < span * 0.8) continue
        const u = median(prior)
        if (u > 0) vs[w] = mult[i] / u
      }
      const fwd = {}, ex = {}
      for (const [h] of H) { fwd[h] = bars[i + h] ? bars[i + h].c / bars[i].c - 1 : null; const s = spyFwd(t, h); ex[h] = fwd[h] != null && s != null ? fwd[h] - s : null }
      all.push({ tk, month: t.slice(0, 7), vs, noMult: steps.length > 0 && mult[i] == null, fwd, ex })
    }
  } catch { failed++ }
}, 250)
console.log(`stocks ${used} of ${tickers.length} · failed ${failed} · leader month-ends ${all.length} (${new Set(all.map((r) => r.tk)).size} stocks) · Yahoo ${sources.yahoo} / edge ${sources.edge}`)

function line(rs, h) {
  const r = rs.filter((x) => x.fwd[h] != null), e = r.map((x) => x.ex[h]).filter((x) => x != null)
  if (r.length < 30) return `n ${r.length} (too few)`
  return `n ${String(r.length).padStart(4)} · median ${pct(median(r.map((x) => x.fwd[h])))} · higher ${share(r.filter((x) => x.fwd[h] > 0).length / r.length)} · down 20%+ ${share(r.filter((x) => x.fwd[h] <= -0.2).length / r.length)} · vs SPY ${pct(median(e))} (avg ${pct(e.reduce((a, b) => a + b, 0) / e.length)}, beat ${share(e.filter((x) => x > 0).length / e.length)})`
}
console.log('\nEVERY LEADER MONTH-END (buying on any leader month):')
for (const [h, name] of H) console.log(`  ${name.padEnd(4)} ${line(all, h)}`)
console.log('\nNo cash-flow multiple (free cash flow not positive):')
for (const [h, name] of H) console.log(`  ${name.padEnd(4)} ${line(all.filter((r) => r.noMult), h)}`)
for (const w of WINDOWS) {
  console.log(`\nBY HOW FAR FROM ITS ${w}-MONTH USUAL:`)
  for (const [label, pick] of GROUPS) for (const [h, name] of H) console.log(`  ${label.padEnd(12)} ${name.padEnd(4)} ${line(all.filter((r) => pick(r.vs[w])), h)}`)
}
console.log('\nUNDER its usual vs OVER it, vs SPY, by entry year:')
for (const w of WINDOWS) for (const [h, name] of [[126, '6M'], [252, '12M']]) {
  console.log(`  ${w}M usual · ${name}:`)
  for (const y of [...new Set(all.map((r) => r.month.slice(0, 4)))].sort()) {
    const ys = all.filter((r) => r.month.startsWith(y))
    const c = ys.filter((r) => r.vs[w] != null && r.vs[w] <= 1).map((r) => r.ex[h]).filter((x) => x != null)
    const o = ys.filter((r) => r.vs[w] != null && r.vs[w] > 1).map((r) => r.ex[h]).filter((x) => x != null)
    if (c.length + o.length) console.log(`    ${y}  under: n ${String(c.length).padStart(4)} vs SPY ${pct(median(c))} · over: n ${String(o.length).padStart(4)} vs SPY ${pct(median(o))}`)
  }
}
console.log('\nSAME STOCK, leader months under its usual minus leader months over it (vs SPY, median per stock, 2+ of each):')
for (const w of WINDOWS) for (const [h, name] of [[126, '6M'], [252, '12M']]) {
  const d = []
  for (const tk of new Set(all.map((r) => r.tk))) {
    const rs = all.filter((r) => r.tk === tk && r.vs[w] != null && r.ex[h] != null)
    const c = rs.filter((r) => r.vs[w] <= 1).map((r) => r.ex[h]), o = rs.filter((r) => r.vs[w] > 1).map((r) => r.ex[h])
    if (c.length >= 2 && o.length >= 2) d.push(median(c) - median(o))
  }
  console.log(`  ${w}M usual · ${name}: ${d.length} stocks · cheap minus other ${pct(median(d))} · cheap better in ${share(d.filter((x) => x > 0).length / (d.length || 1))}`)
}
console.log('\nCaveats: today\'s tickers only (survivors); leader months of one stock overlap; stock returns, not options; no costs.')
