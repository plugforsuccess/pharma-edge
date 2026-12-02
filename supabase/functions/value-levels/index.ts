// value-levels — a company's own numbers for the entry chart's Value levels
// (owner, 2026-12-02: "I need to know what these fundamental levels for every
// stock"). Any ticker, on demand — company_quality only covers leaders.
//
// POST { ticker: "AAPL" }
//   → { success, ticker, as_of, source: "sec", splits_checked,
//       fundamentals: { known, kind, end, filed, shares, fcf, sbc, fcfAfterPay,
//                       netIncome, equity, debt, years } | { known: false, why } }
//   why: "fund" (ETFs and trusts have no company cash flow), "not an SEC
//   filer" (foreign listings without US annual reports), "no annual report".
//
// The math is src/utils/valueLevels.js (`companyFundamentals`, the same SEC
// XBRL companyfacts record and free-cash-flow definition as the nightly
// cash-flow quality check), run here from generated copies in _shared/ so the
// multi-megabyte SEC record never reaches the phone. Edit src/utils/, then
// `npm run indicators:sync`. The browser turns the result into price lines
// with the chart's own close and 52-week low.
//
// A split after the report was filed changes the share count the report shows,
// so Yahoo's split history restates it (`applySplits`); when Yahoo doesn't
// answer, splits_checked is false and the count is as reported.
//
// Company data, the same for every user: cached 12 hours in the warm instance
// (annual reports change once a year). verify_jwt=true: signed-in users only.

import { serve } from 'https://deno.land/std@0.224.0/http/server.ts'
import { yahooSplits } from '../_shared/yahoo.ts'
import { companyFundamentals, applySplits } from '../_shared/valueLevels.js'
import { isFund } from '../_shared/quality.js'

const SEC_UA = Deno.env.get('SEC_USER_AGENT') ?? 'Cash Moves research admin@cashmoves.io'
const CACHE_MS = 12 * 3_600_000
const TICKERS_MS = 24 * 3_600_000
const TICKER_RE = /^[A-Z][A-Z0-9.\-]{0,9}$/

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}
function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } })
}

// A ticker whose SEC record moved to a new holding company keeps its annual
// reports under the old CIK — keep in step with PREDECESSOR_CIKS in
// scripts/lib/sec.mjs.
const PREDECESSOR_CIKS: Record<string, string[]> = { XOM: ['0000034088'] }

let tickerMap: { at: number; map: Map<string, string> } | null = null
async function cikFor(ticker: string): Promise<string | null> {
  if (!tickerMap || Date.now() - tickerMap.at > TICKERS_MS) {
    const r = await fetch('https://www.sec.gov/files/company_tickers.json', { headers: { 'User-Agent': SEC_UA, Accept: 'application/json' } })
    if (!r.ok) throw new Error(`SEC tickers ${r.status}`)
    const body = await r.json() as Record<string, { cik_str: number; ticker: string }>
    tickerMap = { at: Date.now(), map: new Map(Object.values(body).map((x) => [String(x.ticker).toUpperCase().replace(/-/g, '.'), String(x.cik_str).padStart(10, '0')])) }
  }
  return tickerMap.map.get(ticker.replace(/-/g, '.')) ?? null
}

type Facts = { facts?: Record<string, Record<string, { units?: Record<string, unknown[]> }>> }
async function factsFor(cik: string): Promise<Facts | null> {
  const r = await fetch(`https://data.sec.gov/api/xbrl/companyfacts/CIK${cik}.json`, { headers: { 'User-Agent': SEC_UA, Accept: 'application/json' }, signal: AbortSignal.timeout(20000) })
  if (r.status === 404) return null
  if (!r.ok) throw new Error(`SEC companyfacts ${r.status}`)
  return await r.json() as Facts
}
// Every tag's rows across records (each fact keeps its own filed date) —
// mergeFacts in scripts/lib/sec.mjs.
function mergeFacts(list: Array<Facts | null>): Facts | null {
  const parts = list.filter(Boolean) as Facts[]
  if (parts.length <= 1) return parts[0] ?? null
  const out: Facts = { ...parts[0], facts: {} }
  for (const f of parts) for (const [ns, tags] of Object.entries(f.facts ?? {})) {
    out.facts![ns] ??= {}
    for (const [tag, v] of Object.entries(tags)) {
      const cur = out.facts![ns][tag] ??= { ...v, units: {} }
      for (const [unit, rows] of Object.entries(v.units ?? {})) cur.units![unit] = [...(cur.units![unit] ?? []), ...rows]
    }
  }
  return out
}

const cache = new Map<string, { at: number; body: Record<string, unknown> }>()

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (req.method !== 'POST') return json({ success: false, error: 'method not allowed' }, 405)

  let body: Record<string, unknown>
  try { body = await req.json() } catch { return json({ success: false, error: 'invalid JSON' }, 400) }
  const ticker = String(body.ticker ?? '').trim().toUpperCase()
  if (!TICKER_RE.test(ticker)) return json({ success: false, error: 'invalid ticker' }, 400)

  const hit = cache.get(ticker)
  if (hit && Date.now() - hit.at < CACHE_MS) return json({ ...hit.body, cached: true })

  const asOf = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())
  const done = (fundamentals: Record<string, unknown>, splitsChecked = false) => {
    const out = { success: true, ticker, as_of: asOf, source: 'sec', splits_checked: splitsChecked, fundamentals }
    cache.set(ticker, { at: Date.now(), body: out })
    return json(out)
  }
  if (isFund(ticker)) return done({ known: false, why: 'fund' })

  try {
    const cik = await cikFor(ticker)
    if (!cik) return done({ known: false, why: 'not an SEC filer' })
    const records: Array<Facts | null> = []
    for (const c of [cik, ...(PREDECESSOR_CIKS[ticker] ?? [])]) records.push(await factsFor(c))
    const f = companyFundamentals(mergeFacts(records), asOf)
    if (!f.known) return done(f)
    // Yahoo writes share classes with a dash (BRK.B → BRK-B).
    let splits: Array<{ date: string; ratio: number }> | null = null
    try { splits = await yahooSplits(ticker.replace(/\./g, '-')) } catch { splits = null }
    return done(applySplits(f, splits ?? []), splits != null)
  } catch (e) {
    // Not cached: a throttled SEC call should be retried on the next open.
    return json({ success: false, error: (e as Error).message }, 502)
  }
})
