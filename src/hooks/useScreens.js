// Which lists each stock is on today (Strong / Discount / Premium / Breaking),
// for the "also on" chips across the screens hub. One fetch per session,
// shared by every row; the math is utils/screens.js.
import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { screenMembers } from '../utils/screens'

let cache = null
let pending = null
const listeners = new Set()

function load() {
  if (pending) return pending
  pending = Promise.all([
    supabase.from('confluence_ranks').select('ticker, rank').eq('side', 'buy').not('rank', 'is', null).limit(500),
    supabase.from('value_peers').select('ticker, kind, as_of, levels, at_levels, checks_met, checks_n, pfcf, own_above, grp_above').limit(2000),
    supabase.from('ticker_risks').select('ticker, as_of, catalyst, shorts').eq('scan', true).limit(2000),
  ]).then(([a, b, c]) => {
    cache = screenMembers({ ranks: a.data ?? [], peers: b.data ?? [], risks: c.data ?? [] })
    listeners.forEach((f) => f(cache))
    return cache
  }).catch(() => { pending = null; return null })
  return pending
}

export function useScreens() {
  const [members, setMembers] = useState(cache)
  useEffect(() => {
    listeners.add(setMembers)
    if (!cache) load()
    return () => { listeners.delete(setMembers) }
  }, [])
  return members
}
