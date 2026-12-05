// Growth base rates for the Value levels card (owner, 2026-12-04: "So can we
// calculate probability from this card?" → "Yes"). How often did companies, in
// the past, grow free cash flow (and sales) by at least X% a year over 5 and
// 10 years? Built from SEC's bulk XBRL file (companyfacts.zip), which holds every
// filer, delisted ones included. Stretches cut short because a company stopped
// filing (bought out or failed) are counted apart, not in the rates.
//
// Per company: annual figures from 10-Ks (≈ 1-year periods, latest restatement
// of each year). Free cash flow = operating cash flow − capital spending, only
// for years with capital spending on file. Each start year t with both years
// t−1 and t on file: start = their average (must be > 0); end = the average of
// years t+H−1 and t+H; growth = (end / start)^(1/H) − 1, end ≤ 0 = −100%.
// Companies that stopped filing before t+H are counted apart (not in the
// rates). Grouped by size at the start. Output: 101 quantiles of the yearly
// growth per group → src/data/growthBaseRates.json. Nominal dollars.
import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'

const ZIP = process.argv[2] || 'companyfacts.zip'
const HORIZONS = [5, 10]
const SIZES = [['under $100M', 0, 1e8], ['$100M–$1B', 1e8, 1e9], ['$1B–$10B', 1e9, 1e10], ['$10B+', 1e10, Infinity]]
const TAGS = {
  ocf: ['NetCashProvidedByUsedInOperatingActivities', 'NetCashProvidedByUsedInOperatingActivitiesContinuingOperations'],
  capex: ['PaymentsToAcquirePropertyPlantAndEquipment', 'PaymentsToAcquireProductiveAssets', 'PaymentsForCapitalImprovements', 'PaymentsToAcquireOilAndGasPropertyAndEquipment', 'PaymentsToAcquireOtherProductiveAssets'],
  revenue: ['Revenues', 'RevenueFromContractWithCustomerExcludingAssessedTax', 'RevenueFromContractWithCustomerIncludingAssessedTax', 'SalesRevenueNet'],
}
const DAY = 86400e3
// Fiscal year (by period end) → value, preferring the first tag, then the latest filing.
function annual(facts, tags) {
  const g = facts?.facts?.['us-gaap'] ?? {}
  const out = new Map()
  tags.forEach((t, rank) => {
    for (const f of g[t]?.units?.USD ?? []) {
      if (!/^10-K/.test(f.form ?? '') || !f.start || !f.end) continue
      const days = (Date.parse(f.end) - Date.parse(f.start)) / DAY
      if (days < 330 || days > 400) continue
      const y = Number(f.end.slice(0, 4)) - (Number(f.end.slice(5, 7)) <= 3 ? 1 : 0) // Jan–Mar year ends belong to the year before
      const prev = out.get(y)
      if (!prev || rank < prev.rank || (rank === prev.rank && f.filed > prev.filed)) out.set(y, { val: f.val, rank, filed: f.filed })
    }
  })
  return new Map([...out].map(([y, v]) => [y, v.val]))
}

const names = execFileSync('unzip', ['-Z1', ZIP], { maxBuffer: 1 << 28 }).toString().split('\n').filter((s) => s.endsWith('.json'))
console.log(`${names.length} filers in the file`)
const cases = { fcf: {}, revenue: {} } // metric → `${H}|${size}` → growth[]
const stopped = { fcf: {}, revenue: {} }
let used = 0, lastYear = 0
for (const [k, name] of names.entries()) {
  let facts
  try { facts = JSON.parse(execFileSync('unzip', ['-p', ZIP, name], { maxBuffer: 1 << 30 }).toString()) } catch { continue }
  const ocf = annual(facts, TAGS.ocf), cap = annual(facts, TAGS.capex), rev = annual(facts, TAGS.revenue)
  const series = { revenue: rev, fcf: new Map([...ocf].filter(([y]) => cap.has(y)).map(([y, v]) => [y, v - Math.abs(cap.get(y))])) }
  const years = [...new Set([...ocf.keys(), ...rev.keys()])]
  if (!years.length) continue
  used++
  const last = Math.max(...years)
  lastYear = Math.max(lastYear, last)
  for (const metric of ['fcf', 'revenue']) {
    const s = series[metric]
    for (const t of s.keys()) {
      if (!s.has(t - 1)) continue
      const start = (s.get(t - 1) + s.get(t)) / 2
      if (!(start > 0)) continue
      const size = SIZES.find(([, lo, hi]) => start >= lo && start < hi)[0]
      for (const H of HORIZONS) {
        const key = `${H}|${size}`
        if (s.has(t + H - 1) && s.has(t + H)) {
          const end = (s.get(t + H - 1) + s.get(t + H)) / 2
          ;(cases[metric][key] ??= []).push(end > 0 ? Math.pow(end / start, 1 / H) - 1 : -1)
        } else if (last < t + H) {
          // Can't be judged yet, or the company stopped filing: only the latter is counted.
          if (t + H <= lastYear - 1) stopped[metric][key] = (stopped[metric][key] ?? 0) + 1
        }
      }
    }
  }
  if (k % 2000 === 0) console.log(`  ${k} / ${names.length}`)
}
const quant = (xs) => { const s = [...xs].sort((a, b) => a - b); return Array.from({ length: 101 }, (_, i) => +s[Math.min(s.length - 1, Math.floor((i / 100) * (s.length - 1)))].toFixed(4)) }
const out = { built: new Date().toISOString().slice(0, 10), source: 'SEC EDGAR XBRL companyfacts (all filers, incl. later acquired or bankrupt)', note: 'Yearly growth between 2-year averages, nominal dollars. 101 quantiles per group.', sizes: SIZES.map(([s]) => s), groups: {} }
for (const metric of ['fcf', 'revenue']) for (const H of HORIZONS) for (const [size] of SIZES) {
  const xs = cases[metric][`${H}|${size}`] ?? []
  if (xs.length < 100) continue
  out.groups[`${metric}|${H}|${size}`] = { n: xs.length, stopped: stopped[metric][`${H}|${size}`] ?? 0, q: quant(xs) }
  const share = (g) => xs.filter((x) => x >= g).length / xs.length
  console.log(`${metric.padEnd(7)} ${H}y ${size.padEnd(12)} n ${String(xs.length).padStart(6)} · stopped filing ${stopped[metric][`${H}|${size}`] ?? 0} · ≥0% ${Math.round(share(0) * 100)}% · ≥10% ${Math.round(share(0.1) * 100)}% · ≥20% ${Math.round(share(0.2) * 100)}% · ≥30% ${Math.round(share(0.3) * 100)}% · ≥40% ${Math.round(share(0.4) * 100)}%`)
}
writeFileSync('src/data/growthBaseRates.json', JSON.stringify(out))
console.log(`filers used ${used}; data through ${lastYear}`)
