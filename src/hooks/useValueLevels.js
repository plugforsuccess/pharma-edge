import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'

// A company's numbers for the entry chart's Value levels (owner, 2026-12-02),
// from the `value-levels` edge function (SEC annual report, share count
// restated for later splits). Annual reports change once a year, so the
// answer is kept on the device for 12 hours per ticker
// (`cm:value-levels:TICKER`).
//   undefined  loading
//   null       couldn't load (shown as "not available right now")
//   { known: false, why }   fund / not an SEC filer / no annual report
//   { known: true, ... }    src/utils/valueLevels.js → companyFundamentals
const TTL_MS = 12 * 3600e3
const keyOf = (ticker) => `cm:value-levels:${ticker}`

function readSaved(ticker) {
  try {
    const hit = JSON.parse(localStorage.getItem(keyOf(ticker)) ?? 'null')
    return hit && Date.now() - hit.at < TTL_MS ? hit.f : undefined
  } catch { return undefined }
}

export function useValueLevels(ticker) {
  const [f, setF] = useState(undefined)
  useEffect(() => {
    let cancelled = false
    if (!ticker) { setF(null); return undefined }
    const saved = readSaved(ticker)
    setF(saved)
    if (saved !== undefined) return undefined
    supabase.functions.invoke('value-levels', { body: { ticker } }).then(({ data: d, error }) => {
      if (cancelled) return
      if (error || !d?.success) { setF(null); return }
      const next = { ...d.fundamentals, splitsChecked: d.splits_checked === true }
      setF(next)
      try { localStorage.setItem(keyOf(ticker), JSON.stringify({ at: Date.now(), f: next })) } catch { /* this visit only */ }
    })
    return () => { cancelled = true }
  }, [ticker])
  return f
}
