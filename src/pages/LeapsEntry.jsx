import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import clsx from 'clsx'
import { useAuth } from '../context/AuthContext'
import { ArrowDown, ArrowLeft, ArrowUp, ChartCandlestick, ChartLine, Check, ChevronDown, ChevronLeft, ChevronRight, Info, Maximize2, Plus, RotateCcw, Search, Sparkles, X } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { CHART_TICKERS } from '../lib/chartTickers'
import { entryModel, entryGaps, DEFAULT_PARAMS, HORIZONS } from '../utils/indicators'
import EntryChart, { LAYERS, SUB_PANES, DAILY_ONLY_PANES, paneTitle, RANGES, rangeStart, INTRADAY_TF } from '../components/EntryChart'
import { suiteModel, forwardReturns, horizonStats, normalizePeriods, suiteOnDays, periodKey, SUITE_TIMEFRAMES } from '../utils/signalSuite'
import TickerDrawer from '../components/TickerDrawer'
import NumberInput from '../components/NumberInput'
import { FEATURES } from '../lib/features'
import ReplayCard from '../components/ReplayCard'
import { confluenceModel, COMPONENTS, MIN_MATCHES } from '../utils/confluence'
import { trendQuality, tripleStatus, reclaimPlan } from '../utils/plan'
import LeaderPanel from '../components/LeaderPanel'
import LoserPanel from '../components/LoserPanel'
import RiskFactList, { useTickerRisks } from '../components/RiskFacts'
import MilestoneLedger from '../components/MilestoneLedger'
import { cashLine } from '../utils/holdingRisks'
import { StarButton } from '../components/ConfluenceLeaders'
import { useTracking } from '../hooks/useTracking'
import { useAdvanced } from '../hooks/useAdvanced'
import { placePins, measure as measurePins, fibLevels, autoSwing, stepPin } from '../utils/chartTools'
import { leaderSeries } from '../utils/leaders'
import ValueLevels from '../components/ValueLevels'
import { useValueLevels, useValuePeers } from '../hooks/useValueLevels'
import ValueLinesHelp from '../components/ValueLinesHelp'
import { valueLevels, valueRatios, yearLow, ownRange, peerRange } from '../utils/valueLevels'
import { fibValueMatches, fibName } from '../utils/fibValue'

const SUITE = FEATURES.signalSuite
// Panes that only belong to the signal suite / buy-zone rule.
const SUITE_PANES = new Set(['echo', 'tango', 'conf'])

// /charts/entry/:ticker — the LEAPS entry chart. Price with 200 / 50 SMA and
// the weekly 50 EMA, five indicator panes, the combined buy-zone signal
// (every condition true on the same day), today's status, adjustable
// thresholds (saved on this device) and a backtest of past signals.
// Data: the leaps-entry edge function (5 years of Yahoo daily bars + IV);
// the math is utils/indicators.js, run here so thresholds apply live.

const PARAMS_KEY = 'cm:entry-params'
// v3: the Confluence pane was added (on by default).
const PANES_KEY = 'cm:entry-panes:v3'
// v3: Triple ◆ + the reclaim zone were added (on by default).
const LAYERS_KEY = 'cm:entry-layers:v3'
const REJECTIONS_KEY = 'cm:entry-rejections'
const VALUE_KEY = 'cm:entry-value-levels'
const CLEAN_KEY = 'cm:entry-clean'
const DEFAULT_LAYERS = ['triple', 'zone', 'bravoSignals', 'exits', 'swings']
// The signal suite runs on daily (default — matches TradingView on a daily
// chart), weekly or monthly bars. A Hardening bull this many trading days
// from a buy-zone signal (either side) confirms it (Hardening is hidden:
// FEATURES.hardening).
const SUITE_TF_KEY = 'cm:suite-tf:v2'
const RANGE_KEY = 'cm:entry-range'
const CANDLE_KEY = 'cm:entry-candle'
const STYLE_KEY = 'cm:entry-style'
// Candle sizes (owner, 2026-10-16: Robinhood's bar lengths). Intraday bars
// come from price-history (Yahoo: 5 / 15-minute up to 60 days, hourly up to
// two years); day / week / month from leaps-entry. Each size opens on the
// range that suits it.
const INTERVAL_SHORT = { '5m': '5m', '15m': '15m', '60m': '1h', '1d': 'D', '1wk': 'W', '1mo': 'M' }
const CANDLES = [['5m', '5 min', '5d', '1D'], ['15m', '15 min', '1mo', '1W'], ['60m', '1 hour', '6mo', '1M'], ['1d', 'Day', null, '1Y'], ['1wk', 'Week', null, '5Y'], ['1mo', 'Month', null, 'Max']]
const CONFIRM_DAYS = { '1d': 10, '1wk': 10, '1mo': 21 }
// [key, label, min, max, decimals, suffix]
const FIELDS = [
  ['bandPct', '200-day band', 0.5, 50, 1, '±%'],
  ['rsiLevel', 'RSI dip below', 1, 99, 0, ''],
  ['ivRankMax', 'IV Rank below', 1, 100, 0, ''],
  ['lookback', 'RSI lookback', 1, 60, 0, 'days'],
]

function loadJson(key) {
  try { return JSON.parse(localStorage.getItem(key) ?? 'null') } catch { return null }
}
function saveJson(key, v) {
  try { localStorage.setItem(key, JSON.stringify(v)) } catch { /* this visit only */ }
}
// Typed strings → numbers, falling back to the default when out of range.
function parseParams(draft) {
  const out = { ...DEFAULT_PARAMS }
  for (const [k, , min, max] of FIELDS) {
    const n = Number(draft[k])
    if (draft[k] !== '' && Number.isFinite(n) && n >= min && n <= max) out[k] = k === 'lookback' ? Math.round(n) : n
  }
  return out
}

