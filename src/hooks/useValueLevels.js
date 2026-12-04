import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'

// A company's numbers for the entry chart's Value levels (owner, 2026-12-02),
// from the `value-levels` edge function (SEC annual report, share count
// restated for later splits). Annual reports change once a year, so the
// answer is kept on the device for 12 hours per ticker
// (`cm:value-levels:v2:TICKER`).
//   undefined  loading
//   null       couldn't load (shown as "not available right now")
//   { known: false, why }   fund / not an SEC filer / no annual report
//   { known: true, ... }    src/utils/valueLevels.js → companyFundamentals
const TTL_MS = 12 * 3600e3
// v2 (2026-12-04): cash per share, the share-count and capex fixes — older answers on the device are ignored.
const keyOf = (ticker) => `cm:value-levels:v2:${ticker}`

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

// The ticker's industry group and that group's rows from value_peers (nightly,
// scripts/value-peers.mjs), for the card's "Against its group" section.
//   undefined loading · null no row, no group, or rows older than 10 days ·
//   { grp, asOf, rows: [{ ticker, kind, pfcf, pb, fcf_negative }] }
const PEERS_MAX_AGE_MS = 10 * 86400e3
export function useValuePeers(ticker) {
  const [peers, setPeers] = useState(undefined)
  useEffect(() => {
    let cancelled = false
    setPeers(undefined)
    if (!ticker) { setPeers(null); return undefined }
    supabase.from('value_peers').select('grp, as_of').eq('ticker', ticker).maybeSingle().then(({ data: own, error }) => {
      if (cancelled) return
      if (error || !own?.grp || Date.now() - Date.parse(`${own.as_of}T12:00:00Z`) > PEERS_MAX_AGE_MS) { setPeers(null); return }
      supabase.from('value_peers').select('ticker, kind, pfcf, pb, fcf_negative').eq('grp', own.grp).then(({ data: rows, error: e2 }) => {
        if (!cancelled) setPeers(e2 || !rows?.length ? null : { grp: own.grp, asOf: own.as_of, rows })
      })
    })
    return () => { cancelled = true }
  }, [ticker])
  return peers
}
