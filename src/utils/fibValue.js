// Where a Fibonacci level and a value level land close together (owner,
// 2026-12-04: "an overlay filter of the fib levels to analyze with the value
// levels" → both: mark where they line up, and a clean view showing only
// those lines). Facts about two sets of prices; no forecast, no verdict.
//
// fib:   fibLevels() output — [{ kind, ratio, price, label }]
// value: the value lines the chart draws — [{ key, label, price }]
// A pair matches when the two prices sit within `tol` of each other (as a
// share of the value level). Each value level keeps only its closest Fib
// level, so one value line never marks twice; ties go to the retracement.

export const FIB_VALUE = { tol: 0.03 }

export function fibValueMatches(fib, value, tol = FIB_VALUE.tol) {
  if (!fib?.length || !value?.length) return []
  const out = []
  for (const v of value) {
    if (!(v?.price > 0)) continue
    let best = null
    for (const f of fib) {
      if (!(f?.price > 0)) continue
      const gap = Math.abs(f.price - v.price) / v.price
      if (gap > tol) continue
      const better = !best || gap < best.gap - 1e-12
        || (Math.abs(gap - best.gap) <= 1e-12 && f.kind === 'retracement' && best.fib.kind !== 'retracement')
      if (better) best = { fib: f, value: v, gap }
    }
    if (best) out.push({ ...best, price: (best.fib.price + best.value.price) / 2, key: `match-${v.key}` })
  }
  return out.sort((a, b) => b.price - a.price)
}

// The Fib level's name as the app writes it elsewhere: "Fib 61.8%" / "Ext 161.8%".
export function fibName(f) {
  return `${f.kind === 'extension' ? 'Ext' : 'Fib'} ${f.label ?? `${+(f.ratio * 100).toFixed(1)}%`}`
}