const money = (v) => (v == null ? '—' : `$${v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`)
const signed = (v, d = 1) => (v == null ? '—' : `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(d)}%`)
const ret = (v) => (v == null ? null : v * 100)
const shortDay = (t) => {
  const d = new Date(`${t}T12:00:00Z`)
  return `${d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })} ’${String(d.getUTCFullYear()).slice(2)}`
}
// US regular session, Mon–Fri 9:30–16:00 New York time (holidays aside).
function marketOpenNow() {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short', hour: 'numeric', minute: 'numeric', hour12: false })
    .formatToParts(new Date()).map((x) => [x.type, x.value]))
  if (p.weekday === 'Sat' || p.weekday === 'Sun') return false
  const mins = (+p.hour % 24) * 60 + +p.minute
  return mins >= 9 * 60 + 30 && mins <= 16 * 60 + 5
}
// Daily bars carry 'YYYY-MM-DD'; intraday bars unix seconds of ET wall clock read as UTC.
const day = (t) => (typeof t === 'number'
  ? new Date(t * 1000).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'UTC' })
  : new Date(`${t}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }))

export default function LeapsEntry() {
  const { ticker: raw } = useParams()
  // Opened from the Value list (owner, 2026-12-04): the Leaders rule isn't what the
  // list is about, so its panel stays out; the Value levels card leads.
  const [search] = useSearchParams()
  const fromValue = search.get('from') === 'value'
  const ticker = String(raw || 'SPY').toUpperCase()
  const navigate = useNavigate()
  const { profile } = useAuth()
  const [data, setData] = useState(null)
  const [searchOpen, setSearchOpen] = useState(false)
  const [hover, setHover] = useState(null)
  const [draft, setDraft] = useState(() => {
    const saved = loadJson(PARAMS_KEY) ?? {}
    return Object.fromEntries(FIELDS.map(([k]) => [k, String(saved[k] ?? DEFAULT_PARAMS[k])]))
  })
  const [panes, setPanes] = useState(() => {
    const saved = loadJson(PANES_KEY)
    return Array.isArray(saved) ? saved : SUB_PANES.map(([k]) => k)
  })

  useEffect(() => {
    let cancelled = false
    setData(null)
    setHover(null)
    supabase.functions.invoke('leaps-entry', { body: { ticker } }).then(({ data: d, error }) => {
      if (cancelled) return
      setData(error || !d?.success ? { error: d?.error || error?.message || 'failed' } : d)
    })
    return () => { cancelled = true }
  }, [ticker])

  // The user's open positions in this ticker (shares get the sell signals;
  // LEAPS follow their exit plan).
  const [holdings, setHoldings] = useState([])
  useEffect(() => {
    let cancelled = false
    supabase.from('leaps_positions').select('id, ticker, instrument_type, shares, contracts, option_type')
      .eq('ticker', ticker).is('closed_at', null)
      .then(({ data: rows }) => {
        if (cancelled) return
        setHoldings((rows ?? []).filter((r) => r.ticker === ticker && ['stock', 'equity_option', 'index_option_1256'].includes(r.instrument_type)).map((r) => (r.instrument_type === 'stock'
          ? { id: r.id, kind: 'shares', qty: `${Number(r.shares).toLocaleString('en-US', { maximumFractionDigits: 2 })} shares` }
          : { id: r.id, kind: 'leaps', qty: `${Number(r.contracts).toLocaleString('en-US')} ${r.option_type === 'P' ? 'put' : 'call'}${Number(r.contracts) === 1 ? '' : 's'}` })))
      })
    return () => { cancelled = true }
  }, [ticker])

  const params = useMemo(() => parseParams(draft), [draft])
  // Live price (owner, 2026-10-16): during US market hours today's 5-minute
  // bars are refetched every minute (price-history, 2-minute server cache)
  // and folded into today's daily candle. Yahoo prices — near real-time for
  // most US listings, not a broker feed; true streaming waits on the
  // dxlink-worker deploy.
  const [live, setLive] = useState(null)
  useEffect(() => {
    let cancelled = false
    let timer = 0
    const tick = () => {
      if (!marketOpenNow()) { timer = window.setTimeout(tick, 5 * 60 * 1000); return }
      supabase.functions.invoke('price-history', { body: { ticker, range: '1d' } }).then(({ data: d }) => {
        if (cancelled) return
        const ib = d?.success ? d.bars : null
        if (ib?.length) {
          const t = new Date(ib[0].t * 1000).toISOString().slice(0, 10)
          setLive({ t, o: ib[0].o, h: Math.max(...ib.map((b) => b.h)), l: Math.min(...ib.map((b) => b.l)), c: ib[ib.length - 1].c, v: ib.reduce((a, b) => a + (b.v || 0), 0), at: ib[ib.length - 1].t })
        }
        timer = window.setTimeout(tick, 60 * 1000)
      })
    }
    setLive(null)
    tick()
    return () => { cancelled = true; window.clearTimeout(timer) }
  }, [ticker])
  const bars = useMemo(() => {
    const b = data?.bars ?? null
    if (!b?.length || !live) return b
    const last = b[b.length - 1]
    if (live.t < last.t) return b
    const today = { t: live.t, o: live.t === last.t ? last.o : live.o, h: live.t === last.t ? Math.max(last.h, live.h) : live.h, l: live.t === last.t ? Math.min(last.l, live.l) : live.l, c: live.c, v: Math.max(live.v, live.t === last.t ? last.v || 0 : 0) }
    return live.t === last.t ? [...b.slice(0, -1), today] : [...b, today]
  }, [data, live])
  const model = useMemo(() => (bars?.length
    ? entryModel(bars, { ivPoints: data.iv_points ?? [], ivToday: data.iv_today ?? null, params })
    : null), [bars, data, params])

  // The Leaders check needs the S&P 500's 200-day: SPY daily bars (cached
  // by the edge function), fetched once.
  const [spyBars, setSpyBars] = useState(null)
  useEffect(() => {
    if (SUITE) return undefined
    let cancelled = false
    supabase.functions.invoke('leaps-entry', { body: { ticker: 'SPY' } }).then(({ data: d }) => { if (!cancelled) setSpyBars(d?.bars ?? []) })
    return () => { cancelled = true }
  }, [])
  // The nightly cash-flow verdict (company_quality; owner, 2026-10-20).
  const [quality, setQuality] = useState(undefined)
  useEffect(() => {
    let cancelled = false
    setQuality(undefined)
    if (SUITE || ticker.startsWith('^')) return undefined
    supabase.from('company_quality').select('rule, known, pass, misses, fcf_margin, net_debt_years, share_growth, period_end').eq('ticker', ticker).maybeSingle()
      .then(({ data, error }) => { if (!cancelled) setQuality(error ? null : data ?? null) })
    return () => { cancelled = true }
  }, [ticker])
  const leaderNow = useMemo(() => (bars?.length && !SUITE ? leaderSeries(bars, spyBars ?? []).at(bars.length - 1) : null), [bars, spyBars])
  // Risk facts (ticker_risks; only tickers someone holds or has starred have a row).
  const riskTickers = useMemo(() => (ticker.startsWith('^') ? [] : [ticker]), [ticker])
  const riskRows = useTickerRisks(riskTickers)
  const scanned = !!riskRows?.[ticker]?.scan

  const setField = (k, v) => {
    const next = { ...draft, [k]: v }
    setDraft(next)
    saveJson(PARAMS_KEY, parseParams(next))
  }
  const resetParams = () => {
    const next = Object.fromEntries(FIELDS.map(([k]) => [k, String(DEFAULT_PARAMS[k])]))
    setDraft(next)
    saveJson(PARAMS_KEY, DEFAULT_PARAMS)
  }
  const isDefault = FIELDS.every(([k]) => params[k] === DEFAULT_PARAMS[k])
  const [expanded, setExpanded] = useState(null) // a pane key shown full screen
  // Jump the chart to a bar (from the Signal suite tiles or a backtest row).
  const chartBox = useRef(null)
  const [jump, setJump] = useState(null)
  const jumpTo = (i) => {
    if (!(i >= 0)) return
    setJump({ i, n: Date.now() })
    chartBox.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }
  const [layers, setLayers] = useState(() => {
    const saved = loadJson(LAYERS_KEY)
    return Array.isArray(saved) ? saved : DEFAULT_LAYERS
  })
  const toggleLayer = (k) => {
    const next = layers.includes(k) ? layers.filter((x) => x !== k) : [...layers, k]
    setLayers(next)
    saveJson(LAYERS_KEY, next)
  }
  // Rejection levels (owner, 2026-10-28), on by default, remembered on the device.
  const [rejections, setRejections] = useState(() => loadJson(REJECTIONS_KEY) !== false)
  const toggleRejections = () => { const next = !rejections; setRejections(next); saveJson(REJECTIONS_KEY, next) }
  // Value levels (owner, 2026-12-02): 15× / 10× cash flow, book value and the 52-week low as
  // lines on price and a card, for any ticker; on by default, remembered on the device. The
  // lines depend on the company's numbers and the 52-week low only, so the live price ticking
  // doesn't redraw them.
  const [valueOn, setValueOn] = useState(() => loadJson(VALUE_KEY) !== false)
  const toggleValue = () => { const next = !valueOn; setValueOn(next); saveJson(VALUE_KEY, next) }
  // Clean view (owner, 2026-12-04): candles with only the Fibonacci and value lines —
  // no panels, averages, volume or rejection levels. Value lines show while it's on.
  const [clean, setClean] = useState(() => loadJson(CLEAN_KEY) === true)
  const toggleClean = () => { const next = !clean; setClean(next); saveJson(CLEAN_KEY, next) }
  const fundamentals = useValueLevels(ticker.startsWith('^') ? null : ticker)
  const low52 = useMemo(() => yearLow(bars), [bars])
  // The stock against its own past 5 years, from the fetched daily bars (not the live-ticking
  // copy), so the range and its lines hold still through the session.
  const ownR = useMemo(() => ownRange(fundamentals, data?.bars ?? null), [fundamentals, data])
  // The stock against its industry group (value_peers, nightly): the group's multiples priced
  // on this stock's own per-share figure. Only the group's typical multiple draws on the chart.
  const peerData = useValuePeers(ticker.startsWith('^') ? null : ticker)
  const peerR = useMemo(() => {
    if (!peerData || !fundamentals?.known) return null
    const metric = fundamentals.kind === 'financial' ? 'book' : 'cf'
    const r = valueRatios(fundamentals)
    const range = peerRange(peerData.rows, { ticker, metric, base: metric === 'cf' ? r.fps : r.bvps })
    return range ? { ...range, grp: peerData.grp, asOf: peerData.asOf } : null
  }, [peerData, fundamentals, ticker])
  const valueLines = useMemo(() => [...valueLevels(fundamentals, { low: low52?.price ?? null }), ...(ownR?.levels ?? []), ...(peerR?.levels ?? []).filter((l) => l.key === 'peerMid' && l.price > 0)],
    [fundamentals, low52?.price, ownR, peerR])
  const togglePane = (k) => {
    const next = panes.includes(k) ? panes.filter((x) => x !== k) : [...panes, k]
    setPanes(next)
    saveJson(PANES_KEY, next)
  }

  // Signal suite on weekly / monthly bars (the ticker's whole history), with
  // its events placed on the daily candles their period closes on.
  const [suiteTf, setSuiteTf] = useState(() => { const v = loadJson(SUITE_TF_KEY); return SUITE_TIMEFRAMES[v] ? v : '1d' })
  const [suiteData, setSuiteData] = useState(null)
  // Weekly bars are always fetched (owner, 2026-10-05): the header's weekly
  // Triple status and the plan card's weekly zone need them; the Signal suite
  // reuses them when it is on Weekly.
  const [weeklyData, setWeeklyData] = useState(null)
  useEffect(() => {
    let cancelled = false
    setWeeklyData(null)
    supabase.functions.invoke('leaps-entry', { body: { ticker, suite: '1wk' } }).then(({ data: d, error }) => {
      if (cancelled) return
      setWeeklyData(error || !d?.success ? { tf: '1wk', error: true } : { tf: '1wk', ...d })
    })
    return () => { cancelled = true }
  }, [ticker])
  useEffect(() => {
    let cancelled = false
    setSuiteData(null)
    // Daily runs on the chart's own bars — nothing more to fetch.
    if (suiteTf === '1d') return undefined
    if (suiteTf === '1wk') { if (weeklyData) setSuiteData(weeklyData); return undefined }
    supabase.functions.invoke('leaps-entry', { body: { ticker, suite: suiteTf } }).then(({ data: d, error }) => {
      if (cancelled) return
      setSuiteData(error || !d?.success ? { tf: suiteTf, error: true } : { tf: suiteTf, ...d })
    })
    return () => { cancelled = true }
  }, [ticker, suiteTf, weeklyData])
  const pickSuiteTf = (tf) => { setSuiteTf(tf); saveJson(SUITE_TF_KEY, tf) }
  // Candle size, remembered; intraday sizes fetch their own bars.
  const [candle, setCandle] = useState(() => { const v = loadJson(CANDLE_KEY); return CANDLES.some(([k]) => k === v) ? v : (SUITE_TIMEFRAMES[suiteTf] ? suiteTf : '1d') })
  const intraday = INTRADAY_TF.has(candle)
  const [intraData, setIntraData] = useState(null)
  useEffect(() => {
    if (!intraday) { setIntraData(null); return undefined }
    let cancelled = false
    setIntraData(null)
    const spec = CANDLES.find(([k]) => k === candle)
    let timer = 0
    const load = () => supabase.functions.invoke('price-history', { body: { ticker, range: spec[2], interval: candle } }).then(({ data: d, error }) => {
      if (cancelled) return
      const ok = !error && d?.success && d?.bars?.length
      // A failed refresh keeps the candles already shown.
      setIntraData((prev) => (ok ? { tf: candle, bars: d.bars } : prev?.bars ? prev : { tf: candle, error: true }))
      // Live: refresh every minute while the market is open.
      if (marketOpenNow()) timer = window.setTimeout(load, 60 * 1000)
    })
    load()
    return () => { cancelled = true; window.clearTimeout(timer) }
  }, [ticker, candle, intraday])
  // Candles or a line, remembered.
  const [chartStyle, setChartStyle] = useState(() => (loadJson(STYLE_KEY) === 'line' ? 'line' : 'candles'))
  const pickStyle = (v) => { setChartStyle(v); saveJson(STYLE_KEY, v) }
  // Range buttons (1D … Max), remembered on the device; n re-applies a tap.
  const [range, setRange] = useState(() => { const v = loadJson(RANGE_KEY); return { key: RANGES.some(([k]) => k === v) ? v : '1Y', n: 0 } })
  const pickRange = (key) => { setRange({ key, n: Date.now() }); saveJson(RANGE_KEY, key) }
  const pickCandle = (k) => {
    setCandle(k); saveJson(CANDLE_KEY, k)
    if (!INTRADAY_TF.has(k)) pickSuiteTf(k)
    pickRange(CANDLES.find(([c]) => c === k)[3])
  }
  // Range + interval + candles / line: under the chart and in full screen
  // (owner, 2026-10-16: "why can't I toggle … from within the chart").
  const controlsRow = (
    <div className="px-2 py-1.5 border-t border-hairline flex items-center gap-1">
      <div className="flex-1 min-w-0 flex gap-0.5 overflow-x-auto no-scrollbar" role="tablist" aria-label="Range">
        {RANGES.map(([k]) => (
          <button key={k} type="button" role="tab" aria-selected={range.key === k} onClick={() => pickRange(k)}
            ref={range.key === k ? keepInRow : undefined}
            className={clsx('shrink-0 min-h-[36px] min-w-[38px] px-2 rounded-md text-xs font-semibold font-mono-tab transition',
              range.key === k ? 'bg-bg-elev text-fg' : 'text-muted hover:text-subtle')}>{k}</button>
        ))}
      </div>
      <span className="w-px h-5 bg-hairline shrink-0" aria-hidden />
      <IntervalMenu value={candle} onPick={pickCandle} />
      <button type="button" onClick={() => pickStyle(chartStyle === 'line' ? 'candles' : 'line')}
        aria-label={chartStyle === 'line' ? 'Show candles' : 'Show line'} title={chartStyle === 'line' ? 'Candles' : 'Line'}
        className="shrink-0 min-h-[36px] min-w-[36px] flex items-center justify-center rounded-md text-muted hover:text-fg">
        {chartStyle === 'line' ? <ChartCandlestick size={16} /> : <ChartLine size={16} />}
      </button>
    </div>
  )
  const suitePack = useMemo(() => {
    if (!bars?.length) return null
    if (suiteTf === '1d') {
      const periods = normalizePeriods(bars, '1d')
      const raw = suiteModel(periods)
      return { tf: suiteTf, info: SUITE_TIMEFRAMES[suiteTf], periods, raw, days: suiteOnDays(bars, periods, raw, suiteTf) }
    }
    if (!suiteData?.bars?.length || suiteData.tf !== suiteTf) return null
    const periods = normalizePeriods(suiteData.bars, suiteTf)
    // SPY / VIX matched to the ticker's periods.
    const onPeriods = (list) => {
      const byKey = new Map(normalizePeriods(list ?? [], suiteTf).map((x) => [x.k, x.c]))
      return periods.map((pb) => ({ t: pb.t, c: byKey.get(pb.k) })).filter((x) => x.c != null)
    }
    const raw = suiteModel(periods, { spy: onPeriods(suiteData.spy), vix: onPeriods(suiteData.vix) })
    return { tf: suiteTf, info: SUITE_TIMEFRAMES[suiteTf], periods, raw, days: suiteOnDays(bars, periods, raw, suiteTf) }
  }, [bars, suiteData, suiteTf])
  const suite = suitePack?.days ?? null
  const confirmDays = CONFIRM_DAYS[suiteTf]
  // Confluence always reads the daily signals (the buy zone is daily), so
  // the suite runs on the daily bars here whatever the suite timeframe.
  const dailySuite = useMemo(() => (bars?.length ? (suiteTf === '1d' && suitePack ? suitePack.raw : suiteModel(bars)) : null), [bars, suiteTf, suitePack])
  const conf = useMemo(() => (model && dailySuite ? confluenceModel({ bars, model, suite: dailySuite, horizons: HORIZONS }) : null), [bars, model, dailySuite])
  // Triple events on daily and weekly bars, the trend-quality badge and the
  // reclaim plan (owner, 2026-10-05). All read-only: nothing trades on them.
  const weekly = useMemo(() => {
    if (!weeklyData?.bars?.length) return null
    const periods = normalizePeriods(weeklyData.bars, '1wk')
    const onPeriods = (list) => {
      const byKey = new Map(normalizePeriods(list ?? [], '1wk').map((x) => [x.k, x.c]))
      return periods.map((pb) => ({ t: pb.t, c: byKey.get(pb.k) })).filter((x) => x.c != null)
    }
    const raw = suiteModel(periods, { spy: onPeriods(weeklyData.spy), vix: onPeriods(weeklyData.vix) })
    return { periods, raw, triple: tripleStatus(periods, raw) }
  }, [weeklyData])
  const dailyTriple = useMemo(() => (bars?.length && dailySuite ? tripleStatus(bars, dailySuite) : null), [bars, dailySuite])
  const trend = useMemo(() => (bars?.length && model ? trendQuality(bars, model) : null), [bars, model])
  const plan = useMemo(() => {
    if (!bars?.length || !weekly) return null
    const w = weekly.periods.length - 1
    const pivots = (conf?.swings?.highs ?? []).map((i) => bars[i].h)
    return reclaimPlan({
      close: bars[bars.length - 1].c,
      weekly: { close: weekly.periods[w].c, zoneLow: weekly.raw.bravo.zoneLow[w], zoneHigh: weekly.raw.bravo.zoneHigh[w], upperBand: weekly.raw.bravo.upperBand[w] },
      pivots,
    })
  }, [bars, weekly, conf])
  // The universe-wide record of each combination (confluence_pool, nightly):
  // shown when this ticker has few cases of today's setup.
  const [pool, setPool] = useState(null)
  const todayKeys = [conf?.buy.today.now?.key, conf?.sell.today.now?.key].filter(Boolean).join('|')
  useEffect(() => {
    if (!todayKeys) { setPool(null); return undefined }
    let cancelled = false
    supabase.from('confluence_pool').select('side, combo, n, graded, at_turn, avg_3m, avg_6m, avg_12m, win_3m, win_6m, win_12m, tickers')
      .in('combo', todayKeys.split('|')).then(({ data }) => {
        if (cancelled) return
        const out = { buy: {}, sell: {} }
        for (const r of data ?? []) {
          out[r.side][r.combo] = {
            n: r.n, graded: r.graded, atTurn: r.at_turn == null ? null : Number(r.at_turn), tickers: r.tickers,
            horizons: [['3M', 'avg_3m', 'win_3m'], ['6M', 'avg_6m', 'win_6m'], ['12M', 'avg_12m', 'win_12m']]
              .map(([label, a, w]) => ({ label, avg: r[a] == null ? null : Number(r[a]), winRate: r[w] == null ? null : Number(r[w]) })),
          }
        }
        setPool(out)
      })
    return () => { cancelled = true }
  }, [todayKeys])
  // The chart's candles follow the suite timeframe (owner, 2026-10-03):
  // weekly / monthly draw those bars, with the indicator math run on them
  // and the suite on its own bars. The status card stays daily.
  const periodMode = suiteTf !== '1d' && !!suitePack
  const intraBars = intraday && intraData?.tf === candle && intraData.bars ? intraData.bars : null
  const chart = useMemo(() => {
    if (!model) return null
    if (intraBars) return { bars: intraBars, model: entryModel(intraBars, { params }), suite: null, tf: candle }
    if (!periodMode) return { bars, model, suite, tf: '1d' }
    const pbars = suitePack.periods.map(({ k, ...b }) => b)
    const pmodel = entryModel(pbars, { params })
    const psuite = suiteOnDays(pbars, suitePack.periods, suitePack.raw, suiteTf)
    // Daily bar → its period's index (for buy-zone backtest rows).
    const byKey = new Map(suitePack.periods.map((pp, pi) => [pp.k, pi]))
    return { bars: pbars, model: pmodel, suite: psuite, tf: suiteTf, periodOfDay: (i) => byKey.get(periodKey(bars[i].t, suiteTf)) ?? -1 }
  }, [periodMode, bars, model, suite, suitePack, suiteTf, params, intraBars, candle])
  const s = model?.status
  // Jumps: a daily bar (buy-zone rows) or a suite period (tiles, suite rows).
  const jumpDay = (i) => jumpTo(chart?.periodOfDay ? chart.periodOfDay(i) : i)
  const jumpPeriod = (pi) => jumpTo(periodMode || suiteTf === '1d' ? pi : suite?.closeDays?.[pi] ?? -1)
  // Sunset (FEATURES.signalSuite off): no Echo / Tango / Confluence panes,
  // no price layers.
  const paneItems = (periodMode || intraBars ? SUB_PANES.filter(([k]) => !DAILY_ONLY_PANES.has(k)) : SUB_PANES).filter(([k]) => SUITE || !SUITE_PANES.has(k))
  const shownPanes = SUITE ? panes : panes.filter((k) => !SUITE_PANES.has(k))
  const chartPanes = clean ? [] : shownPanes
  const shownLayers = [...(SUITE ? layers : []), ...(rejections ? ['rejections'] : []), ...(valueOn ? ['value'] : [])]
  const cbars = chart?.bars ?? bars
  // Drawing tools (owner, 2026-10-16), shared with the Charts price chart
  // per ticker on this device (cm:chart-tools:TICKER).
  const { tracking, isTracked, toggle } = useTracking()
  // An index (^VIX from the market card) is a chart only: no star, no
  // Leaders checks.
  const isIndex = ticker.startsWith('^')
  const [advanced] = useAdvanced()
  const toolsKey = `cm:chart-tools:${ticker}`
  const [tools, setTools] = useState({ ticker: null, pins: [], fib: false })
  const [picking, setPicking] = useState(false)
  useEffect(() => {
    const saved = loadJson(toolsKey)
    setTools({ ticker, pins: Array.isArray(saved?.pins) ? saved.pins.slice(0, 2) : [], fib: saved?.fib === true })
    setPicking(false)
  }, [ticker, toolsKey])
  const saveTools = (next) => { setTools(next); saveJson(toolsKey, { pins: next.pins, fib: next.fib }) }
  const placed = useMemo(() => (tools.ticker === ticker && cbars ? placePins(cbars, tools.pins) : null), [tools, ticker, cbars])
  const move = useMemo(() => measurePins(placed), [placed])
  const fib = useMemo(() => (tools.fib ? fibLevels(placed) : []), [tools.fib, placed])
  // Where a Fib level and a value level sit within 3% (utils/fibValue.js), drawn as
  // one bright line at the midpoint and listed under the chart.
  const valueShown = !isIndex && (valueOn || clean)
  const matches = useMemo(() => (valueShown ? fibValueMatches(fib, valueLines) : []), [valueShown, fib, valueLines])
  const chartValue = useMemo(() => (valueShown
    ? [...valueLines, ...matches.map((m) => ({ key: m.key, label: `${fibName(m.fib)} + ${m.value.label}`, price: m.price }))]
    : null), [valueShown, valueLines, matches])
  const chartLayers = clean ? (valueShown ? ['value'] : []) : shownLayers
  // "What these lines mean" (owner, 2026-12-04): one plain sentence per line on the chart.
  const helpCtx = useMemo(() => {
    const r = valueRatios(fundamentals)
    return { fps: r.fps, bvps: r.bvps, cps: r.cps, years: ownR?.years ?? null, grp: peerR?.grp ?? null, word: fundamentals?.kind === 'financial' ? 'book' : 'cash flow' }
  }, [fundamentals, ownR, peerR])
  const lastClose = bars?.[bars.length - 1]?.c ?? null
  const chartPins = useMemo(() => {
    if (placed) return placed
    if (tools.ticker === ticker && tools.pins.length === 1 && cbars) { const one = placePins(cbars, [tools.pins[0], tools.pins[0]]); return one ? [one[0]] : [] }
    return []
  }, [placed, tools, ticker, cbars])
  const offRange = tools.ticker === ticker && tools.pins.length === 2 && cbars && !placed
  const onPick = (pin) => {
    if (!pin || tools.ticker !== ticker) return
    let pins = tools.pins
    if (pins.length < 2) pins = [...pins, pin]
    else {
      const idx = cbars.findIndex((b) => b.t === pin.t)
      const nearer = placed && Math.abs(placed[0].i - idx) <= Math.abs(placed[1].i - idx) ? 0 : 1
      const ordered = placed ? [{ t: placed[0].t, p: placed[0].p }, { t: placed[1].t, p: placed[1].p }] : pins
      pins = ordered.map((x, k) => (k === nearer ? pin : x))
    }
    saveTools({ ...tools, pins })
    if (pins.length === 2 && tools.pins.length < 2) setPicking(false)
  }
  const stepTool = (k, dir) => { const next = stepPin(cbars, placed, k, dir); if (next) saveTools({ ...tools, pins: next }) }
  const last = cbars ? cbars[cbars.length - 1] : null
  const shown = hover != null && cbars ? cbars[hover] : last
  const prev = hover != null && cbars ? cbars[hover - 1] : cbars?.[cbars.length - 2]
  const dayChange = shown && prev ? shown.c / prev.c - 1 : null
  // Change over the selected range, to the bar under the finger (Robinhood's
  // header): from the range's first bar's close.
  const rangeBar = cbars?.length ? cbars[rangeStart(cbars, range.key)] : null
  const rangeChange = shown && rangeBar?.c > 0 ? shown.c / rangeBar.c - 1 : null
  const rangeLabel = range.key === 'Max' ? 'all time' : range.key === 'YTD' ? 'this year' : `past ${range.key}`

  // Back to a list lands on this stock's row (Charts reads it on a back navigation).
  useEffect(() => { try { sessionStorage.setItem('cm:return-ticker', ticker) } catch { /* storage off */ } }, [ticker])

  return (
    <div className="px-4 py-4 pb-24 max-w-md md:max-w-3xl mx-auto">
      <header className="flex items-center gap-2 mb-4">
        {/* Back returns to the page that opened the chart (Strong, Value, Breaking,
            Leader record, Portfolio…); opened from a link or a notification with no
            history in the app, it falls back to Charts (owner, 2026-10-28). */}
        <Link to="/charts" aria-label="Back"
          onClick={(e) => { if ((window.history.state?.idx ?? 0) > 0) { e.preventDefault(); navigate(-1) } }}
          className="min-h-[44px] min-w-[44px] -ml-2 flex items-center justify-center rounded-xl text-subtle hover:text-fg">
          <ArrowLeft size={18} />
        </Link>
        <div className="flex-1 min-w-0">
          <h1 className="text-lg font-semibold leading-tight">{ticker}</h1>
          {SUITE && bars?.length > 0 && <TripleChips daily={dailyTriple} weekly={weekly?.triple ?? (weeklyData?.error ? false : null)} />}
        </div>
        {!isIndex && <StarButton starred={isTracked(ticker)} onClick={() => toggle(ticker)} ticker={ticker} className="min-h-[44px] rounded-xl" />}
        <button type="button" onClick={() => setSearchOpen(true)} aria-label="Search tickers"
          className="min-h-[44px] px-3 inline-flex items-center gap-2 rounded-xl bg-card border border-border text-sm text-subtle hover:text-fg transition">
          <Search size={15} aria-hidden /> Search
        </button>
      </header>

      {data === null ? (
        <div className="space-y-4" aria-busy="true">
          <div className="h-44 rounded-2xl bg-card border border-border animate-pulse" />
          <div className="h-[520px] rounded-2xl bg-card border border-border animate-pulse" />
        </div>
      ) : data.error || !model ? (
        <section className="bg-card border border-border rounded-2xl p-5">
          <h2 className="text-sm font-semibold mb-1">Couldn't load {ticker}</h2>
          <p className="text-sm text-subtle">Prices for this ticker aren't available right now. Try another one.</p>
        </section>
      ) : (
        <div className="md:grid md:grid-cols-[1fr_280px] md:gap-x-5 md:items-start">
          <div className="min-w-0 md:order-1">
            {/* A Stopped-believing stock (scanned pre-revenue name) shows the loser rules, not the
                Leaders rule it can't meet (owner, 2026-11-14). Nothing until the row has loaded. */}
            {/* Value levels lead (owner, 2026-12-04: "that card needs to be prioritized"). */}
            {!isIndex && <ValueLevels f={fundamentals} close={bars[bars.length - 1]?.c ?? null} low={low52} own={ownR} peers={peerR} />}
            {!SUITE && !isIndex && riskRows !== undefined && (!fromValue || scanned) && (scanned
              ? <LoserPanel row={riskRows[ticker]} bars={bars} owner={!!profile?.is_admin} />
              : <LeaderPanel traits={leaderNow} close={bars[bars.length - 1]?.c} asOf={bars[bars.length - 1]?.t} spyLoading={spyBars === null} advanced={advanced} quality={quality} />)}
            {!isIndex && !scanned && riskRows?.[ticker] && <RiskFactList row={riskRows[ticker]} />}
            {!isIndex && !SUITE && <MilestoneLedger ticker={ticker} compact cashLine={cashLine(riskRows?.[ticker] ?? null)} />}
            {SUITE && <StatusPanel s={s} model={model} params={params} suite={suite} dailySuite={dailySuite} confirmDays={confirmDays} tfLabel={SUITE_TIMEFRAMES[suiteTf].label.toLowerCase()} conf={conf} pool={pool} trend={trend} metrics={data?.metrics ?? null} />}
            {SUITE && <SuitePanel pack={suitePack} failed={suiteData?.error && suiteData.tf === suiteTf} tf={suiteTf} holdings={holdings} onJump={jumpPeriod} onOpenPane={setExpanded}
              buyZone={!!s?.cond?.all} />}
            {SUITE && <PlanCard plan={plan} loading={weeklyData === null} failed={!!weeklyData?.error} trend={trend} />}
            {SUITE && <EventStatsCard ticker={ticker} daily={dailyTriple} onJumpDay={jumpDay} />}
          </div>

          {/* Chart */}
          <div className="min-w-0 md:order-3 md:col-span-2">
            <section ref={chartBox} className="bg-card border border-border rounded-2xl mb-4 overflow-hidden scroll-mt-4">
              <div className="px-5 pt-4 pb-2 flex items-end gap-3">
                <div className="flex-1 min-w-0">
                  <div className="flex items-baseline gap-2">
                    <span className="text-2xl font-semibold font-mono-tab leading-none">{money(shown?.c)}</span>
                    {live && hover == null && (
                      <span className="inline-flex items-center gap-1 text-[11px] text-green-400">
                        <span className="h-1.5 w-1.5 rounded-full bg-green-400 animate-pulse" aria-hidden />
                        Live · {new Date(live.at * 1000).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' })} ET
                      </span>
                    )}
                  </div>
                  {rangeChange != null && (
                    <div className={clsx('mt-1 text-sm font-semibold font-mono-tab', rangeChange < 0 ? 'text-rose-300' : 'text-green-400')}>
                      {signed(rangeChange * 100, 2)} <span className="font-normal text-muted">{hover != null ? `since ${day(rangeBar.t)}` : rangeLabel}</span>
                    </div>
                  )}
                  <div className="mt-0.5 text-[11px] text-muted font-mono-tab">
                    {shown && day(shown.t)}
                    {dayChange != null && (
                      <span className={clsx('ml-2', dayChange < 0 ? 'text-rose-300' : 'text-green-400')}>{signed(dayChange * 100, 2)} {intraBars ? 'bar' : periodMode ? (suiteTf === '1wk' ? 'week' : 'month') : 'day'}</span>
                    )}
                  </div>
                </div>
                {SUITE && hover != null && !periodMode && model.cond[hover] && (
                  <div className="text-right text-[11px] font-mono-tab">
                    <div className="text-muted">Conditions</div>
                    <div className={model.cond[hover].all ? 'text-green-400 font-semibold' : 'text-subtle'}>
                      {countMet(model.cond[hover])} of 5{model.cond[hover].all ? ' · Buy' : ''}
                    </div>
                  </div>
                )}
              </div>
              <EntryChart bars={chart.bars} model={chart.model} suite={chart.suite} conf={periodMode || !SUITE ? null : conf} tf={chart.tf} suiteLabel={intraBars ? CANDLES.find(([k]) => k === candle)[1] : SUITE_TIMEFRAMES[suiteTf].label} panes={chartPanes} layers={chartLayers} plain={!SUITE} range={range} style={chartStyle} pins={chartPins} fib={fib} picking={picking} onPick={onPick} onHover={setHover} onExpand={setExpanded} jump={jump} priceFooter={controlsRow} valueLevels={chartValue} clean={clean} />
              {/* Range + interval, a row right under the chart (owner,
                  2026-10-16: "how TradingView has the date range and interval
                  toggle a row below the chart"). */}
              <div className="px-5">
                {intraday && !intraBars && (
                  <div className="pb-2 text-[11px] text-muted" aria-live="polite">
                    {intraData?.error ? `Couldn't load ${CANDLES.find(([k]) => k === candle)[1]} candles — showing daily.` : 'Loading intraday candles…'}
                  </div>
                )}
                {!intraday && suiteTf !== '1d' && !periodMode && (
                  <div className="pb-2 text-[11px] text-muted" aria-live="polite">
                    {suiteData?.error && suiteData.tf === suiteTf
                      ? `Couldn't load ${SUITE_TIMEFRAMES[suiteTf].label.toLowerCase()} bars — showing daily candles.`
                      : `Loading ${SUITE_TIMEFRAMES[suiteTf].label.toLowerCase()} candles…`}
                  </div>
                )}
              </div>
              <div className="pt-2" />
              {/* Drawing tools: Measure (two pins), Fibonacci, Auto swing. */}
              <div className="px-3 pb-2 flex items-center gap-1">
                <ToolButton active={picking} onClick={() => setPicking((v) => !v)} label="Measure" />
                <ToolButton active={tools.fib} onClick={() => saveTools({ ...tools, ticker, fib: !tools.fib })} label="Fibonacci" disabled={!placed} />
                <ToolButton onClick={() => { const a = cbars && autoSwing(cbars.slice(rangeStart(cbars, range.key))); if (a) { saveTools({ ...tools, ticker, pins: a, fib: true }); setPicking(false) } }} label="Auto" icon={Sparkles} disabled={!cbars} />
                <span className="flex-1" />
                {(tools.pins.length > 0 || tools.fib) && (
                  <button type="button" onClick={() => { saveTools({ ticker, pins: [], fib: false }); setPicking(false) }} aria-label="Clear drawings"
                    className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-md text-muted hover:text-fg"><X size={14} /></button>
                )}
              </div>
              {(picking || move || offRange) && (
                <div className="px-5 pb-3 text-xs">
                  {move ? (
                    <div className="rounded-xl bg-bg-elev px-4 py-3">
                      <div className="flex items-start gap-3">
                        <div className={clsx('flex-1 min-w-0 font-mono-tab', move.change < 0 ? 'text-rose-300' : 'text-green-400')}>
                          <span className="text-lg font-semibold">{move.change >= 0 ? '+' : '−'}{Math.abs(move.pct * 100).toFixed(2)}%</span>
                          <span className="ml-2 text-sm">{move.change >= 0 ? '+' : '−'}{money(Math.abs(move.change))}</span>
                        </div>
                        <div className="text-right shrink-0">
                          <div className="text-sm text-fg">{move.candles} {move.candles === 1 ? 'candle' : 'candles'}</div>
                          {move.days > 0 && <div className="text-[11px] text-muted">{move.days} calendar {move.days === 1 ? 'day' : 'days'}</div>}
                        </div>
                      </div>
                      <div className="mt-3 pt-3 border-t border-hairline grid grid-cols-[1fr_auto_1fr] items-center gap-2">
                        <PinCell letter="A" label="From" date={day(move.from.t)} price={money(move.from.p)} onStep={(dir) => stepTool(0, dir)} canBack={!!stepPin(cbars, placed, 0, -1)} canFwd={!!stepPin(cbars, placed, 0, 1)} />
                        <span className="text-muted text-sm" aria-hidden>→</span>
                        <PinCell letter="B" label="To" date={day(move.to.t)} price={money(move.to.p)} onStep={(dir) => stepTool(1, dir)} canBack={!!stepPin(cbars, placed, 1, -1)} canFwd={!!stepPin(cbars, placed, 1, 1)} />
                      </div>
                    </div>
                  ) : offRange ? (
                    <span className="text-muted">Your pins are outside these candles.</span>
                  ) : (
                    <span className="text-muted">Tap a candle for point {tools.pins.length === 0 ? 'A' : 'B'}. It snaps to the high or low.</span>
                  )}
                </div>
              )}
              {fib.length > 0 && (
                <div className="px-5 pb-3 space-y-3 text-xs">
                  {[['retracement', 'Pullback from B toward A'], ['extension', 'Targets past B']].map(([kind, title]) => (
                    <div key={kind}>
                      <div className="text-[11px] text-muted mb-1">{title}</div>
                      <div className="grid grid-cols-2 gap-x-4 gap-y-1 font-mono-tab">
                        {fib.filter((l) => l.kind === kind).map((l) => (
                          <div key={`${l.kind}-${l.ratio}`} className="flex items-baseline gap-2">
                            <span className={clsx('w-16', l.kind === 'extension' ? (l.up ? 'text-green-400' : 'text-rose-300') : l.ratio === 0.5 || l.ratio === 0.618 ? 'text-amber-300' : 'text-muted')}>
                              {l.label}{l.ratio === 0 && l.kind === 'retracement' ? ' · B' : l.ratio === 1 ? ' · A' : ''}
                            </span>
                            <span className="text-subtle">{money(l.price)}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              )}
              {matches.length > 0 && (
                <div className="px-5 pb-3 text-xs">
                  <div className="text-[11px] text-muted mb-1">Lines up with a value level · within 3%</div>
                  <div className="space-y-1 font-mono-tab">
                    {matches.map((m) => (
                      <div key={m.key} className="flex items-baseline justify-between gap-3">
                        <span className="text-amber-200">{fibName(m.fib)} {money(m.fib.price)} · {m.value.label} {money(m.value.price)}</span>
                        <span className="text-muted shrink-0">{(m.gap * 100).toFixed(1)}% apart</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
              {/* What's drawn: indicator panels, then layers on the price chart. */}
              <div className="px-5 pb-3 space-y-3">
                <ToggleGroup label="View" items={[['clean', 'Fib + value only']]} isOn={() => clean} onToggle={toggleClean} />
                {clean && !fib.length && <div className="text-xs text-muted -mt-1">Turn on Fibonacci (or tap Auto) to draw its levels with the value lines.</div>}
                {!clean && <ToggleGroup label="Panels" items={paneItems} isOn={(k) => panes.includes(k)} onToggle={togglePane} />}
                {!clean && <ToggleGroup label="On price" items={[['rejections', 'Rejection levels'], ...(isIndex ? [] : [['value', 'Value levels']]), ...(SUITE ? LAYERS : [])]} isOn={(k) => (k === 'rejections' ? rejections : k === 'value' ? valueOn : layers.includes(k))} onToggle={(k) => (k === 'rejections' ? toggleRejections() : k === 'value' ? toggleValue() : toggleLayer(k))} />}
                {valueShown && chartValue?.length > 0 && <ValueLinesHelp lines={chartValue} close={lastClose} ctx={helpCtx} />}
              </div>
              <div className="px-5 py-3 border-t border-hairline flex flex-wrap gap-x-4 gap-y-1.5 text-[11px] text-muted">
                {SUITE && !periodMode && <Key className="text-green-400" glyph="▲">Buy signal</Key>}
                {SUITE && !periodMode && <Key className="text-green-400/50" glyph="●">MACD confirms</Key>}
                <Key className="text-amber-300" glyph="●">Golden cross</Key>
                {rejections && <Key className="text-rose-300" glyph="—">Ceiling: rejected from below</Key>}
                {rejections && <Key className="text-green-400" glyph="—">Floor: rejected from above</Key>}
                {valueOn && !isIndex && <Key className="text-amber-300" glyph="┄">Value level: cash flow, book value, 52-week low, cash per share</Key>}
                {matches.length > 0 && <Key className="text-amber-200" glyph="━">Fib and value level within 3%</Key>}
                {valueOn && !isIndex && (ownR || peerR) && <Key className="text-amber-200" glyph="┈">5-yr cheapest / typical / priciest, peers' typical</Key>}
                <Key className="text-rose-300" glyph="●">Death cross</Key>
                {SUITE && !periodMode && <Key glyph={<span className="inline-block w-3 h-2.5 rounded-sm bg-green-400/15 align-middle" />}>Buy zone</Key>}
                {shownLayers.includes('hardening') && <Key className="text-amber-300" glyph="▲">Hardening bull</Key>}
                {shownLayers.includes('hardening') && <Key className="text-rose-300" glyph="▼">Hardening bear</Key>}
                {shownLayers.includes('triple') && <Key className="text-suite-bull" glyph="◆">Triple bull (3)</Key>}
                {shownLayers.includes('triple') && <Key className="text-suite-bear" glyph="◆">Triple bear (3) · band through every pane</Key>}
                {shownLayers.includes('zone') && <Key glyph={<span className="inline-block w-3 h-2.5 rounded-sm bg-suite-bull/20 border border-suite-bull/50 align-middle" />}>Reclaim zone (Bravo basis ± ½ ATR)</Key>}
                {shownLayers.includes('bravoSignals') && <Key className="text-suite-bull" glyph="◆">Bravo bull</Key>}
                {shownLayers.includes('bravoSignals') && <Key className="text-suite-bear" glyph="◆">Bravo bear</Key>}
                {shownLayers.includes('exits') && <Key className="text-suite-bear" glyph="◇">Exit (E Echo · T Tango · B Bravo)</Key>}
                {!periodMode && shownLayers.includes('swings') && <Key className="text-confluence" glyph="●">Swing low (hindsight)</Key>}
                {(shownPanes.includes('echo') || shownPanes.includes('tango')) && <Key className="text-suite-bull" glyph="◆">Echo / Tango bull</Key>}
                {(shownPanes.includes('echo') || shownPanes.includes('tango')) && <Key className="text-suite-bear" glyph="◆">Echo / Tango bear</Key>}
              </div>
            </section>
          </div>

          {SUITE && (
            <div className="min-w-0 md:order-2">
              <Thresholds draft={draft} setField={setField} reset={resetParams} isDefault={isDefault} />
            </div>
          )}

          {SUITE && (
            <div className="min-w-0 md:order-4 md:col-span-2">
              <Backtest model={model} suite={suite} pack={suitePack} conf={conf} confirmDays={confirmDays} onJumpDay={jumpDay} onJumpPeriod={jumpPeriod} />
            </div>
          )}

          {SUITE && (
            <div className="min-w-0 md:order-5 md:col-span-2">
              <ReplayCard bars={bars} model={model} suite={dailySuite} onJumpDay={jumpDay} />
            </div>
          )}
        </div>
      )}

      {expanded && chart && (
        <FullPane title={`${ticker} · ${paneTitle(expanded, chart.tf)}`} onClose={() => setExpanded(null)} footer={controlsRow}
          extra={valueShown && chartValue?.length > 0 ? <ValueLinesHelp lines={chartValue} close={lastClose} ctx={helpCtx} z="z-[80]" label="Lines" /> : null}>
          {(h) => <EntryChart bars={chart.bars} model={chart.model} suite={chart.suite} conf={periodMode || !SUITE ? null : conf} tf={chart.tf} suiteLabel={intraBars ? CANDLES.find(([k]) => k === candle)[1] : SUITE_TIMEFRAMES[suiteTf].label} panes={chartPanes} layers={chartLayers} plain={!SUITE} range={range} style={chartStyle} pins={chartPins} fib={fib} focus={expanded} fill={h} valueLevels={chartValue} clean={clean} />}
        </FullPane>
      )}

      <TickerDrawer
        open={searchOpen}
        onClose={() => setSearchOpen(false)}
        curated={CHART_TICKERS}
        watchlist={tracking ?? []}
        gatedSet={NO_GATES}
        selected={ticker}
        onSelect={(sym) => { setSearchOpen(false); navigate(`/charts/entry/${encodeURIComponent(sym)}`, { replace: true }) }}
        allowCustom
        feedLabels={false}
      />
    </div>
  )
}
const NO_GATES = new Set()

// A labelled row of on / off chips. On: violet tint + check. Off: neutral + plus.
function ToggleGroup({ label, items, isOn, onToggle }) {
  return (
    <div role="group" aria-label={label}>
      <div className="text-[11px] uppercase tracking-[0.12em] text-muted font-semibold mb-1.5">{label}</div>
      <div className="flex flex-wrap gap-1.5">
        {items.map(([k, name]) => {
          const on = isOn(k)
          return (
            <button key={k} type="button" onClick={() => onToggle(k)} aria-pressed={on}
              className={clsx('min-h-[34px] pl-2 pr-2.5 rounded-full text-xs font-semibold border inline-flex items-center gap-1 transition',
                on ? 'bg-violet-400/12 border-violet-400/45 text-violet-200 hover:bg-violet-400/18'
                  : 'bg-transparent border-border text-subtle hover:text-fg hover:border-border-hover')}>
              {on ? <Check size={12} strokeWidth={3} aria-hidden /> : <Plus size={12} strokeWidth={2.5} aria-hidden />}
              {name}
            </button>
          )
        })}
      </div>
    </div>
  )
}

// One pane full screen. Esc or X closes; the page doesn't scroll behind it.
// A pane alone, full screen. Rendered through a portal on <body>: the
// page scrolls inside <main class="overflow-y-auto">, and on iOS a
// position: fixed layer inside a scrolled overflow container gets its
// touches read as scrolls of that container and its hit-testing offset
// (owner, 2026-10-05: "can't pan or pinch, can't close"). The portal takes
// it out of <main>; touch-action: none hands every touch to the chart; the
// real scroller is locked while it is open.
function FullPane({ title, onClose, children, footer = null, extra = null }) {
  const body = useRef(null)
  const close = useRef(onClose)
  close.current = onClose
  const [h, setH] = useState(null)
  useEffect(() => {
    const scroller = document.querySelector('main')
    const prevBody = document.body.style.overflow
    const prevMain = scroller?.style.overflow ?? ''
    document.body.style.overflow = 'hidden'
    if (scroller) scroller.style.overflow = 'hidden'
    const key = (e) => { if (e.key === 'Escape') close.current() }
    window.addEventListener('keydown', key)
    const measure = () => setH(body.current?.clientHeight || null)
    const ro = new ResizeObserver(measure)
    if (body.current) ro.observe(body.current)
    measure()
    return () => { document.body.style.overflow = prevBody; if (scroller) scroller.style.overflow = prevMain; window.removeEventListener('keydown', key); ro.disconnect() }
  }, [])
  return createPortal(
    <div className="fixed inset-0 z-[70] bg-bg flex flex-col overscroll-contain" role="dialog" aria-modal="true" aria-label={title}
      style={{ paddingTop: 'env(safe-area-inset-top)', paddingBottom: 'env(safe-area-inset-bottom)', touchAction: 'none' }}>
      <div className="flex items-center gap-2 px-4 py-2 border-b border-hairline">
        <h2 className="flex-1 min-w-0 truncate text-sm font-semibold text-violet-300">{title}</h2>
        {extra}
        <button type="button" onClick={onClose} aria-label="Close"
          className="min-h-[44px] min-w-[44px] -mr-2 flex items-center justify-center rounded-xl text-subtle hover:text-fg">
          <X size={18} />
        </button>
      </div>
      <div ref={body} className="flex-1 min-h-0">{h ? children(h) : null}</div>
      {footer}
    </div>,
    document.body,
  )
}

const countMet = (c) => ['band', 'rising', 'trend', 'rsi', 'iv'].filter((k) => c[k]).length

function Key({ glyph, className, children }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className={clsx('text-[10px] leading-none', className)} aria-hidden>{glyph}</span>{children}
    </span>
  )
}

// Tastytrade market metrics (owner, 2026-10-06; market_metrics, nightly):
// the broker's IV rank / percentile, IV vs 30-day HV, next earnings and
// liquidity — context under the conditions, not a condition.
function MetricsRow({ m }) {
  const pct = (x) => (x == null ? null : `${Number(x).toFixed(0)}`)
  const ivs = m.iv != null ? `${(m.iv * 100).toFixed(0)}%` : null
  const hv = m.hv_30 != null ? `${(m.hv_30 * 100).toFixed(0)}%` : null
  const earn = m.earnings_date ? new Date(`${m.earnings_date}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : null
  const parts = [
    m.iv_rank != null && `IV Rank ${pct(m.iv_rank)}`,
    m.iv_percentile != null && `IV %ile ${pct(m.iv_percentile)}`,
    ivs && hv && `IV ${ivs} vs HV30 ${hv}`,
    earn && `Earnings ${earn}${m.earnings_time === 'BTO' ? ' pre-mkt' : m.earnings_time === 'AMC' ? ' after close' : ''}`,
    m.liquidity_rating != null && `Liquidity ${m.liquidity_rating}/4`,
  ].filter(Boolean)
  if (!parts.length) return null
  const when = m.updated_at ? new Date(m.updated_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : ''
  return (
    <li className="px-5 py-2.5 min-h-[48px] flex items-center gap-3">
      <span className="shrink-0 h-6 w-6 rounded-full flex items-center justify-center border border-dashed border-border text-muted text-[10px]" aria-hidden>tt</span>
      <span className="flex-1 min-w-0 text-xs text-subtle leading-snug font-mono-tab">{parts.join(' · ')}</span>
      <span className="shrink-0 text-[11px] text-muted">Tastytrade{when ? ` · ${when}` : ''}</span>
    </li>
  )
}

function StatusPanel({ s, model, params, suite, dailySuite, confirmDays, tfLabel, conf, pool, trend = null, metrics = null }) {
  // Momentum beside the verdict (owner, 2026-10-04): a YES next to a Bravo
  // bear is an early entry (the dip is still in progress), not a contradiction.
  const momentumUp = dailySuite?.bravo?.regime?.[dailySuite.bravo.regime.length - 1] === 1
  const c = s.cond
  const yes = c.all
  const met = countMet(c)
  const lastConfirm = model.macdUp.length ? model.macdUp[model.macdUp.length - 1] : null
  const lastIdx = model.closes.length - 1
  const macdAgo = lastConfirm == null ? null : lastIdx - lastConfirm
  const lastTrade = model.trades[model.trades.length - 1]
  const onChart = suite?.bulls.filter((b) => b.i >= 0) ?? []
  const hBull = onChart[onChart.length - 1] ?? null
  const hAgo = hBull ? lastIdx - hBull.i : null
  const hOk = hAgo != null && hAgo <= confirmDays
  // What each unmet condition still needs (next entry).
  // Hidden until the row's gold (i) is tapped (owner, 2026-10-03).
  const gaps = entryGaps(model) ?? {}
  const [shown, setShown] = useState(() => new Set())
  const toggle = (k) => setShown((prev) => {
    const next = new Set(prev)
    if (next.has(k)) next.delete(k)
    else next.add(k)
    return next
  })
  const rows = [
    {
      key: 'band', ok: c.band, label: `Within ±${params.bandPct}% of the 200-day`,
      value: signed(s.dist), sub: `200-day ${money(s.sma200)}`,
    },
    {
      key: 'rising', ok: c.rising, label: '200-day rising',
      value: s.slope200 == null ? '—' : `${s.slope200 >= 0 ? '+' : '−'}${money(Math.abs(s.slope200))}`, sub: 'over 20 days',
    },
    {
      key: 'trend', ok: c.trend, label: '50-day above 200-day',
      value: money(s.sma50), sub: s.sma50 && s.sma200 ? `${signed((s.sma50 / s.sma200 - 1) * 100)} vs 200` : '',
    },
    {
      key: 'rsi', ok: c.rsi, label: `RSI dipped below ${params.rsiLevel}, now rising`,
      value: s.rsi == null ? '—' : `${s.rsiPrev?.toFixed(1) ?? '—'} → ${s.rsi.toFixed(1)}`,
      sub: Number.isFinite(s.rsiMinLookback) ? `low ${s.rsiMinLookback.toFixed(1)} in ${params.lookback}d` : '',
    },
    {
      key: 'iv', ok: c.iv, label: `IV Rank below ${params.ivRankMax}`,
      value: s.ivRank == null ? '—' : s.ivRank.toFixed(0),
      sub: model.ivSource === 'iv' ? (s.iv ? `IV ${(s.iv * 100).toFixed(1)}%` : '') : 'HV rank stand-in',
    },
  ]
  return (
    <section className={clsx('relative rounded-2xl border mb-4 overflow-hidden',
      yes ? 'border-green-400/40 bg-card' : 'border-border bg-card')}>
      {yes && <div className="absolute inset-x-0 top-0 h-24 bg-gradient-to-b from-green-400/12 to-transparent pointer-events-none" aria-hidden />}
      <div className="relative px-5 pt-5 pb-4 flex items-center gap-4">
        <div className="flex-1 min-w-0">
          <div className="text-[11px] uppercase tracking-[0.14em] text-muted font-semibold">Buy zone · {day(s.t)}</div>
          {trend && (
            <span className={clsx('mt-1.5 inline-flex items-center gap-1.5 text-[11px] font-semibold px-2 py-0.5 rounded-md border',
              trend.pass ? 'text-green-400 border-green-400/40 bg-green-400/10' : 'text-amber-300 border-amber-400/40 bg-amber-400/10')}
              title={trend.why}>
              {trend.label}
            </span>
          )}
          <div className={clsx('mt-1 text-3xl font-bold tracking-tight', yes ? 'text-green-400' : 'text-fg')}>
            {yes ? 'YES' : 'NO'}
          </div>
          <div className="text-xs text-subtle mt-0.5">
            {yes ? 'Every condition is met today.' : `${met} of 5 conditions met.`}
            {lastTrade && !yes && <span className="text-muted"> Last signal {day(lastTrade.t)}.</span>}
          </div>
          {yes && dailySuite && (
            <div className={clsx('text-xs mt-1.5', momentumUp ? 'text-green-400' : 'text-amber-400')}>
              {momentumUp
                ? 'Momentum is rising — a confirmed entry.'
                : 'Momentum is falling (price below its short-term trend line). The rule enters now; a cautious entry waits for it to rise.'}
            </div>
          )}
          {!yes && s.sma200 && (
            <div className="text-xs mt-1.5 text-subtle">
              Entry price zone <span className="font-mono-tab text-fg">{money(s.sma200 * (1 - params.bandPct / 100))}–{money(s.sma200 * (1 + params.bandPct / 100))}</span>
            </div>
          )}
        </div>
        <Meter met={met} yes={yes} />
      </div>
      {conf && <ConfluenceLine conf={conf} pool={pool} />}
      <ul className="relative border-t border-hairline divide-y divide-hairline">
        {rows.map((r) => (
          <li key={r.label} className="px-5 py-2.5 flex items-center gap-3 min-h-[52px]">
            <span className={clsx('shrink-0 h-6 w-6 rounded-full flex items-center justify-center',
              r.ok ? 'bg-green-400/15 text-green-400' : 'bg-red-400/12 text-rose-300')}
              aria-label={r.ok ? 'Met' : 'Not met'}>
              {r.ok ? <Check size={14} strokeWidth={3} /> : <X size={13} strokeWidth={3} />}
            </span>
            <span className="flex-1 min-w-0">
              <span className="block text-sm text-fg leading-snug">
                {r.label}
                {!r.ok && gaps[r.key]?.need && (
                  <button type="button" onClick={() => toggle(r.key)}
                    aria-expanded={shown.has(r.key)} aria-label="What it needs"
                    className="inline-flex align-middle -my-3 ml-0.5 p-3 -mr-3 text-amber-300 hover:text-amber-200">
                    <Info size={15} strokeWidth={2.25} />
                  </button>
                )}
              </span>
              {!r.ok && shown.has(r.key) && gaps[r.key]?.need && <span className="block text-xs text-amber-300/90 mt-0.5 leading-snug">{gaps[r.key].need}</span>}
            </span>
            <span className="text-right shrink-0">
              <span className="block text-sm font-mono-tab text-fg">{r.value}</span>
              {r.sub && <span className="block text-[11px] text-muted font-mono-tab">{r.sub}</span>}
            </span>
          </li>
        ))}
        <li className="px-5 py-2.5 flex items-center gap-3 min-h-[48px]">
          <span className={clsx('shrink-0 h-6 w-6 rounded-full flex items-center justify-center border border-dashed',
            macdAgo != null && macdAgo <= params.macdWindow ? 'border-green-400/60 text-green-400' : 'border-border text-muted')} aria-hidden>
            {macdAgo != null && macdAgo <= params.macdWindow ? <Check size={12} strokeWidth={3} /> : <span className="text-[10px]">—</span>}
          </span>
          <span className="flex-1 min-w-0 text-sm text-subtle leading-snug">
            MACD confirmation <span className="text-muted">(optional)</span>
          </span>
          <span className="text-right shrink-0 text-[11px] text-muted font-mono-tab">
            {macdAgo == null ? 'no cross' : macdAgo === 0 ? 'crossed up today' : `crossed up ${macdAgo}d ago`}
          </span>
        </li>
        {metrics && <MetricsRow m={metrics} />}
        {suite && FEATURES.hardening && (
          <li className="px-5 py-2.5 flex items-center gap-3 min-h-[48px]">
            <span className={clsx('shrink-0 h-6 w-6 rounded-full flex items-center justify-center border border-dashed',
              hOk ? 'border-amber-400/60 text-amber-300' : 'border-border text-muted')} aria-hidden>
              {hOk ? <Check size={12} strokeWidth={3} /> : <span className="text-[10px]">—</span>}
            </span>
            <span className="flex-1 min-w-0 text-sm text-subtle leading-snug">
              Hardening confirmation <span className="text-muted">({tfLabel}, optional)</span>
            </span>
            <span className="text-right shrink-0 text-[11px] text-muted font-mono-tab">
              {!hBull ? 'no bull signal' : hOk ? `${'★'.repeat(hBull.stars)} ${hAgo === 0 ? 'today' : `${hAgo}d ago`}` : `none in ${confirmDays}d`}
            </span>
          </li>
        )}
      </ul>
    </section>
  )
}

// Triple ◆ status on daily and weekly bars, under the ticker (owner,
// 2026-10-05): "Daily · Triple bull 3d ago" / "Weekly · none".
function TripleChips({ daily, weekly }) {
  const chip = (label, st, unit) => {
    if (st === null) return <span key={label} className="text-[11px] text-muted">{label} · loading…</span>
    if (st === false) return <span key={label} className="text-[11px] text-muted">{label} · no weekly bars</span>
    const last = [st.lastBull && { ...st.lastBull, side: 'bull' }, st.lastBear && { ...st.lastBear, side: 'bear' }].filter(Boolean).sort((a, b) => a.barsAgo - b.barsAgo)[0]
    if (!last) return <span key={label} className="text-[11px] text-muted">{label} · no Triple yet</span>
    const ago = last.barsAgo === 0 ? `this ${unit}` : last.barsAgo === 1 ? `last ${unit}` : `${last.barsAgo} ${unit}s ago`
    const fresh = last.barsAgo <= (unit === 'day' ? 10 : 4)
    return (
      <span key={label} className={clsx('inline-flex items-center gap-1 text-[11px] font-semibold', last.side === 'bull' ? 'text-suite-bull' : 'text-suite-bear', !fresh && 'opacity-70')}>
        <span aria-hidden>◆</span>{label} · Triple {last.side} {ago}
      </span>
    )
  }
  return (
    <div className="mt-0.5 flex flex-wrap gap-x-3 gap-y-0.5 font-mono-tab">
      {chip('Daily', daily, 'day')}
      {chip('Weekly', weekly, 'week')}
    </div>
  )
}

// The reclaim plan (owner, 2026-10-05), computed from the weekly reclaim
// zone (Bravo basis ± ½ ATR): trigger = a weekly close above the zone high,
// invalidation = a weekly close below the zone low, targets = the next
// upper band and the prior swing highs above price, with % to each and
// reward : risk. Auto-generated, read-only — not a rule the app trades on.
function PlanCard({ plan, loading, failed, trend }) {
  if (loading) return <section className="bg-card border border-border rounded-2xl mb-4 h-40 animate-pulse" aria-busy="true" />
  if (failed || !plan) {
    return (
      <section className="bg-card border border-border rounded-2xl mb-4 px-5 py-4">
        <h2 className="text-sm font-semibold">Plan</h2>
        <p className="text-xs text-subtle mt-1">{failed ? 'Weekly bars aren\'t available for this ticker, so there is no zone to plan around.' : 'Not enough weekly history to draw the reclaim zone yet.'}</p>
      </section>
    )
  }
  const pos = plan.position
  const far = pos === 'above' && plan.risk != null && plan.risk > 0.15
  const posText = pos === 'above'
    ? (far ? `Price is ${Math.round(plan.risk * 100)}% above the reclaim zone — this plan applies on a pullback into it.` : 'Price is above the reclaim zone.')
    : pos === 'below' ? 'Price is below the reclaim zone — the trigger is the reclaim.' : 'Price is inside the reclaim zone.'
  const row = (label, value, sub, tone = 'text-fg') => (
    <li key={label} className="px-5 py-2.5 flex items-center gap-3 min-h-[48px]">
      <span className="flex-1 min-w-0">
        <span className="block text-sm text-fg leading-snug">{label}</span>
        {sub && <span className="block text-[11px] text-muted mt-0.5 leading-snug">{sub}</span>}
      </span>
      <span className={clsx('text-right shrink-0 text-sm font-mono-tab', tone)}>{value}</span>
    </li>
  )
  return (
    <section className="bg-card border border-border rounded-2xl mb-4 overflow-hidden">
      <div className="px-5 pt-5 pb-3">
        <div className="flex items-center gap-2">
          <h2 className="flex-1 text-sm font-semibold">Plan <span className="text-muted font-normal">· weekly reclaim zone</span></h2>
          {trend && <span className={clsx('text-[11px] font-semibold', trend.pass ? 'text-green-400' : 'text-amber-300')}>{trend.pass ? 'Trend pullback' : 'Higher risk'}</span>}
        </div>
        <p className="text-xs text-subtle mt-1">{posText} Zone <span className="font-mono-tab text-fg">{money(plan.invalidation.level)}–{money(plan.trigger.level)}</span>.</p>
      </div>
      <ul className="border-t border-hairline divide-y divide-hairline">
        {row('Trigger · weekly close above', plan.trigger.met ? money(plan.trigger.level) : `${money(plan.trigger.level)} · ${signed(plan.trigger.pct * 100)}`,
          plan.trigger.met ? `Met — ${Math.abs(Math.round(plan.trigger.pct * 100))}% below price.` : 'Not met yet.', plan.trigger.met ? 'text-green-400' : 'text-fg')}
        {row('Invalidation · weekly close below', money(plan.invalidation.level),
          plan.invalidation.hit ? 'Hit — last weekly close is below the zone.' : plan.risk != null ? `${(plan.risk * 100).toFixed(1)}% below price — the risk every target is measured against.` : 'Price is already below the zone.', plan.invalidation.hit ? 'text-rose-300' : 'text-fg')}
        {plan.targets.length === 0 && row('Targets', '—', 'No upper band or prior pivot above price.')}
        {plan.targets.map((t) => row(`Target · ${t.label}`, `${money(t.level)} · ${signed(t.pct * 100)}`,
          t.rr != null ? `Reward : risk ${t.rr.toFixed(1)} : 1` : 'No risk to measure against (price below the zone).', 'text-green-400'))}
      </ul>
      <p className="px-5 py-3 border-t border-hairline text-[11px] text-muted leading-snug">Generated from the chart, not a recommendation. The Triple event and this plan are under test and don't change any live rule.</p>
    </section>
  )
}

// Past Triple events on this ticker and across the universe, from
// replay_trades (the latest universe run with rule = 'triple'): count, hit
// rate, median 3 / 6 / 12-month stock return vs the random-entry control.
function EventStatsCard({ ticker, daily, onJumpDay }) {
  const [stats, setStats] = useState(null)
  useEffect(() => {
    let cancelled = false
    setStats(null)
    supabase.rpc('replay_event_stats', { p_rule: 'triple', p_ticker: ticker }).then(({ data, error }) => {
      if (cancelled) return
      setStats(error ? { error: true } : data ?? { error: true })
    })
    return () => { cancelled = true }
  }, [ticker])
  const localBulls = daily?.bull ?? []
  const pctOf = (v) => (v == null ? '—' : signed(Number(v) * 100, 0))
  const rate = (v) => (v == null ? '—' : `${Math.round(Number(v) * 100)}%`)
  const block = (title, g, note) => {
    if (!g || !Number(g.n)) return (
      <div className="px-5 py-3">
        <div className="text-[11px] uppercase tracking-[0.12em] text-muted font-semibold">{title}</div>
        <div className="text-xs text-subtle mt-1">No Triple trades in the latest universe run.</div>
      </div>
    )
    const rows = [['3M', g.med_3m, g.rand_3m], ['6M', g.med_6m, g.rand_6m], ['12M', g.med_12m, g.rand_12m]]
    return (
      <div className="px-5 py-3">
        <div className="flex items-baseline gap-2">
          <div className="text-[11px] uppercase tracking-[0.12em] text-muted font-semibold">{title}</div>
          {note && <div className="text-[11px] text-muted">{note}</div>}
        </div>
        <div className="mt-1.5 grid grid-cols-3 gap-2 text-center">
          <div><div className="text-base font-semibold font-mono-tab">{Number(g.n).toLocaleString('en-US')}</div><div className="text-[11px] text-muted">events</div></div>
          <div><div className={clsx('text-base font-semibold font-mono-tab', Number(g.stock_hit_6m) >= 0.55 ? 'text-green-400' : 'text-fg')}>{rate(g.stock_hit_6m)}</div><div className="text-[11px] text-muted">stock up 6M later</div></div>
          <div><div className={clsx('text-base font-semibold font-mono-tab', Number(g.option_win) >= 0.5 ? 'text-green-400' : 'text-fg')}>{rate(g.option_win)}</div><div className="text-[11px] text-muted">call trade won</div></div>
        </div>
        <table className="mt-2 w-full text-[11px] font-mono-tab">
          <thead><tr className="text-muted"><th className="text-left font-normal py-0.5">Median stock return</th><th className="text-right font-normal">Triple</th><th className="text-right font-normal">Random entry</th><th className="text-right font-normal">Edge</th></tr></thead>
          <tbody>
            {rows.map(([h, a, b]) => {
              const edge = a != null && b != null ? Number(a) - Number(b) : null
              return (
                <tr key={h}>
                  <td className="py-0.5 text-subtle">{h}</td>
                  <td className="text-right text-fg">{pctOf(a)}</td>
                  <td className="text-right text-subtle">{pctOf(b)}</td>
                  <td className={clsx('text-right', edge == null ? 'text-muted' : edge > 0.02 ? 'text-green-400' : edge < -0.02 ? 'text-rose-300' : 'text-subtle')}>{edge == null ? '—' : signed(edge * 100, 0)}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
        {Number(g.graded) < Number(g.n) && <div className="text-[11px] text-muted mt-1">{Number(g.n) - Number(g.graded)} too recent to grade at 6 months.</div>}
      </div>
    )
  }
  return (
    <section className="bg-card border border-border rounded-2xl mb-4 overflow-hidden">
      <div className="px-5 pt-5 pb-3">
        <h2 className="text-sm font-semibold">Triple ◆ record</h2>
        <p className="text-xs text-subtle mt-1">
          {localBulls.length ? <>{localBulls.length} bull Triple{localBulls.length === 1 ? '' : 's'} on this chart</> : 'No bull Triple on this chart'}
          {localBulls.length > 0 && onJumpDay && (
            <> · <button type="button" className="text-violet-300 hover:text-violet-200" onClick={() => onJumpDay(localBulls[localBulls.length - 1].i)}>latest on chart</button></>
          )}
        </p>
      </div>
      {stats === null ? (
        <div className="px-5 pb-5 h-24 animate-pulse" aria-busy="true" />
      ) : stats.error ? (
        <p className="px-5 pb-5 text-xs text-subtle">Couldn't load the universe record.</p>
      ) : (
        <div className="border-t border-hairline divide-y divide-hairline">
          {block(`${ticker} · Triple → call, exit playbook`, stats.ticker)}
          {block('Universe', stats.universe, stats.universe?.tickers ? `${Number(stats.universe.tickers).toLocaleString('en-US')} tickers` : null)}
          <p className="px-5 py-3 text-[11px] text-muted leading-snug">
            {stats.run_at ? `Latest universe run ${day(String(stats.run_at).slice(0, 10))}. ` : ''}Stock returns from the signal; random entry = the same number of entries per month at random dates. A test under the pre-registered plan; it changes no live rule.
          </p>
        </div>
      )}
    </section>
  )
}

// Five-segment meter of conditions met.
function Meter({ met, yes }) {
  return (
    <div className="flex items-end gap-1 h-10" aria-hidden>
      {[0, 1, 2, 3, 4].map((i) => (
        <span key={i} className={clsx('w-2 rounded-full transition-colors',
          i < met ? (yes ? 'bg-green-400' : 'bg-amber-400') : 'bg-faint')}
          style={{ height: `${40 + i * 15}%` }} />
      ))}
    </div>
  )
}

function Thresholds({ draft, setField, reset, isDefault }) {
  return (
    <section className="bg-card border border-border rounded-2xl mb-4 p-5">
      <div className="flex items-center mb-3">
        <h2 className="flex-1 text-sm font-semibold">Thresholds</h2>
        {!isDefault && (
          <button type="button" onClick={reset}
            className="min-h-[36px] -mr-2 px-2 inline-flex items-center gap-1.5 rounded-lg text-xs text-subtle hover:text-fg">
            <RotateCcw size={12} aria-hidden /> Reset
          </button>
        )}
      </div>
      <div className="grid grid-cols-2 md:grid-cols-1 gap-3">
        {FIELDS.map(([k, label, min, max, decimals, suffix]) => {
          const n = Number(draft[k])
          const bad = draft[k] === '' || !Number.isFinite(n) || n < min || n > max
          return (
            <label key={k} className="block">
              <span className="block text-[11px] text-muted mb-1">{label}</span>
              <span className={clsx('flex items-center rounded-xl bg-bg-elev border px-3 min-h-[44px] focus-within:border-amber-400/60 transition',
                bad ? 'border-red-400/50' : 'border-border')}>
                <NumberInput value={draft[k]} onChange={(v) => setField(k, v)} decimals={decimals}
                  className="flex-1 min-w-0 bg-transparent outline-none text-sm font-mono-tab text-fg" aria-label={label} />
                {suffix && <span className="text-[11px] text-muted ml-1.5">{suffix}</span>}
              </span>
            </label>
          )
        })}
      </div>
    </section>
  )
}

const BACKTEST_TABS = FEATURES.hardening
  ? [['zone', 'Buy zone'], ['hardening', 'Hardening ▲'], ['sell', 'Sell signals']]
  : [['zone', 'Buy zone'], ['conf', 'Confluence'], ['bravo', 'Bravo ◆'], ['sell', 'Sells']]
const ROWS_SHOWN = 30

function Backtest({ model, suite, pack, conf, confirmDays, onJumpDay, onJumpPeriod }) {
  const [tab, setTab] = useState('zone')
  const [all, setAll] = useState(false)
  const view = useMemo(() => {
    if (tab === 'conf') return null
    if (tab === 'zone' || !pack) {
      const hNear = (i) => (FEATURES.hardening ? suite?.bulls.find((b) => b.i >= 0 && Math.abs(b.i - i) <= confirmDays) ?? null : null)
      const trades = model.trades.map((tr) => {
        const h = hNear(tr.i)
        return { ...tr, hardening: !!h, tag: [tr.confirmed && 'MACD', h && `Hardening ${'★'.repeat(h.stars)}`].filter(Boolean).join(' · ') }
      })
      const split = suite && FEATURES.hardening ? [
        { label: 'With', stats: horizonStats(trades.filter((x) => x.hardening), HORIZONS), n: trades.filter((x) => x.hardening).length },
        { label: 'Without', stats: horizonStats(trades.filter((x) => !x.hardening), HORIZONS), n: trades.filter((x) => !x.hardening).length },
      ] : null
      return {
        trades, stats: model.stats, sell: false, split,
        sub: `${model.trades.length} trade${model.trades.length === 1 ? '' : 's'} in 5 years (${model.signals.length} signal days)`,
        empty: 'No buy-zone signals in this history with these thresholds.',
      }
    }
    // Hardening / sell signals: the suite's own weekly or monthly bars over
    // the ticker's whole history; returns after 13 / 26 / 52 weeks (3 / 6 /
    // 12 months). Rows on the daily chart jump to their close day.
    const { raw, periods, info } = pack
    const closes = periods.map((x) => x.c)
    const since = periods[0]?.t?.slice(0, 4)
    const periodLabel = (t) => (pack.tf === '1d' ? shortDay(t) : pack.tf === '1mo'
      ? new Date(`${t}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', year: '2-digit', timeZone: 'UTC' }).replace(' ', ' ’')
      : `Wk ${shortDay(t)}`)
    const place = (list) => forwardReturns(closes, list, info.horizons).map((tr) => ({ ...tr, t: periods[tr.i].t, period: true }))
    // Bravo bull diamonds (the same events as on the chart).
    const flagged = (flags, extra) => flags.map((f, i) => (f ? { i, price: periods[i].c, ...extra } : null)).filter(Boolean)
    if (tab === 'bravo') {
      const trades = place(flagged(raw.bravo.bullOn, { tag: 'Bravo bull' }))
      return {
        trades, stats: horizonStats(trades, info.horizons), sell: false, dateFmt: periodLabel,
        sub: `${trades.length} ${info.label.toLowerCase()} Bravo bull diamond${trades.length === 1 ? '' : 's'} since ${since}`,
        empty: `No ${info.label.toLowerCase()} Bravo bull diamonds since ${since}.`,
      }
    }
    if (tab === 'hardening') {
      const trades = place(raw.bulls).map((tr) => ({ ...tr, tag: '★'.repeat(tr.stars) }))
      // Bull sets that lined up but failed a gate, by gate.
      const missed = raw.candidates.filter((c) => c.side === 'bull' && !Object.values(c.gates).every(Boolean))
      const byGate = {}
      for (const c of missed) for (const [g, ok] of Object.entries(c.gates)) if (!ok) byGate[g] = (byGate[g] ?? 0) + 1
      const GATE = { volume: 'volume', regime: 'trend', velocity: 'Echo speed', atr: 'ATR expansion', vix: 'VIX' }
      const near = missed.length ? ` · ${missed.length} more lined up but failed ${Object.entries(byGate).map(([g, k]) => `${GATE[g]} ×${k}`).join(', ')}` : ''
      return {
        trades, stats: horizonStats(trades, info.horizons), sell: false, dateFmt: periodLabel,
        sub: `${trades.length} ${info.label.toLowerCase()} Hardening bull signal${trades.length === 1 ? '' : 's'} since ${since}${near}`,
        empty: `No ${info.label.toLowerCase()} Hardening bull signals since ${since}.`,
      }
    }
    const bravoBears = flagged(raw.bravo.bearOn, { tag: 'Bravo bear' })
    const events = [
      ...(FEATURES.hardening ? raw.bears.map((x) => ({ ...x, tag: `${'★'.repeat(x.stars)} bear` })) : bravoBears),
      ...raw.exits.map((x) => ({ ...x, tag: `Exit ${x.why.join('')}` })),
    ].sort((a, b) => a.i - b.i)
    const trades = place(events)
    return {
      trades, stats: horizonStats(trades, info.horizons, (r) => r < 0), sell: true, dateFmt: periodLabel,
      sub: `${FEATURES.hardening ? `${raw.bears.length} Hardening bear` : `${bravoBears.length} Bravo bear`} + ${raw.exits.length} exit signals (${info.label.toLowerCase()}) since ${since} · a win = the stock fell after`,
      empty: `No ${info.label.toLowerCase()} sell signals since ${since}.`,
    }
  }, [tab, model, suite, pack, confirmDays])
  // Every row jumps the chart to its bar (daily rows map to their week /
  // month when the chart shows weekly / monthly candles).
  const rowJump = (tr) => {
    const go = () => (tr.period ? onJumpPeriod?.(tr.i) : onJumpDay?.(tr.i))
    return {
      onClick: go, role: 'button', tabIndex: 0, 'aria-label': `Show ${shortDay(tr.t)} on the chart`,
      onKeyDown: (e) => { if (e.key === 'Enter') go() }, className: 'cursor-pointer hover:bg-card-hover/50 transition',
    }
  }
  if (tab === 'conf') {
    return (
      <section className="bg-card border border-border rounded-2xl mb-4 overflow-hidden">
        <BacktestHeader tab={tab} setTab={(k) => { setTab(k); setAll(false) }} />
        {conf ? <ConfluenceBacktest conf={conf} /> : <div className="px-5 pb-5 text-sm text-subtle">Loading the signals…</div>}
      </section>
    )
  }
  const rows = [...view.trades].reverse()
  const visible = all ? rows : rows.slice(0, ROWS_SHOWN)
  return (
    <section className="bg-card border border-border rounded-2xl mb-4 overflow-hidden">
      <BacktestHeader tab={tab} setTab={(k) => { setTab(k); setAll(false) }}>
        <div className="text-xs text-muted mt-2.5">{view.sub} · stock return, not option return</div>
      </BacktestHeader>
      <div className="px-5 pb-4 grid grid-cols-3 gap-2">
        {view.stats.map((st) => (
          <div key={st.label} className="rounded-xl bg-bg-elev px-3 py-3">
            <div className="text-[11px] text-muted font-semibold">{st.label}</div>
            <div className={clsx('mt-1 text-lg font-semibold font-mono-tab leading-none',
              st.avg == null ? 'text-muted' : st.avg < 0 ? 'text-rose-300' : 'text-green-400')}>
              {st.avg == null ? '—' : signed(st.avg * 100)}
            </div>
            <div className="text-[11px] text-muted mt-1">avg return</div>
            <div className="mt-2 h-1 rounded-full bg-faint overflow-hidden" aria-hidden>
              <div className={clsx('h-full', view.sell ? 'bg-red-400' : 'bg-green-400')} style={{ width: `${(st.winRate ?? 0) * 100}%` }} />
            </div>
            <div className="text-[11px] mt-1 font-mono-tab">
              <span className="text-fg">{st.winRate == null ? '—' : `${Math.round(st.winRate * 100)}%`}</span>
              <span className="text-muted"> {view.sell ? 'fell' : 'win'} · {st.n}</span>
            </div>
          </div>
        ))}
      </div>
      {view.split && rows.length > 0 && (
        <div className="px-5 pb-4 -mt-1">
          <table className="w-full text-xs font-mono-tab rounded-xl overflow-hidden border border-hairline border-separate border-spacing-0">
            <thead>
              <tr className="text-[11px] text-muted bg-bg-elev/60">
                <th className="text-left font-semibold font-sans px-3 py-2">Hardening</th>
                <th className="text-right font-semibold px-2 py-2">Trades</th>
                {HORIZONS.map(([l]) => <th key={l} className="text-right font-semibold px-2 py-2 last:pr-3">{l}</th>)}
              </tr>
            </thead>
            <tbody>
              {view.split.map((g) => (
                <tr key={g.label}>
                  <td className="font-sans text-subtle px-3 py-2 border-t border-hairline whitespace-nowrap">{g.label}</td>
                  <td className="text-right text-subtle px-2 py-2 border-t border-hairline">{g.n}</td>
                  {g.stats.map((st) => (
                    <td key={st.label} className={clsx('text-right px-2 py-2 border-t border-hairline last:pr-3 whitespace-nowrap',
                      st.avg == null ? 'text-muted' : st.avg < 0 ? 'text-rose-300' : 'text-green-400')}>
                      {st.avg == null ? '—' : signed(st.avg * 100)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {rows.length === 0 ? (
        <div className="px-5 pb-5 text-sm text-subtle">{view.empty}</div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-xs font-mono-tab">
            <thead>
              <tr className="text-muted text-[11px] border-y border-hairline">
                <th className="text-left font-semibold pl-5 pr-1 py-2">Date</th>
                <th className="text-right font-semibold px-1.5 py-2">{view.sell ? 'Price' : 'Entry'}</th>
                {HORIZONS.map(([label]) => <th key={label} className="text-right font-semibold px-1.5 py-2 last:pr-5">{label}</th>)}
              </tr>
            </thead>
            <tbody className="divide-y divide-hairline">
              {visible.map((tr) => (
                <tr key={`${tr.t}-${tr.tag}`} {...rowJump(tr)}>
                  <td className="pl-5 pr-1 py-2.5 text-fg whitespace-nowrap">
                    {view.dateFmt ? view.dateFmt(tr.t) : shortDay(tr.t)}
                    {tr.tag && <span className={clsx('block text-[11px] leading-4 mt-0.5',
                      view.sell ? 'text-rose-300/80' : tab === 'hardening' ? 'text-amber-300' : tab === 'bravo' ? 'text-suite-bull' : 'text-green-400/70')}>{tr.tag}</span>}
                  </td>
                  <td className="px-1.5 py-2.5 text-right text-subtle">{money(tr.price)}</td>
                  {tr.returns.map((r, h) => (
                    <td key={h} className={clsx('px-1.5 py-2.5 text-right whitespace-nowrap last:pr-5',
                      r == null ? 'text-muted' : r < 0 ? 'text-rose-300' : 'text-green-400')}>
                      {r == null ? 'open' : signed(ret(r))}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          {rows.length > ROWS_SHOWN && (
            <button type="button" onClick={() => setAll((v) => !v)}
              className="w-full min-h-[44px] border-t border-hairline text-xs font-semibold text-subtle hover:text-fg">
              {all ? 'Show fewer' : `Show all ${rows.length}`}
            </button>
          )}
        </div>
      )}
    </section>
  )
}

// Signal suite today: Entry (latest Bravo bull diamond — or Hardening bull
// when FEATURES.hardening) and Sell (fresh Bravo bear / Hardening bear, else
// fresh exit, else the latest) tiles — tap to see it on the chart —
// then one row per pillar (Echo / Tango open their pane full screen; Bravo
// turns its band on), then the user's positions in this ticker.
function SuitePanel({ pack, failed, tf, holdings, onJump, onOpenPane, buyZone = false }) {
  const header = (
    <div className="px-5 pt-5 pb-4 flex items-center gap-3">
      <h2 className="flex-1 text-sm font-semibold">Signal suite</h2>
      {/* The interval is picked on the chart; this just names it. */}
      <span className="text-[11px] font-semibold text-violet-300">{SUITE_TIMEFRAMES[tf].label}</span>
    </div>
  )
  if (!pack) {
    return (
      <section className="bg-card border border-border rounded-2xl mb-4 overflow-hidden">
        {header}
        {failed
          ? <div className="px-5 pb-5 text-sm text-subtle">Couldn't load {SUITE_TIMEFRAMES[tf].label.toLowerCase()} bars for this ticker.</div>
          : <div className="px-5 pb-5 grid grid-cols-2 gap-2.5" aria-busy="true">
              <div className="h-[116px] rounded-xl bg-bg-elev animate-pulse" /><div className="h-[116px] rounded-xl bg-bg-elev animate-pulse" />
            </div>}
      </section>
    )
  }
  const { raw, info, days: suite } = pack
  const lastP = pack.periods.length - 1
  const ago = (pi) => (pi == null ? null : lastP - pi)
  const agoText = (n) => (n === 0 ? `this ${info.unit}` : n === 1 ? `last ${info.unit}` : `${n} ${info.unit}s ago`)
  const lastOf = (list) => list[list.length - 1] ?? null
  // Entry / Sell: Hardening when it's on; otherwise the Bravo diamonds
  // (with exits for Sell) — the same events drawn on the chart.
  const diamonds = (flags, side) => flags.map((f, pi) => (f ? { pi, i: suite.closeDays[pi] ?? -1, price: pack.periods[pi].c, side, stars: null } : null)).filter(Boolean)
  const bravoBulls = diamonds(raw.bravo.bullOn, 'bull')
  const bravoBears = diamonds(raw.bravo.bearOn, 'bear')
  // The Bravo row jumps to the latest Bravo diamond, either side.
  const lastBravo = [lastOf(bravoBulls), lastOf(bravoBears)].filter(Boolean).sort((a, b) => b.pi - a.pi)[0] ?? null
  const bull = lastOf(FEATURES.hardening ? suite.bulls : bravoBulls)
  const bear = lastOf(FEATURES.hardening ? suite.bears : bravoBears)
  const exit = lastOf(suite.exits)
  const fresh = (e) => e && ago(e.pi) <= info.fresh
  const bullFresh = fresh(bull)
  const bearFresh = fresh(bear)
  const exitFresh = fresh(exit)
  const sell = bearFresh ? { kind: 'bear', e: bear } : exitFresh ? { kind: 'exit', e: exit }
    : bear && (!exit || bear.pi >= exit.pi) ? { kind: 'bear', e: bear } : exit ? { kind: 'exit', e: exit } : null
  const WHY = { E: 'Echo turned down', T: 'Tango turned down', B: 'Bravo trend flipped' }
  // Tiles jump to their period (the chart draws the suite's own bars).
  const jumpable = (e) => (e && e.pi >= 0 ? () => onJump(e.pi) : null)
  const regime = raw.bravo.regime[lastP]
  const lastFlag = (flags) => { for (let i = flags.length - 1; i >= 0; i--) if (flags[i]) return i; return null }
  const pillar = (o) => {
    const v = o.line[lastP]
    const zone = v == null ? null : v >= o.upper[lastP] ? 'Above rail' : v <= o.lower[lastP] ? 'Below rail' : 'Mid-range'
    const b = lastFlag(o.bull)
    const sx = lastFlag(o.bear)
    const latest = b != null && (sx == null || b > sx) ? { side: 'Bull', n: ago(b) } : sx != null ? { side: 'Bear', n: ago(sx) } : null
    return { v, zone, latest }
  }
  const echo = pillar(raw.echo)
  const tango = pillar(raw.tango)
  const bravoB = lastFlag(raw.bravo.bull)
  const bravoS = lastFlag(raw.bravo.bear)
  const bravoLatest = bravoB != null && (bravoS == null || bravoB > bravoS) ? { side: 'Bull', n: ago(bravoB) } : bravoS != null ? { side: 'Bear', n: ago(bravoS) } : null
  const tone = (side) => (side === 'Bull' ? 'up' : side === 'Bear' ? 'down' : 'flat')
  const since = pack.periods[0]?.t?.slice(0, 4)
  // Short ages for the pillar rows: "now", "3w ago", "2mo ago".
  const short = info.unit === 'day' ? 'd' : info.unit === 'week' ? 'w' : 'mo'
  const agoShort = (n) => (n === 0 ? 'now' : `${n}${short} ago`)
  return (
    <section className="bg-card border border-border rounded-2xl mb-4 overflow-hidden">
      {header}
      <div className="px-5 pb-5 grid grid-cols-2 gap-2.5">
        <SignalTile tone={bullFresh ? 'buy' : 'idle'} icon={ArrowUp} label="Entry"
          onClick={jumpable(bull)}
          title={bull ? (FEATURES.hardening ? 'Hardening bull' : 'Bravo bull') : 'No bull signal'}
          stars={bull?.stars}
          sub={bull ? `${agoText(ago(bull.pi))} · $${bull.price.toFixed(2)}` : `None since ${since}`} />
        <SignalTile tone={!sell ? 'idle' : sell.kind === 'bear' && bearFresh ? 'sell' : exitFresh && sell.kind === 'exit' ? 'trim' : 'idle'} icon={ArrowDown} label={buyZone ? 'Momentum' : 'Sell'}
          onClick={jumpable(sell?.e)}
          title={!sell ? (buyZone ? 'No down signal' : 'No sell signal') : sell.kind === 'bear' ? (buyZone ? 'Down · Bravo bear' : FEATURES.hardening ? 'Hardening bear' : 'Bravo bear') : buyZone ? 'Down · exit signal' : 'Exit signal'}
          stars={sell?.kind === 'bear' ? sell.e.stars : null}
          sub={!sell ? `None since ${since}` : sell.kind === 'bear' ? `${agoText(ago(sell.e.pi))} · $${sell.e.price.toFixed(2)}`
            : `${agoText(ago(sell.e.pi))} · ${sell.e.why.map((w) => WHY[w]).join(', ')}`} />
      </div>
      <ul className="border-t border-hairline divide-y divide-hairline">
        <PillarRow name="Bravo" what="Trend" onClick={jumpable(lastBravo) ?? undefined} action="View"
          value={regime === 1 ? 'Bull trend' : regime === -1 ? 'Bear trend' : 'No trend'} valueTone={regime === 1 ? 'up' : regime === -1 ? 'down' : 'flat'}
          chip={regime === 1 ? 'Above basis' : regime === -1 ? 'Below basis' : 'Mixed'}
          latest={bravoLatest && `${bravoLatest.side} ${agoShort(bravoLatest.n)}`} latestTone={tone(bravoLatest?.side)} />
        <PillarRow name="Echo" what="Momentum" onClick={() => onOpenPane('echo')} action="Open" expand
          value={echo.v == null ? '—' : echo.v.toFixed(1)} mono valueTone={echo.v == null ? 'flat' : echo.v >= 0 ? 'up' : 'down'} chip={echo.zone}
          latest={echo.latest && `${echo.latest.side} ${agoShort(echo.latest.n)}`} latestTone={tone(echo.latest?.side)} />
        <PillarRow name="Tango" what="Money flow" onClick={() => onOpenPane('tango')} action="Open" expand
          value={tango.v == null ? '—' : tango.v.toFixed(1)} mono valueTone={tango.v == null ? 'flat' : tango.v >= 0 ? 'up' : 'down'} chip={tango.zone}
          latest={tango.latest && `${tango.latest.side} ${agoShort(tango.latest.n)}`} latestTone={tone(tango.latest?.side)} />
      </ul>
      {holdings?.length > 0 && (
        <ul className="border-t border-hairline divide-y divide-hairline">
          {holdings.map((h) => (
            <li key={h.id}>
              <Link to={`/leaps?open=${h.id}`} className="px-5 py-3 flex items-center gap-3 min-h-[56px] hover:bg-card-hover/40 transition">
                <span className={clsx('shrink-0 text-[10px] uppercase tracking-wider font-semibold px-2 py-1 rounded-md border',
                  h.kind === 'shares' ? 'text-amber-300 border-amber-400/40 bg-amber-400/10' : 'text-subtle border-border bg-bg-elev')}>
                  {h.kind === 'shares' ? 'Shares' : 'LEAPS'}
                </span>
                <span className="flex-1 min-w-0">
                  <span className="block text-sm text-fg">You {h.kind === 'shares' ? 'own' : 'hold'} <span className="font-mono-tab">{h.qty}</span></span>
                  <span className="block text-xs text-muted mt-0.5">{h.kind === 'shares' ? 'The sell signals apply to these shares.' : 'Your exit plan decides; these signals are for shares and spreads.'}</span>
                </span>
                <ChevronRight size={15} className="shrink-0 text-muted" aria-hidden />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

const TILE_TONE = {
  buy: { box: 'border-amber-400/40 bg-amber-400/[0.06]', label: 'text-amber-300', icon: 'bg-amber-400/15 text-amber-300' },
  sell: { box: 'border-red-400/40 bg-red-400/[0.07]', label: 'text-rose-300', icon: 'bg-red-400/15 text-rose-300' },
  trim: { box: 'border-red-400/25 bg-red-400/[0.04]', label: 'text-rose-300', icon: 'bg-red-400/12 text-rose-300' },
  idle: { box: 'border-hairline bg-bg-elev', label: 'text-muted', icon: 'bg-faint text-subtle' },
}
function SignalTile({ tone, icon: Icon, label, title, stars, sub, onClick }) {
  const c = TILE_TONE[tone]
  const Tag = onClick ? 'button' : 'div'
  return (
    <Tag type={onClick ? 'button' : undefined} onClick={onClick ?? undefined}
      className={clsx('text-left rounded-xl border p-3.5 min-w-0 min-h-[116px] flex flex-col transition', c.box,
        onClick && 'hover:border-border-hover active:scale-[0.99]')}>
      <span className="flex items-center gap-2">
        <span className={clsx('h-6 w-6 rounded-full flex items-center justify-center shrink-0', c.icon)} aria-hidden><Icon size={13} strokeWidth={2.5} /></span>
        <span className={clsx('text-[11px] uppercase tracking-[0.12em] font-semibold', c.label)}>{label}</span>
      </span>
      <span className="mt-3 text-base font-semibold text-fg leading-tight">{title}</span>
      {stars ? <span className="mt-0.5 text-xs text-amber-300 tracking-wider" aria-label={`${stars} stars`}>{'★'.repeat(stars)}<span className="text-faint">{'★'.repeat(4 - stars)}</span></span> : null}
      <span className="mt-1 text-xs text-muted leading-4">{sub}</span>
      {onClick && <span className="mt-auto pt-2 text-[11px] font-semibold text-subtle inline-flex items-center gap-0.5">View on chart <ChevronRight size={12} aria-hidden /></span>}
    </Tag>
  )
}

const TONE_TEXT = { up: 'text-green-400', down: 'text-rose-300', flat: 'text-subtle' }
// Two aligned lines per row: name · value · latest signal on top, the role ·
// state chip · action below — every column shares the same two baselines.
function PillarRow({ name, what, value, valueTone, mono, chip, latest, latestTone, onClick, action, expand }) {
  return (
    <li>
      <button type="button" onClick={onClick}
        className="w-full text-left px-5 py-3 grid grid-cols-[8px_84px_minmax(0,1fr)_auto] items-start gap-x-3 hover:bg-card-hover/40 transition">
        <span className={clsx('mt-[7px] h-2 w-2 rounded-full', valueTone === 'up' ? 'bg-green-400' : valueTone === 'down' ? 'bg-red-400' : 'bg-faint')} aria-hidden />
        <span className="min-w-0">
          <span className="block h-5 text-sm leading-5 text-fg font-medium truncate">{name}</span>
          <span className="block h-4 mt-1 text-[11px] leading-4 text-muted truncate">{what}</span>
        </span>
        <span className="min-w-0">
          <span className={clsx('block h-5 text-sm leading-5 font-semibold truncate', mono && 'font-mono-tab', TONE_TEXT[valueTone])}>{value}</span>
          <span className="block h-4 mt-1">
            {chip && <span className="inline-block max-w-full truncate whitespace-nowrap align-top text-[11px] leading-4 font-medium px-1.5 rounded bg-bg-elev text-subtle">{chip}</span>}
          </span>
        </span>
        <span className="text-right">
          <span className={clsx('block h-5 text-xs leading-5 font-mono-tab whitespace-nowrap', TONE_TEXT[latestTone])}>{latest ?? ''}</span>
          <span className="flex h-4 mt-1 items-center justify-end gap-1 text-[11px] leading-4 text-violet-300 font-semibold whitespace-nowrap">
            {expand ? <Maximize2 size={11} aria-hidden /> : null}{action}{!expand && <ChevronRight size={12} aria-hidden />}
          </span>
        </span>
      </button>
    </li>
  )
}

function BacktestHeader({ tab, setTab, children }) {
  return (
    <div className="px-5 pt-5 pb-3">
      <div className="flex items-center gap-3">
        <h2 className="flex-1 text-sm font-semibold">Backtest</h2>
      </div>
      <div className="mt-3 flex gap-1 p-1 rounded-xl bg-bg-elev" role="tablist" aria-label="Signal">
        {BACKTEST_TABS.map(([k, label]) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
            className={clsx('flex-1 min-w-0 min-h-[36px] px-1 rounded-lg text-xs font-semibold transition truncate',
              tab === k ? 'bg-card text-fg shadow-sm' : 'text-muted hover:text-subtle')}>
            {label}
          </button>
        ))}
      </div>
      {children}
    </div>
  )
}

const CONF_LABEL = { buy: Object.fromEntries(COMPONENTS.buy), sell: Object.fromEntries(COMPONENTS.sell) }
const comboText = (lit, side = 'buy') => lit.map((k) => CONF_LABEL[side][k]).join(' + ')
const pctText = (x) => (x == null ? '—' : `${Math.round(x * 100)}%`)
const hAt = (st, label) => st?.horizons?.find((h) => h.label === label) ?? null
const SIDE_TEXT = {
  buy: { title: 'Buy · lows', turn: 'at a low', tone: 'text-confluence', chip: 'border-confluence/50 bg-confluence/12 text-confluence', win: 'win' },
  sell: { title: 'Sell · extended highs', turn: 'at a high', tone: 'text-suite-bear', chip: 'border-suite-bear/50 bg-suite-bear/12 text-suite-bear', win: 'fell' },
}

// Beside the YES / NO: how many buy signals (lows) and sell signals
// (extended highs) agree now, and what that setup did before — on this
// ticker, and across the whole universe when this ticker has few cases.
function ConfluenceLine({ conf, pool }) {
  return (
    <div className="relative px-5 pb-4">
      <div className="rounded-xl border border-hairline bg-bg-elev/60 divide-y divide-hairline">
        {['buy', 'sell'].map((side) => <ConfluenceSide key={side} side={side} conf={conf} pool={pool?.[side]} />)}
      </div>
    </div>
  )
}

function ConfluenceSide({ side, conf, pool }) {
  const T = SIDE_TEXT[side]
  const { now, basis, stats, exactN } = conf[side].today
  const score = now?.score ?? 0
  const lit = new Set(now?.lit ?? [])
  const universe = score >= 2 && (basis !== 'exact') && pool?.[now.key]?.n >= MIN_MATCHES ? pool[now.key] : null
  const line = (st, prefix) => {
    const y = hAt(st, '6M') ?? hAt(st, '12M')
    return (
      <>
        {prefix}
        {st.atTurn != null && <> · <span className="text-fg font-mono-tab">{pctText(st.atTurn)}</span> {T.turn}</>}
        {y?.avg != null && <> · {y.label} <span className={clsx('font-mono-tab', y.avg < 0 ? 'text-rose-300' : 'text-green-400')}>{signed(y.avg * 100)}</span> avg, {pctText(y.winRate)} {T.win}</>}
      </>
    )
  }
  return (
    <div className="px-4 py-3">
      <div className="flex items-baseline gap-2">
        <span className="text-[11px] uppercase tracking-[0.12em] text-muted font-semibold flex-1">{T.title} · last {conf.window} days</span>
        <span className={clsx('text-sm font-semibold font-mono-tab', score >= 3 ? T.tone : 'text-subtle')}>{score} of 5</span>
      </div>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {COMPONENTS[side].map(([k, label]) => (
          <span key={k} className={clsx('px-2 py-0.5 rounded-full text-[11px] font-semibold border', lit.has(k) ? T.chip : 'border-border text-muted')}>{label}</span>
        ))}
      </div>
      <div className="mt-2 text-xs text-subtle leading-snug">
        {score === 0 ? 'No signals in the last few days.'
          : score === 1 ? `Only ${CONF_LABEL[side][now.lit[0]]} so far — a setup needs 2+ signals agreeing.`
            : universe ? line(universe, <>This exact setup {exactN ? `${exactN}× here` : 'not seen here'} — across {universe.tickers} tickers: {universe.n}×</>)
              : !stats ? 'Not seen before on this ticker.'
                : line(stats, basis === 'exact' ? <>This setup: {stats.n}× in 5 years</> : <>This exact setup {exactN ? `${exactN}×` : 'not seen'} — any {score}+ agreeing: {stats.n}×</>)}
      </div>
      {!universe && stats && stats.n < MIN_MATCHES && <div className="mt-1 text-[11px] text-muted">Few cases — treat as a hint, not a pattern.</div>}
    </div>
  )
}

// Backtest → Confluence: every combination seen on this ticker, how often
// it sat at a real swing low (buy) or high (sell) and what followed; then
// which agreement window lines up best with the turns.
function ConfluenceBacktest({ conf }) {
  const [side, setSide] = useState('buy')
  const T = SIDE_TEXT[side]
  const m = conf[side]
  const rows = m.combos.filter((c) => c.score >= 2).slice(0, 12)
  return (
    <div>
      <div className="px-5 -mt-1 pb-3">
        <div className="flex gap-1 p-0.5 rounded-lg bg-bg-elev w-max" role="tablist" aria-label="Side">
          {[['buy', 'Buy · lows'], ['sell', 'Sell · highs']].map(([k, label]) => (
            <button key={k} type="button" role="tab" aria-selected={side === k} onClick={() => setSide(k)}
              className={clsx('min-h-[32px] px-3 rounded-md text-[11px] font-semibold transition',
                side === k ? 'bg-card shadow-sm ' + SIDE_TEXT[k].tone : 'text-muted hover:text-subtle')}>{label}</button>
          ))}
        </div>
        <div className="text-xs text-muted mt-2">
          Setups where 2+ of the five {side} signals agreed within {conf.window} days, graded against swing {side === 'buy' ? 'lows' : 'highs'} ({side === 'buy' ? 'lowest low' : 'highest high'} 10 days either side) · stock return{side === 'sell' ? ' (falling = the call was right)' : ''}, not option return
        </div>
      </div>
      <ul className="border-y border-hairline divide-y divide-hairline">
        {rows.map((c) => (
          <li key={c.key} className="px-5 py-3">
            <div className="flex items-baseline gap-3">
              <span className="flex-1 min-w-0 text-sm text-fg">{comboText(c.lit, side)}</span>
              <span className="shrink-0 text-xs font-mono-tab text-subtle">{c.n}×</span>
            </div>
            <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-xs font-mono-tab">
              <span className="text-subtle"><span className="text-fg">{pctText(c.atTurn)}</span> {T.turn}</span>
              {c.horizons.map((h) => (
                <span key={h.label} className="text-muted">{h.label}{' '}
                  <span className={h.avg == null ? 'text-muted' : h.avg < 0 ? 'text-rose-300' : 'text-green-400'}>{h.avg == null ? '—' : signed(h.avg * 100)}</span>
                </span>
              ))}
            </div>
          </li>
        ))}
        {rows.length === 0 && <li className="px-5 py-4 text-sm text-subtle">No setups with 2+ signals agreeing in this history.</li>}
      </ul>
      <div className="px-5 pt-4 pb-5">
        <div className="text-[11px] uppercase tracking-[0.12em] text-muted font-semibold mb-1">Agreement window</div>
        <div className="text-xs text-muted mb-2">Setups with 3+ signals agreeing, each graded against swing {side === 'buy' ? 'lows' : 'highs'} ±{conf.window} days.</div>
        <div className="grid grid-cols-3 gap-2">
          {m.windows.map((w) => {
            const y = hAt(w, '12M')
            return (
              <div key={w.window} className={clsx('rounded-xl px-3 py-2.5 border', w.window === conf.window ? 'border-confluence/40 bg-confluence/[0.06]' : 'border-hairline bg-bg-elev')}>
                <div className="text-[11px] text-muted font-semibold">±{w.window} days</div>
                <div className="mt-1 text-lg font-semibold font-mono-tab leading-none text-fg">{pctText(w.atTurn)}</div>
                <div className="text-[11px] text-muted mt-1">{T.turn}</div>
                <div className="text-[11px] text-muted font-mono-tab mt-1">{w.n} setups</div>
                <div className="text-[11px] text-muted font-mono-tab">12M {y?.avg == null ? '—' : signed(y.avg * 100)}</div>
                {w.window === conf.window && <div className="text-[11px] text-confluence font-semibold mt-1">In use</div>}
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}

// One pin of the measure card; ‹ › step it a candle earlier / later.
function PinCell({ letter, label, date, price, onStep, canBack, canFwd }) {
  const btn = 'shrink-0 h-9 w-7 -my-1.5 flex items-center justify-center rounded-md text-subtle hover:text-fg hover:bg-card disabled:opacity-30 disabled:hover:bg-transparent'
  return (
    <div className="min-w-0">
      <div className="flex items-center gap-1.5 text-[11px] text-muted">
        <span className="h-4 w-4 rounded-full bg-amber-400 text-bg text-[10px] font-bold flex items-center justify-center" aria-hidden>{letter}</span>
        {label}
      </div>
      <div className="mt-1 text-xs text-subtle truncate">{date}</div>
      <div className="flex items-center gap-1">
        <span className="flex-1 min-w-0 text-[13px] font-mono-tab text-fg whitespace-nowrap">{price}</span>
        <button type="button" className={btn} onClick={() => onStep(-1)} disabled={!canBack} aria-label={`Move ${letter} one candle earlier`}><ChevronLeft size={15} /></button>
        <button type="button" className={btn} onClick={() => onStep(1)} disabled={!canFwd} aria-label={`Move ${letter} one candle later`}><ChevronRight size={15} /></button>
      </div>
    </div>
  )
}

// Scrolls a range row sideways (never the page) so the picked range shows.
function keepInRow(el) {
  const row = el?.parentElement
  if (!row) return
  const a = el.getBoundingClientRect(), b = row.getBoundingClientRect()
  if (a.right > b.right) row.scrollLeft += a.right - b.right + 8
  else if (a.left < b.left) row.scrollLeft -= b.left - a.left + 8
}

// TradingView-style interval picker: the short label, a menu of every size.
function IntervalMenu({ value, onPick }) {
  const [open, setOpen] = useState(false)
  const box = useRef(null)
  useEffect(() => {
    if (!open) return
    const off = (e) => { if (!box.current?.contains(e.target)) setOpen(false) }
    document.addEventListener('pointerdown', off)
    return () => document.removeEventListener('pointerdown', off)
  }, [open])
  const cur = CANDLES.find(([k]) => k === value)
  return (
    <div ref={box} className="relative shrink-0">
      <button type="button" onClick={() => setOpen((v) => !v)} aria-haspopup="listbox" aria-expanded={open} aria-label={`Interval: ${cur?.[1]}`}
        className="min-h-[36px] px-2 flex items-center gap-0.5 rounded-md text-xs font-semibold text-violet-300 hover:bg-bg-elev">
        {INTERVAL_SHORT[value]}<ChevronDown size={13} />
      </button>
      {open && (
        <ul role="listbox" aria-label="Interval" className="absolute right-0 bottom-full mb-1 z-30 w-32 py-1 rounded-xl bg-card border border-border shadow-lg">
          {CANDLES.map(([k, label]) => (
            <li key={k}>
              <button type="button" role="option" aria-selected={k === value} onClick={() => { onPick(k); setOpen(false) }}
                className={clsx('w-full min-h-[40px] px-3 flex items-center justify-between text-sm', k === value ? 'text-violet-300' : 'text-fg hover:bg-bg-elev')}>
                {label}{k === value && <Check size={14} />}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function ToolButton({ active, onClick, label, icon: Icon, disabled }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} aria-pressed={active ?? undefined}
      className={clsx('min-h-[36px] px-2 inline-flex items-center gap-1.5 rounded-md text-xs font-semibold whitespace-nowrap transition disabled:opacity-40',
        active ? 'bg-amber-400/15 text-amber-300' : 'text-subtle hover:text-fg')}>
      {Icon && <Icon size={14} aria-hidden />}
      {label}
    </button>
  )
}
