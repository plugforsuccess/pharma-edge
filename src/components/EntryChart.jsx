import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { FEATURES } from '../lib/features'
import { Maximize2 } from 'lucide-react'
import { DiamondMarkers, LANE_PX } from './chartDiamonds'
import { VerticalBands, ZoneFill, FibLevels } from './chartBands'
import { tripleEvents } from '../utils/signalSuite'
import { snapPin } from '../utils/chartTools'
import { sma } from '../utils/indicators'
import { rejectionLevels, nearestLevels } from '../utils/rejections'
import {
  createChart, createSeriesMarkers, BaselineSeries, CandlestickSeries, HistogramSeries, LineSeries,
  ColorType, CrosshairMode, LineStyle, LineType,
  TickMarkType,
} from 'lightweight-charts'

// LEAPS entry chart for /charts/entry/:ticker, on TradingView Lightweight
// Charts (attribution notice + licence link: see PriceChart.jsx and the
// "Open-source licenses" line in Settings).
//
// One chart, one time scale, stacked panes (so the crosshair and zoom
// stay in sync):
//   price     candles, 200-day SMA (bold; green while its 20-day slope is
//             up, red while down), 50-day SMA, 20-day SMA (sky, thin;
//             owner, 2026-10-28), weekly 50 EMA (dashed), rejection levels
//             (layer 'rejections': utils/rejections.js, red above the
//             price, green below, dashed at 2 rejections, solid at 3+),
//             golden / death cross markers, buy-signal triangles under the
//             candle, lighter MACD-confirmation dots, buy-zone shading
//   dist      % from the 200-day, shaded ±band
//   rsi       RSI(14), lines at 30 / the RSI level / 70
//   macd      MACD(12, 26, 9) line, signal, histogram
//   ivr       IV Rank (252), line at the cutoff
//   ivhv      IV vs 20-day historical vol
//   echo      Echo momentum (signal suite) with its adaptive rails + diamonds
//   tango     Tango money flow, same layout
// Price layers (`layers`): Bravo's envelope + fast EMA, Hardening ★ signals
// (gold ▲ under the candle = bull, red ▼ above = bear) and Exit Meta exits
// (small red squares, E / T / B).
// `model` comes from entryModel() in utils/indicators.js, `suite` from
// suiteModel() in utils/signalSuite.js; `panes` lists the sub-panes to
// show. Each pane has a violet title and, when `onExpand` is passed, a
// maximize button (top right) — `onExpand(key)`; the page then renders
// <EntryChart focus={key} fill={px} /> full screen with that pane alone.
// Colors are the theme tokens, read at runtime.

function token(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim()
}
function alpha(hex, a) {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex)
  if (!m) return hex
  return `rgba(${parseInt(m[1], 16)}, ${parseInt(m[2], 16)}, ${parseInt(m[3], 16)}, ${a})`
}

// Echo and Tango right under the price (owner, 2026-10-03).
export const SUB_PANES = [
  ['echo', 'Echo'],
  ['tango', 'Tango'],
  ['conf', 'Confluence'],
  ['dist', '200-day'],
  ['rsi', 'RSI'],
  ['macd', 'MACD'],
  ['ivr', 'IV Rank'],
  ['ivhv', 'IV / HV'],
]
// The Bravo band is gone (owner, 2026-10-03: not needed — the diamonds
// carry the signal and the suite card shows the trend).
// Triple ◆ (owner, 2026-10-05): Bravo + Echo + Tango all bull (or all bear)
// within 2 bars — one labelled diamond on price ("3") and a vertical band
// through every pane. Reclaim zone: Bravo's basis ± ½ ATR shaded on price.
export const LAYERS = [
  ['triple', 'Triple ◆'],
  ['zone', 'Reclaim zone'],
  ['bravoSignals', 'Bravo ◆'],
  ['exits', 'Exits'],
  ['swings', 'Swing lows'],
  ...(FEATURES.hardening ? [['hardening', 'Hardening ★']] : []),
]
const PRICE_H = 340
const SUB_H = 112
// The range / interval row inside the price pane, under its dates (owner,
// 2026-10-16: the row sat below the indicator panes, not under the chart).
const FOOTER_H = 50
// Header strip above each pane's data (title + live values), px.
// Two rows over the price pane: averages, then the bar's OHLC + volume.
const HEADER_PRICE = 64
const HEADER_SUB = 30
export const PANE_TITLES = {
  price: 'Price', dist: '% vs 200-day', rsi: 'RSI 14', macd: 'MACD 12·26·9', ivr: 'IV Rank',
  ivhv: 'IV vs HV 20', echo: 'Echo', tango: 'Tango', conf: 'Confluence',
}
const CONF_NAMES = { zone: 'Zone', bravo: 'Bravo', echo: 'Echo', tango: 'Tango', macd: 'MACD', ext: 'Extended',
  'bravo↓': 'Bravo↓', 'echo↓': 'Echo↓', 'tango↓': 'Tango↓', 'macd↓': 'MACD↓' }
const SHOW_DAYS = 504 // two years of trading days in view by default
// "% vs 200-day" reads "% vs 200-week" on weekly bars, etc.
export function paneTitle(k, tf = '1d') {
  if (k === 'dist' && tf === '1wk') return '% vs 200-week'
  if (k === 'dist' && tf === '1mo') return '% vs 200-month'
  if (k === 'dist' && INTRADAY_TF.has(tf)) return '% vs 200-bar'
  return PANE_TITLES[k]
}

// "Zone 412.10–418.40 · above · reclaim 418.40": where price sits vs the
// reclaim zone and the level a weekly close has to clear.
function zoneLegend(bar, lo, hi) {
  const c = bar?.c
  const where = c == null ? '' : c > hi ? 'above' : c < lo ? 'below' : 'inside'
  return { label: 'Zone', value: `${fmt(lo)}–${fmt(hi)} · ${where}${c != null && c <= hi ? ` · reclaim ${fmt(hi)}` : ''}`,
    cls: where === 'above' ? 'text-suite-bull' : where === 'below' ? 'text-suite-bear' : 'text-subtle', swatch: 'bg-suite-bull/60' }
}

const fmt = (v, d = 2) => (v == null || !Number.isFinite(v) ? '—' : v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }))
const pct = (v, d = 1) => (v == null ? '—' : `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(d)}%`)
const vol = (v) => (v == null || !Number.isFinite(v) ? '—' : v >= 1e9 ? `${(v / 1e9).toFixed(2)}B` : v >= 1e6 ? `${(v / 1e6).toFixed(1)}M` : v >= 1e3 ? `${(v / 1e3).toFixed(0)}K` : String(Math.round(v)))
// The bar under the crosshair (owner, 2026-10-07): three rows —
// Open · Close, Low · High, then Vol with its % change from the previous
// bar's volume and Price, the close's % change from the previous close.
function barLegend(bars, i) {
  const b = i == null ? null : bars?.[i]
  if (!b) return []
  const prev = i > 0 ? bars[i - 1] : null
  const tone = (x) => (x == null ? 'text-subtle' : x >= 0 ? 'text-green-400' : 'text-rose-300')
  const pc = prev?.c > 0 && Number.isFinite(b.c) ? ((b.c / prev.c) - 1) * 100 : null
  const vc = prev?.v > 0 && Number.isFinite(b.v) ? ((b.v / prev.v) - 1) * 100 : null
  return [
    [{ label: 'Open', value: fmt(b.o) }, { label: 'Close', value: fmt(b.c) }],
    [{ label: 'Low', value: fmt(b.l) }, { label: 'High', value: fmt(b.h) }],
    [{ label: 'Vol', value: vol(b.v), sub: vc == null ? null : pct(vc, 0), subCls: tone(vc) },
      { label: 'Price', value: pc == null ? '—' : pct(pc, 2), cls: tone(pc) }],
  ]
}

// Range buttons (owner, 2026-10-16: "the capabilities of Robinhood"): the
// window shown, by calendar span from the latest bar; YTD from Jan 1; Max
// = every bar loaded. Pinch / drag still zoom and pan freely after.
export const RANGES = [['1D', { d: 1 }], ['1W', { d: 7 }], ['1M', { m: 1 }], ['3M', { m: 3 }], ['6M', { m: 6 }], ['YTD', 'ytd'], ['1Y', { m: 12 }], ['2Y', { m: 24 }], ['5Y', { m: 60 }], ['Max', 'max']]
// Bar time → ms. Daily bars carry 'YYYY-MM-DD'; intraday bars unix seconds
// of New York wall-clock time read as UTC (so UTC getters read ET).
export const msOf = (t) => (typeof t === 'number' ? t * 1000 : Date.parse(`${String(t).slice(0, 10)}T00:00:00Z`))
const isoOf = (t) => new Date(msOf(t)).toISOString()
export const INTRADAY_TF = new Set(['5m', '15m', '60m'])
// First bar index of a range on these bars (at least 8 bars in view).
export function rangeStart(bars, key) {
  const n = bars?.length ?? 0
  if (!n) return 0
  const spec = RANGES.find(([k]) => k === key)?.[1]
  if (spec == null || spec === 'max') return 0
  const last = new Date(msOf(bars[n - 1].t))
  const y = last.getUTCFullYear(), mo = last.getUTCMonth(), d = last.getUTCDate()
  // 1D = the latest bar's trading day.
  const start = spec === 'ytd' ? Date.UTC(y, 0, 1) : spec.d === 1 ? Date.UTC(y, mo, d) : spec.d ? Date.UTC(y, mo, d - spec.d) : Date.UTC(y, mo - spec.m, d)
  let i = n - 1
  while (i > 0 && msOf(bars[i - 1].t) >= start) i--
  return Math.max(0, Math.min(i, n - 8))
}
const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
// A lightweight-charts time ('YYYY-MM-DD', { year, month, day } or unix seconds) → parts.
function dayParts(t) {
  if (t && typeof t === 'object') return { y: t.year, m: t.month, d: t.day }
  const dt = new Date(msOf(t))
  return { y: dt.getUTCFullYear(), m: dt.getUTCMonth() + 1, d: dt.getUTCDate(), hh: dt.getUTCHours(), mm: dt.getUTCMinutes(), intraday: typeof t === 'number' }
}
const clock = (hh, mm) => `${((hh + 11) % 12) + 1}:${String(mm).padStart(2, '0')} ${hh < 12 ? 'AM' : 'PM'}`
// The crosshair's date tag: "Tue, Oct 14, 2026" / "Tue, Oct 14 · 10:35 AM" /
// "Week of Oct 13, 2026" / "October 2026".
function crosshairDate(t, tf) {
  const p = dayParts(t)
  if (!p.y) return ''
  if (tf === '1mo') return new Date(Date.UTC(p.y, p.m - 1, 1)).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' })
  const dow = DOW[new Date(Date.UTC(p.y, p.m - 1, p.d)).getUTCDay()]
  if (p.intraday) return `${dow}, ${MONTH_SHORT[p.m - 1]} ${p.d} · ${clock(p.hh, p.mm)}`
  return tf === '1wk' ? `Week of ${MONTH_SHORT[p.m - 1]} ${p.d}, ${p.y}` : `${dow}, ${MONTH_SHORT[p.m - 1]} ${p.d}, ${p.y}`
}

// Bar intervals the chart can draw. Weekly / monthly (owner, 2026-10-03:
// the candles follow the Signal suite's timeframe) run the same indicator
// math on those bars — 50 / 200-week averages, weekly RSI and MACD — and
// drop what only exists daily: the buy-zone shading and arrows, the IV
// panes and the weekly-50-on-days line.
export const INTERVALS = {
  '5m': { unit: '', show: 78, jump: 39 },
  '15m': { unit: '', show: 130, jump: 52 },
  '60m': { unit: '', show: 140, jump: 70 },
  '1d': { unit: '', show: SHOW_DAYS, jump: 63 },
  '1wk': { unit: 'W', show: 260, jump: 26 },
  '1mo': { unit: 'M', show: 120, jump: 12 },
}
export const DAILY_ONLY_PANES = new Set(['ivr', 'ivhv', 'conf'])
// A date row under every pane but the last (which has the chart's own axis).
const DATE_ROW = 16

export default function EntryChart({ bars, model, suite, conf = null, suiteLabel = null, panes, layers = [], onHover, onExpand, focus = null, fill = null, jump = null, tf = '1d', plain = false, range = null, style = 'candles', pins = null, fib = null, picking = false, onPick = null, priceFooter = null, valueLevels = null, clean = false }) {
  const iv = INTERVALS[tf] ?? INTERVALS['1d']
  const daily = tf === '1d'
  const box = useRef(null)
  const hoverRef = useRef(onHover)
  hoverRef.current = onHover
  const rangeRef = useRef(null)      // keeps zoom / pan across rebuilds
  const rejRef = useRef(null)        // the rejection-levels primitive, redrawn when the range changes
  // Rejection levels (owner, 2026-10-28): prices the bars pushed into and closed back away
  // from with a wick, 2+ times, counted inside the selected range (from = its first bar) —
  // the nearest 3 each side within 35% of the last close. Red = above the last close, green =
  // below; dashed at 2 rejections, solid at 3+; each line starts at its first rejection.
  const drawRejections = (from) => {
    const r = rejRef.current
    if (!r || !bars?.length) return
    const { t } = r
    const lv = nearestLevels(rejectionLevels(bars, undefined, { from }), bars[bars.length - 1].c)
    r.prim.setLevels(lv.length ? {
      from: null, font: r.font, labelBg: alpha(t.bg, 0.85),
      levels: lv.map((l) => {
        const c = l.role === 'resistance' ? t.down : t.up
        return { price: l.price, from: bars[l.first].t, kind: 'rejection', color: alpha(c, l.touches >= 4 ? 0.85 : l.touches === 3 ? 0.65 : 0.45), labelColor: c, dash: l.touches >= 3 ? [] : [3, 3], width: l.touches >= 4 ? 1.5 : 1, text: `${l.role === 'resistance' ? 'Ceiling' : 'Floor'} ${l.price.toFixed(2)} · ${l.touches}×` }
      }),
    } : null)
  }
  // Value levels (owner, 2026-12-02; layer 'value'): the prices a company's own numbers put
  // under the stock — 15× / 10× cash flow, book value, the 52-week low (utils/valueLevels.js,
  // passed in as `valueLevels`: [{ key, label, price }]). Gold dashed lines across the whole
  // chart (the 52-week low dotted), labelled at the right end like the rejection levels; a
  // level outside the price scale simply isn't in view — the Value levels card lists them all.
  // The stock's own 5-year range (keys own…: low / typical / high multiple on today's figure)
  // draws fainter and finely dashed, so the two sets read apart; so does its group's
  // typical multiple (key peerMid).
  const valRef = useRef(null)
  const drawValue = () => {
    const r = valRef.current
    if (!r) return
    const lv = valueLevels ?? []
    r.prim.setLevels(lv.length ? {
      from: null, font: r.font, labelBg: alpha(r.t.bg, 0.85),
      levels: lv.map((l) => {
        // Where a Fib level and a value level line up (utils/fibValue.js): one bright
        // solid line at the midpoint, over the two it joins.
        if (l.key.startsWith('match')) return { price: l.price, kind: 'value', color: r.t.goldHi, labelColor: r.t.goldHi, dash: [], width: 2.5, text: `${l.label} ${fmt(l.price)}` }
        const own = l.key.startsWith('own') || l.key.startsWith('peer')
        return { price: l.price, kind: 'value', color: alpha(r.t.gold, own ? 0.4 : 0.7), labelColor: own ? r.t.goldHi : r.t.gold, dash: own ? [2, 4] : l.key === 'low' ? [1, 3] : [6, 4], width: 1, text: `${l.label} ${fmt(l.price)}` }
      }),
    } : null)
  }
  const chartRef = useRef(null)
  const holdRef = useRef(0)
  const priceHeadRef = useRef(null) // the price pane's header (it wraps on phones)
  const [hover, setHover] = useState(null)
  const [tops, setTops] = useState([])
  const [ticks, setTicks] = useState([])
  // Drawing tools (owner, 2026-10-16: Measure / Fibonacci on this chart):
  // the live price series for pins + Fib lines, and the tap handler.
  const toolsRef = useRef(null)
  const pickRef = useRef({ picking, onPick })
  pickRef.current = { picking, onPick }
  const [toolsVersion, setToolsVersion] = useState(0)
  const shown = focus ? [focus] : ['price', ...SUB_PANES.map(([k]) => k).filter((k) => panes.includes(k) && (daily || !DAILY_ONLY_PANES.has(k)))]
  const showPrice = shown[0] === 'price'
  // The footer sits inside the price pane when panes follow it; with the
  // price pane alone it simply follows the chart.
  const footerIn = !!priceFooter && !focus && showPrice && shown.length > 1
  const priceH = PRICE_H + (footerIn ? FOOTER_H : 0)
  const height = fill ?? (showPrice ? priceH : 0) + (shown.length - (showPrice ? 1 : 0)) * SUB_H
  const key = `${shown.join(',')}|${layers.join(',')}|${tf}|${style}|${clean ? 'clean' : ''}`
  // 20-bar average on whatever bars are drawn (daily, weekly, monthly, intraday).
  const s20 = useMemo(() => (bars?.length ? sma(bars.map((b) => b.c), 20) : []), [bars])

  useEffect(() => {
    const el = box.current
    if (!el || !bars?.length || !model) return undefined
    const on = (k) => layers.includes(k) && suite
    const t = {
      up: token('--color-green-400'), down: token('--color-red-400'), gold: token('--color-amber-400'),
      suiteBull: token('--color-suite-bull'), suiteBear: token('--color-suite-bear'), bg: token('--color-bg'),
      goldHi: token('--color-amber-200'), fg: token('--color-fg'), muted: token('--color-muted'),
      subtle: token('--color-subtle'), faint: token('--color-faint'), border: token('--color-border'), borderHi: token('--color-border-hover'),
      violet: token('--color-confluence'), ma20: token('--color-ma20'),
    }
    const chart = createChart(el, {
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: 'transparent' },
        // Axis numbers in the secondary-text grey (muted was too dim on phones).
        textColor: t.subtle, fontSize: 11, fontFamily: getComputedStyle(el).fontFamily,
        attributionLogo: false,
        panes: { separatorColor: t.borderHi, separatorHoverColor: t.borderHi, enableResize: false },
      },
      grid: { vertLines: { visible: false }, horzLines: { color: alpha(t.faint, 0.55) } },
      rightPriceScale: { borderVisible: false, minimumWidth: 56 },
      // Dates in full (owner, 2026-10-16: "the dates on the x axis are
      // detailed"): ticks read "2026" / "Oct" / "Oct 14"; the crosshair tag
      // reads "Tue, Oct 14, 2026" (weekly: "Week of …", monthly: "October 2026").
      timeScale: {
        borderVisible: false, rightOffset: 4, minBarSpacing: 0.5,
        tickMarkFormatter: (time, type) => {
          const { y, m, d, hh, mm } = dayParts(time)
          if (type === TickMarkType.Year) return String(y)
          if (type === TickMarkType.Month) return MONTH_SHORT[m - 1]
          if (type === TickMarkType.Time || type === TickMarkType.TimeWithSeconds) return clock(hh, mm)
          return `${MONTH_SHORT[m - 1]} ${d}`
        },
        timeVisible: INTRADAY_TF.has(tf), secondsVisible: false,
      },
      localization: { locale: 'en-US', timeFormatter: (time) => crosshairDate(time, tf) },
      crosshair: {
        mode: CrosshairMode.Magnet,
        vertLine: { color: t.subtle, width: 1, style: LineStyle.Dashed, labelBackgroundColor: t.border },
        horzLine: { color: t.subtle, width: 1, style: LineStyle.Dashed, labelBackgroundColor: t.border },
      },
      // Let the page scroll on a vertical swipe; horizontal drag pans.
      handleScroll: { vertTouchDrag: false },
      handleScale: { axisPressedMouseMove: false },
    })
    chartRef.current = chart
    const time = bars.map((b) => b.t)
    const line = (arr, i0 = 0) => arr.map((v, i) => (v == null ? { time: time[i] } : { time: time[i], value: v })).slice(i0)
    const quiet = { lastValueVisible: false, priceLineVisible: false, crosshairMarkerVisible: false }
    const paneOf = (k) => shown.indexOf(k)
    // The first series in each pane carries that pane's event bands.
    const firstSeries = []
    const bands = []   // Triple event columns, drawn through every pane
    const addS = (type, opts, pi) => { const sr = chart.addSeries(type, opts, pi); if (!firstSeries[pi]) firstSeries[pi] = sr; return sr }
    // Create every pane up front, in order: the library appends a pane when
    // a series asks for an index past the last one, so adding a lower pane's
    // series first would land it in the wrong slot.
    for (let k = 1; k < shown.length; k++) chart.addPane(true)

    // Price pane ---------------------------------------------------------
    if (showPrice) {
    // Buy-zone shading: full-height columns on signal days, its own scale.
    const zone = addS(HistogramSeries, { ...quiet, priceScaleId: 'zone', base: 0 }, 0)
    chart.priceScale('zone', 0).applyOptions({ visible: false, scaleMargins: { top: 0, bottom: 0 } })
    zone.setData(bars.map((b, i) => (daily && !plain && model.cond[i]?.all
      ? { time: b.t, value: 1, color: alpha(t.up, 0.13) }
      : { time: b.t })))

    // Candles, or a Robinhood-style line of closes (owner, 2026-10-16), green
    // or red by the move over the bars loaded.
    const lineUp = bars[bars.length - 1].c >= bars[0].c
    const candles = style === 'line'
      ? addS(LineSeries, { color: lineUp ? t.up : t.down, lineWidth: 2, priceLineColor: t.subtle, priceLineStyle: LineStyle.Dotted, crosshairMarkerRadius: 4 }, 0)
      : addS(CandlestickSeries, {
        upColor: t.up, downColor: t.down, wickUpColor: t.up, wickDownColor: t.down, borderVisible: false,
        priceLineColor: t.subtle, priceLineStyle: LineStyle.Dotted,
      }, 0)
    candles.setData(style === 'line'
      ? bars.map((b) => ({ time: b.t, value: b.c }))
      : bars.map((b) => ({ time: b.t, open: b.o, high: b.h, low: b.l, close: b.c })))
    // Volume bars along the bottom fifth of the price pane, coloured by the bar's direction.
    if (!clean && bars.some((b) => b.v > 0)) {
      const volS = addS(HistogramSeries, { ...quiet, priceScaleId: 'vol', priceFormat: { type: 'volume' } }, 0)
      chart.priceScale('vol', 0).applyOptions({ visible: false, scaleMargins: { top: 0.82, bottom: 0 } })
      volS.setData(bars.map((b) => ({ time: b.t, value: b.v || 0, color: alpha(b.c >= b.o ? t.up : t.down, 0.35) })))
    }
    chart.priceScale('right', 0).applyOptions({ scaleMargins: { top: 0.06, bottom: 0.08 } })

    // Reclaim zone: Bravo's basis ± ½ ATR, filled between its edges (blue
    // while the trend regime is bull, red while bear, grey otherwise).
    if (on('zone') && suite.bravo.zoneLow) {
      const zf = new ZoneFill({ fill: alpha(t.suiteBull, 0.12), edge: alpha(t.suiteBull, 0.5) })
      candles.attachPrimitive(zf)
      zf.setPoints(bars.map((b, i) => ({ time: b.t, lo: suite.bravo.zoneLow[i], hi: suite.bravo.zoneHigh[i] })))
    }

    // Clean view (owner, 2026-12-04): candles, Fibonacci and value lines only —
    // no averages, volume or cross markers.
    if (daily && !clean) {
      const wema = addS(LineSeries, { ...quiet, color: alpha(t.fg, 0.7), lineWidth: 1, lineStyle: LineStyle.Dashed }, 0)
      wema.setData(line(model.wema))
    }
    if (!clean) {
      const s20line = addS(LineSeries, { ...quiet, color: t.ma20, lineWidth: 1 }, 0)
      s20line.setData(line(s20))
      const s50 = addS(LineSeries, { ...quiet, color: t.gold, lineWidth: 1.5 }, 0)
      s50.setData(line(model.s50))
      const s200 = addS(LineSeries, { ...quiet, color: t.up, lineWidth: 3 }, 0)
      s200.setData(model.s200.map((v, i) => (v == null ? { time: time[i] }
        : { time: time[i], value: v, color: model.slope200[i] == null ? t.subtle : model.slope200[i] > 0 ? t.up : t.down })))
    }

    if (on('bravo')) {
      const band = { ...quiet, color: alpha(t.subtle, 0.45), lineWidth: 1, lineType: LineType.WithSteps }
      addS(LineSeries, band, 0).setData(line(suite.bravo.upperBand))
      addS(LineSeries, band, 0).setData(line(suite.bravo.lowerBand))
      addS(LineSeries, { ...quiet, color: alpha(t.subtle, 0.6), lineWidth: 1, lineStyle: LineStyle.Dotted, lineType: LineType.WithSteps }, 0).setData(line(suite.bravo.basis))
      addS(LineSeries, { ...quiet, color: t.goldHi, lineWidth: 1.5, lineType: LineType.WithSteps }, 0).setData(line(suite.bravo.fast))
    }

    const signalSet = new Set(daily ? model.signals : [])
    const markers = []
    const stars = (n) => '★'.repeat(n)
    if (FEATURES.hardening && on('hardening')) {
      for (const sg of suite.signals) {
        if (sg.i < 0) continue // before the daily bars (weekly / monthly history)
        markers.push(sg.side === 'bull'
          ? { time: time[sg.i], position: 'belowBar', shape: 'arrowUp', color: t.gold, size: 1.5, text: stars(sg.stars) }
          : { time: time[sg.i], position: 'aboveBar', shape: 'arrowDown', color: t.down, size: 1.5, text: stars(sg.stars) })
      }
    }
    // Bravo signals: solid diamonds with a B — blue under the candle when its
    // bull trend turns on, red above when the bear one does. Exits: hollow
    // red diamonds above the candle with the reason inside (E / T / B),
    // stacked over a Bravo bear diamond on the same day.
    const priceDiamonds = []
    const bravoBearDays = new Set()
    if (on('bravoSignals')) {
      suite.bravo.bullOn.forEach((f, i) => { if (f) priceDiamonds.push({ time: time[i], price: bars[i].l, offset: 15, color: t.suiteBull, label: 'B' }) })
      suite.bravo.bearOn.forEach((f, i) => { if (f) { bravoBearDays.add(i); priceDiamonds.push({ time: time[i], price: bars[i].h, offset: -15, color: t.suiteBear, label: 'B' }) } })
    }
    if (on('exits')) {
      for (const x of suite.exits) {
        if (x.i < 0) continue
        priceDiamonds.push({ time: time[x.i], price: bars[x.i].h, offset: bravoBearDays.has(x.i) ? -36 : -15, color: t.suiteBear, label: x.why.join(''), hollow: true })
      }
    }
    // Triple ◆: a bigger diamond with a 3 inside — under the candle (bull),
    // above it (bear), past any Bravo diamond on the same bar.
    const triple = on('triple') ? tripleEvents(suite, 2) : null
    if (triple) {
      triple.bull.forEach((f, i) => { if (!f) return
        priceDiamonds.push({ time: time[i], price: bars[i].l, offset: suite.bravo.bullOn[i] ? 38 : 16, color: t.suiteBull, label: '3' })
        bands.push({ time: time[i], color: alpha(t.suiteBull, 0.14) }) })
      triple.bear.forEach((f, i) => { if (!f) return
        priceDiamonds.push({ time: time[i], price: bars[i].h, offset: bravoBearDays.has(i) ? -38 : -16, color: t.suiteBear, label: '3' })
        bands.push({ time: time[i], color: alpha(t.suiteBear, 0.14) }) })
    }
    if (priceDiamonds.length) {
      const pd = new DiamondMarkers({ outline: t.bg, size: 7 })
      candles.attachPrimitive(pd)
      pd.setPoints(priceDiamonds)
    }
    if (!clean) for (const i of model.golden) markers.push({ time: time[i], position: 'aboveBar', shape: 'circle', color: t.gold, text: 'Golden cross', size: 1 })
    if (!clean) for (const i of model.death) markers.push({ time: time[i], position: 'aboveBar', shape: 'circle', color: t.down, text: 'Death cross', size: 1 })
    // Buy-zone arrows and MACD confirmations: daily only (off when plain —
    // the buy-zone rule is sunset with the signal suite).
    if (daily && !plain) {
      for (const i of model.confirms) {
        if (!signalSet.has(i)) markers.push({ time: time[i], position: 'belowBar', shape: 'circle', color: alpha(t.up, 0.45), size: 0.6 })
      }
      for (const i of model.signals) {
        markers.push({ time: time[i], position: 'belowBar', shape: 'arrowUp', color: t.up, size: signalSet.has(i - 1) ? 0.8 : 1.2 })
      }
    }
    // Swing lows / highs (hindsight — they grade the signals, never feed them).
    if (conf && layers.includes('swings')) {
      for (const i of conf.swings.lows) markers.push({ time: time[i], position: 'belowBar', shape: 'circle', color: t.violet, size: 0.7 })
      for (const i of conf.swings.highs) markers.push({ time: time[i], position: 'aboveBar', shape: 'circle', color: alpha(t.subtle, 0.8), size: 0.6 })
    }
    markers.sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : 0))
    createSeriesMarkers(candles, markers)
    // Rejection levels (owner, 2026-10-28): prices the bars pushed into and
    // closed back away from with a wick, 2+ times — the nearest few each side. Red = above the last
    // close, green = below; dashed at 2 rejections, solid at 3+; the label
    // counts them. Drawn like the Fibonacci lines (no axis tags).
    if (layers.includes('rejections')) {
      const rej = new FibLevels()
      candles.attachPrimitive(rej)
      rejRef.current = { prim: rej, font: getComputedStyle(el).fontFamily, t }
      drawRejections(range ? rangeStart(bars, range.key) : Math.max(0, bars.length - iv.show))
    } else rejRef.current = null
    // Value levels: drawn by the effect below, so a late answer never rebuilds the chart.
    if (layers.includes('value')) {
      const val = new FibLevels()
      candles.attachPrimitive(val)
      valRef.current = { prim: val, font: getComputedStyle(el).fontFamily, t }
    } else valRef.current = null
    const fibPrim = new FibLevels()
    candles.attachPrimitive(fibPrim)
    toolsRef.current = { candles, markers: createSeriesMarkers(candles, []), line: null, fib: fibPrim, font: getComputedStyle(el).fontFamily, t }
    }

    // Sub-panes ----------------------------------------------------------
    const fixed = (lo, hi) => () => ({ priceRange: { minValue: lo, maxValue: hi } })
    // 0–100 scales: blank tick labels past the ends (the header strip sits above 100).
    const pct100 = (v) => (v > 100.5 || v < -0.5 ? '' : v.toFixed(0))
    const p = model.params
    if (paneOf('dist') >= 0) {
      const pi = paneOf('dist')
      // The ±band: a flat line at +band filled down to a baseline at −band.
      if (daily) {
        addS(BaselineSeries, {
          ...quiet, baseValue: { type: 'price', price: -p.bandPct }, lineWidth: 1, lineStyle: LineStyle.Dotted,
          topLineColor: alpha(t.up, 0.35), topFillColor1: alpha(t.up, 0.08), topFillColor2: alpha(t.up, 0.08),
          bottomLineColor: 'transparent', bottomFillColor1: 'transparent', bottomFillColor2: 'transparent',
        }, pi).setData(bars.map((b) => ({ time: b.t, value: p.bandPct })))
      }
      const d = addS(BaselineSeries, {
        ...quiet, lastValueVisible: true, baseValue: { type: 'price', price: 0 }, lineWidth: 1.5,
        topLineColor: t.up, topFillColor1: alpha(t.up, 0.22), topFillColor2: alpha(t.up, 0.02),
        bottomLineColor: t.down, bottomFillColor1: alpha(t.down, 0.02), bottomFillColor2: alpha(t.down, 0.22),
        priceFormat: { type: 'custom', formatter: (v) => `${v.toFixed(0)}%` },
      }, pi)
      d.setData(line(model.dist))
    }
    if (paneOf('rsi') >= 0) {
      const r = addS(LineSeries, {
        ...quiet, lastValueVisible: true, color: t.fg, lineWidth: 1.5, autoscaleInfoProvider: fixed(0, 100),
        priceFormat: { type: 'custom', formatter: pct100 },
      }, paneOf('rsi'))
      r.setData(line(model.rsi))
      r.createPriceLine({ price: 70, color: alpha(t.down, 0.6), lineWidth: 1, lineStyle: LineStyle.Dotted, axisLabelVisible: false })
      r.createPriceLine({ price: 30, color: alpha(t.up, 0.6), lineWidth: 1, lineStyle: LineStyle.Dotted, axisLabelVisible: false })
      if (daily) r.createPriceLine({ price: p.rsiLevel, color: t.gold, lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: true, axisLabelColor: alpha(t.gold, 0.85), axisLabelTextColor: '#000' })
    }
    if (paneOf('macd') >= 0) {
      const pi = paneOf('macd')
      addS(HistogramSeries, { ...quiet, base: 0 }, pi)
        .setData(model.macd.hist.map((v, i) => (v == null ? { time: time[i] }
          : { time: time[i], value: v, color: alpha(v >= 0 ? t.up : t.down, (model.macd.hist[i - 1] != null && Math.abs(v) < Math.abs(model.macd.hist[i - 1])) ? 0.35 : 0.7) })))
      addS(LineSeries, { ...quiet, lastValueVisible: true, color: t.gold, lineWidth: 1.5 }, pi).setData(line(model.macd.line))
      addS(LineSeries, { ...quiet, color: t.subtle, lineWidth: 1 }, pi).setData(line(model.macd.signal))
    }
    if (paneOf('ivr') >= 0) {
      const s = addS(LineSeries, {
        ...quiet, lastValueVisible: true, color: t.gold, lineWidth: 1.5, autoscaleInfoProvider: fixed(0, 100),
        priceFormat: { type: 'custom', formatter: pct100 },
      }, paneOf('ivr'))
      s.setData(line(model.ivRank))
      s.createPriceLine({ price: p.ivRankMax, color: t.up, lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: true, axisLabelColor: alpha(t.up, 0.85), axisLabelTextColor: '#000' })
    }
    if (paneOf('ivhv') >= 0) {
      const pi = paneOf('ivhv')
      const pf = { type: 'custom', formatter: (v) => `${(v * 100).toFixed(0)}%` }
      addS(LineSeries, { ...quiet, lastValueVisible: true, color: t.subtle, lineWidth: 1.5, priceFormat: pf }, pi).setData(line(model.hv))
      addS(LineSeries, {
        ...quiet, lastValueVisible: true, color: t.gold, lineWidth: 1.5, priceFormat: pf,
        pointMarkersVisible: model.iv.filter((x) => x != null).length < 60, pointMarkersRadius: 2,
      }, pi).setData(line(model.iv))
    }

    // Echo / Tango: the line around zero, the adaptive rails as steps, and
    // the pillar's diamonds (dots) on the rail they crossed.
    const osc = (k, o) => {
      if (!suite || paneOf(k) < 0) return
      const pi = paneOf(k)
      const rail = { ...quiet, color: alpha(t.subtle, 0.55), lineWidth: 1, lineType: LineType.WithSteps, lineStyle: LineStyle.Dashed }
      addS(LineSeries, rail, pi).setData(line(o.upper))
      addS(LineSeries, rail, pi).setData(line(o.lower))
      const ln = addS(BaselineSeries, {
        ...quiet, lastValueVisible: true, baseValue: { type: 'price', price: 0 }, lineWidth: 1.5, lineType: LineType.WithSteps,
        topLineColor: t.suiteBull, topFillColor1: alpha(t.suiteBull, 0.6), topFillColor2: alpha(t.suiteBull, 0.12),
        bottomLineColor: t.suiteBear, bottomFillColor1: alpha(t.suiteBear, 0.12), bottomFillColor2: alpha(t.suiteBear, 0.55),
        priceFormat: { type: 'custom', formatter: (v) => v.toFixed(0) },
      }, pi)
      ln.setData(line(o.line))
      // The pillar's signals in a lane along the pane's bottom: blue diamonds (bull), red (bear).
      const pts = []
      o.bull.forEach((f, i) => { if (f) pts.push({ time: time[i], color: t.suiteBull }) })
      o.bear.forEach((f, i) => { if (f) pts.push({ time: time[i], color: t.suiteBear }) })
      // Keep the lane above the pane's date row (every pane but the last).
      const dia = new DiamondMarkers({ outline: t.bg, lane: true, size: 8, laneOffset: pi < shown.length - 1 ? DATE_ROW : 0 })
      ln.attachPrimitive(dia)
      dia.setPoints(pts)
    }
    osc('echo', suite?.echo)
    osc('tango', suite?.tango)

    // Confluence: buy signals agreeing (lows) up, sell signals (extended
    // highs) down — each 0–5 over the last N bars. Bigger = more agreement.
    if (conf && paneOf('conf') >= 0) {
      const pi = paneOf('conf')
      const buyTone = (sc) => (sc >= 4 ? t.up : sc === 3 ? t.violet : sc === 2 ? alpha(t.violet, 0.5) : alpha(t.subtle, 0.35))
      const sellTone = (sc) => (sc >= 4 ? t.down : sc === 3 ? t.suiteBear : sc === 2 ? alpha(t.suiteBear, 0.5) : alpha(t.subtle, 0.35))
      const fmt5 = { type: 'custom', formatter: (x) => (Math.abs(x) > 5.2 ? '' : Math.abs(x).toFixed(0)) }
      const hb = addS(HistogramSeries, { ...quiet, lastValueVisible: true, base: 0, autoscaleInfoProvider: fixed(-5, 5), priceFormat: fmt5 }, pi)
      hb.setData(conf.buy.series.map((c, i) => (c.score ? { time: time[i], value: c.score, color: buyTone(c.score) } : { time: time[i], value: 0 })))
      const hs = addS(HistogramSeries, { ...quiet, lastValueVisible: true, base: 0, autoscaleInfoProvider: fixed(-5, 5), priceFormat: fmt5 }, pi)
      hs.setData(conf.sell.series.map((c, i) => (c.score ? { time: time[i], value: -c.score, color: sellTone(c.score) } : { time: time[i], value: 0 })))
      hb.createPriceLine({ price: 3, color: alpha(t.violet, 0.6), lineWidth: 1, lineStyle: LineStyle.Dotted, axisLabelVisible: false })
      hb.createPriceLine({ price: -3, color: alpha(t.suiteBear, 0.6), lineWidth: 1, lineStyle: LineStyle.Dotted, axisLabelVisible: false })
    }

    // Indicator panes: little padding, so 0–100 scales stay 0–100 when tall.

    // Triple bands through every pane (the price pane too).
    if (showPrice && bands.length) {
      firstSeries.forEach((sr) => { if (!sr) return; const vb = new VerticalBands(); sr.attachPrimitive(vb); vb.setBands(bands) })
    }

    // Pane heights: price first, the rest equal.
    const all = chart.panes()
    all.forEach((pane, i) => pane.setStretchFactor(i === 0 && showPrice ? priceH / SUB_H : 1))

    // Zoom: keep the last view on rebuilds; default to the last two years.
    const n = bars.length
    // A new interval starts from its default window (bar indexes differ).
    if (rangeRef.current?.tf !== tf) rangeRef.current = null
    chart.timeScale().setVisibleLogicalRange(rangeRef.current ?? { from: range ? rangeStart(bars, range.key) : Math.max(0, n - iv.show), to: n - 1 + 4 })

    // Date rows under the panes: month (or year) starts in view, at least
    // 64px apart — the same kind of labels as the chart's own axis.
    const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
    let tickRaf = 0
    const computeTicks = () => {
      tickRaf = 0
      const r = chart.timeScale().getVisibleLogicalRange()
      if (!r) return
      const from = Math.max(1, Math.ceil(r.from))
      const to = Math.min(n - 1, Math.floor(r.to))
      const span = to >= from ? (msOf(bars[to].t) - msOf(bars[from].t)) / 86400000 : 0
      const intraday = typeof bars[0]?.t === 'number'
      // Years first (always labelled when they fit), then months in the gaps
      // when the view is under two years, then days (each week's first day
      // under ~5 months; every day on intraday bars), then times of day on
      // intraday views under ~2 days.
      const years = []
      const months = []
      const days = []
      const hours = []
      for (let k = from; k <= to; k++) {
        const a = isoOf(bars[k - 1].t)
        const b = isoOf(bars[k].t)
        const x = chart.timeScale().logicalToCoordinate(k)
        if (x == null) continue
        const dayLabel = `${MONTHS[+b.slice(5, 7) - 1]} ${+b.slice(8, 10)}`
        if (a.slice(0, 4) !== b.slice(0, 4)) years.push({ x, label: b.slice(0, 4), strong: true })
        else if (a.slice(5, 7) !== b.slice(5, 7)) months.push({ x, label: MONTHS[+b.slice(5, 7) - 1], q: (+b.slice(5, 7) - 1) % 3 === 0 })
        else if (intraday && a.slice(0, 10) !== b.slice(0, 10)) days.push({ x, label: dayLabel })
        else if (!intraday && span < 400 && new Date(msOf(bars[k].t)).getUTCDay() < new Date(msOf(bars[k - 1].t)).getUTCDay()) days.push({ x, label: dayLabel })
        else if (intraday && span < 2 && a.slice(11, 13) !== b.slice(11, 13)) hours.push({ x, label: clock(+b.slice(11, 13), +b.slice(14, 16)) })
      }
      const out = []
      const fits = (x, gap = 56) => out.every((o) => Math.abs(o.x - x) >= gap)
      // Denser labels (owner, 2026-10-16: "the x axis date range labels are
      // too large of intervals"): every month that fits, quarter months
      // (Jan / Apr / Jul / Oct) first so a long view reads evenly, then
      // week starts in the gaps under ~13 months.
      for (const y of years) if (fits(y.x)) out.push(y)
      for (const m of months) if (m.q && fits(m.x, 44)) out.push(m)
      for (const m of months) if (!m.q && fits(m.x, 44)) out.push(m)
      for (const d of days) if (fits(d.x, 46)) out.push(d)
      for (const h of hours) if (fits(h.x, 52)) out.push(h)
      setTicks(out)
    }
    const keep = (r) => {
      if (r) rangeRef.current = { ...r, tf }
      if (!tickRaf) tickRaf = requestAnimationFrame(computeTicks)
    }
    chart.timeScale().subscribeVisibleLogicalRangeChange(keep)

    const index = new Map(time.map((x, i) => [x, i]))
    const timeKey = (x) => (x && typeof x === 'object' ? `${x.year}-${String(x.month).padStart(2, '0')}-${String(x.day).padStart(2, '0')}` : x)
    const move = (param) => {
      // Right after a jump the page scrolls under a resting mouse; keep the jump's bar.
      if (Date.now() < holdRef.current) return
      const i = param.time != null ? index.get(timeKey(param.time)) : undefined
      const v = i == null ? null : i
      setHover(v)
      hoverRef.current?.(v)
    }
    chart.subscribeCrosshairMove(move)

    // Legend positions (each pane's top edge).
    // Each pane keeps a header strip (title + values) above its data: the
    // top scale margin is the header's height over the pane's height.
    const measure = () => {
      let y = 0
      const ps = chart.panes()
      ps.forEach((pane, pi) => {
        const h = pane.getHeight()
        if (!h) return
        // The price header wraps to more rows on narrow screens: use its real height.
        const head = shown[pi] === 'price' ? Math.max(HEADER_PRICE, (priceHeadRef.current?.offsetHeight ?? 0) + 12) : HEADER_SUB
        const top = Math.min(0.45, head / h)
        // Echo / Tango keep a signal lane under their line.
        const lane = shown[pi] === 'echo' || shown[pi] === 'tango'
        // Room for the date row under every pane but the last.
        const dates = pi < ps.length - 1 ? DATE_ROW : 0
        const foot = shown[pi] === 'price' && footerIn ? FOOTER_H : 0
        const bottom = shown[pi] === 'price' ? Math.min(0.5, 0.06 + (dates + foot) / h) : Math.min(0.45, ((lane ? LANE_PX + 6 : h * 0.05) + dates) / h)
        chart.priceScale('right', pi).applyOptions({ scaleMargins: { top, bottom } })
        // Volume keeps the bottom sixth above the dates and the footer.
        if (shown[pi] === 'price' && foot) {
          const vb = (dates + foot) / h
          try { chart.priceScale('vol', pi).applyOptions({ scaleMargins: { top: Math.max(0, 1 - vb - 0.16), bottom: vb } }) } catch { /* no volume */ }
        }
        if (shown[pi] === 'price') chart.priceScale('zone', pi).applyOptions({ scaleMargins: { top, bottom: 0 } })
      })
      setTops(ps.map((pane) => { const top = y; y += pane.getHeight() + 1; return top }))
      computeTicks()
    }
    const raf = requestAnimationFrame(measure)
    const ro = new ResizeObserver(() => requestAnimationFrame(measure))
    ro.observe(el)

    // Measure: while picking, a tap drops a pin on that candle's high or low.
    const onClick = (param) => {
      const { picking: on, onPick: pick } = pickRef.current
      const tl = toolsRef.current
      if (!on || !pick || !param.point || !tl) return
      const i = param.time != null ? index.get(timeKey(param.time)) : undefined
      if (i == null) return
      pick(snapPin(bars[i], tl.candles.coordinateToPrice(param.point.y)))
    }
    chart.subscribeClick(onClick)
    setToolsVersion((x) => x + 1)

    return () => {
      cancelAnimationFrame(raf)
      if (tickRaf) cancelAnimationFrame(tickRaf)
      ro.disconnect()
      chart.unsubscribeClick(onClick)
      toolsRef.current = null
      chart.unsubscribeCrosshairMove(move)
      chart.timeScale().unsubscribeVisibleLogicalRangeChange(keep)
      chart.remove()
      chartRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bars, model, suite, conf, key, tf])

  useLayoutEffect(() => { setHover(null) }, [bars])

  // Pins (A, B, joined by a gold line) and Fibonacci levels on the live chart.
  useEffect(() => {
    const chart = chartRef.current
    const tl = toolsRef.current
    if (!chart || !tl) return
    const { candles, markers, t } = tl
    if (tl.line) { try { chart.removeSeries(tl.line) } catch { /* rebuilt */ } tl.line = null }
    const list = pins ?? []
    markers.setMarkers(list.map((pin, k) => ({ time: pin.t, position: 'atPriceMiddle', price: pin.p, shape: 'circle', color: t.gold, size: 1.8, text: k === 0 ? 'A' : 'B' })))
    if (list.length === 2) {
      tl.line = chart.addSeries(LineSeries, { color: t.gold, lineWidth: 2, lastValueVisible: false, priceLineVisible: false, crosshairMarkerVisible: false, pointMarkersVisible: false }, 0)
      tl.line.setData(list.map((pin) => ({ time: pin.t, value: pin.p })))
    }
    // Fibonacci, TradingView-style (owner, 2026-10-16): lines from A to the
    // right edge, labels at their left end, faint bands, the 50–61.8% pocket
    // in gold — no axis tags (they covered the candles and spilled over).
    const levels = (fib ?? []).map((l) => {
      const strong = l.kind === 'retracement' && (l.ratio === 0.5 || l.ratio === 0.618)
      const color = l.kind === 'extension' ? (l.up ? t.up : t.down) : strong ? t.gold : t.subtle
      const end = l.kind === 'retracement' && l.ratio === 0 ? ' · B' : l.kind === 'retracement' && l.ratio === 1 ? ' · A' : ''
      return { price: l.price, kind: l.kind, ratio: l.ratio, color, text: `${l.label}${end}  ${l.price.toFixed(2)}` }
    })
    tl.fib.setLevels(levels.length ? { from: list.length ? list.reduce((m, p) => (msOf(p.t) < msOf(m.t) ? p : m)).t : null, levels, font: tl.font, bandFill: alpha(t.subtle, 0.05), goldFill: alpha(t.gold, 0.14), labelBg: alpha(t.bg, 0.85) } : null)
  }, [pins, fib, toolsVersion])

  // jump = { i, n } (n changes per request): center the view on bar i,
  // about three months either side, and put the crosshair there.
  useEffect(() => {
    const chart = chartRef.current
    if (!chart || !jump || !bars?.length) return
    const r = { from: Math.max(0, jump.i - iv.jump), to: Math.min(bars.length - 1 + 4, jump.i + iv.jump), tf }
    rangeRef.current = r
    holdRef.current = Date.now() + 1200
    chart.timeScale().setVisibleLogicalRange(r)
    setHover(jump.i)
    hoverRef.current?.(jump.i)
  }, [jump, bars, tf, iv.jump])

  // Value levels arrive after the bars (and stay put while the live price ticks).
  useEffect(() => { drawValue() }, [valueLevels, toolsVersion])

  // range = { key, n } (n changes per tap): show that window.
  useEffect(() => {
    const chart = chartRef.current
    if (!chart || !range || !bars?.length) return
    const r = { from: rangeStart(bars, range.key), to: bars.length - 1 + 4, tf }
    rangeRef.current = r
    chart.timeScale().setVisibleLogicalRange(r)
    drawRejections(r.from)
  }, [range, bars, tf])

  // Legends follow the crosshair; off the chart they show the latest day.
  const i = hover ?? (bars?.length ? bars.length - 1 : null)
  const v = (arr) => (i == null ? null : arr?.[i] ?? null)
  const slope = v(model?.slope200)
  const legends = {
    price: clean ? [] : [
      { label: `200${iv.unit}`, value: fmt(v(model?.s200)), cls: slope == null ? 'text-subtle' : slope > 0 ? 'text-green-400' : 'text-rose-300', swatch: slope > 0 ? 'bg-green-400' : 'bg-red-400', thick: true },
      { label: `50${iv.unit}`, value: fmt(v(model?.s50)), cls: 'text-amber-300', swatch: 'bg-amber-400' },
      { label: `20${iv.unit}`, value: fmt(v(s20)), cls: 'text-ma20', swatch: 'bg-ma20' },
      ...(daily ? [{ label: 'W50', value: fmt(v(model?.wema)), cls: 'text-subtle', swatch: 'bg-fg/70', dashed: true }] : []),
      ...(layers.includes('zone') && v(suite?.bravo?.zoneHigh) != null ? [zoneLegend(v(bars), v(suite.bravo.zoneLow), v(suite.bravo.zoneHigh))] : []),
    ],
    dist: [{ label: '', value: pct(v(model?.dist)), cls: v(model?.dist) < 0 ? 'text-rose-300' : 'text-green-400' },
      ...(daily ? [{ label: `±${model?.params.bandPct}% band`, value: '', cls: 'text-muted' }] : [])],
    rsi: [{ label: '', value: fmt(v(model?.rsi), 1), cls: 'text-fg' }],
    macd: [
      { label: '', value: fmt(v(model?.macd.line)), cls: 'text-amber-300', swatch: 'bg-amber-400' },
      { label: '', value: fmt(v(model?.macd.signal)), cls: 'text-subtle', swatch: 'bg-subtle' },
      { label: 'Hist', value: fmt(v(model?.macd.hist)), cls: v(model?.macd.hist) < 0 ? 'text-rose-300' : 'text-green-400' },
    ],
    ivr: [{ label: model?.ivSource === 'iv' ? '' : 'HV stand-in', value: fmt(v(model?.ivRank), 0), cls: v(model?.ivRank) < model?.params.ivRankMax ? 'text-green-400' : 'text-amber-300' }],
    echo: [
      { label: '', value: fmt(v(suite?.echo.line), 1), cls: v(suite?.echo.line) < 0 ? 'text-suite-bear' : 'text-suite-bull' },
      { label: 'rails', value: `${fmt(v(suite?.echo.upper), 0)} / ${fmt(v(suite?.echo.lower), 0)}`, cls: 'text-subtle' },
    ],
    tango: [
      { label: '', value: fmt(v(suite?.tango.line), 1), cls: v(suite?.tango.line) < 0 ? 'text-suite-bear' : 'text-suite-bull' },
      { label: 'rails', value: `${fmt(v(suite?.tango.upper), 0)} / ${fmt(v(suite?.tango.lower), 0)}`, cls: 'text-subtle' },
    ],
    conf: [
      { label: 'Buy', value: v(conf?.buy.series)?.score != null ? `${v(conf?.buy.series).score}/5` : '—', cls: (v(conf?.buy.series)?.score ?? 0) >= 3 ? 'text-confluence' : 'text-subtle' },
      { label: 'Sell', value: v(conf?.sell.series)?.score != null ? `${v(conf?.sell.series).score}/5` : '—', cls: (v(conf?.sell.series)?.score ?? 0) >= 3 ? 'text-suite-bear' : 'text-subtle' },
      { label: [...(v(conf?.buy.series)?.lit ?? []), ...(v(conf?.sell.series)?.lit ?? []).map((k) => (k === 'ext' ? 'ext' : `${k}↓`))].map((k) => CONF_NAMES[k] ?? k).join(' · ') || `last ${conf?.window ?? 5} days`, value: '', cls: 'text-muted' },
    ],
    ivhv: [
      { label: 'IV', value: v(model?.iv) == null ? '—' : `${(v(model?.iv) * 100).toFixed(1)}%`, cls: 'text-amber-300', swatch: 'bg-amber-400' },
      { label: 'HV 20', value: v(model?.hv) == null ? '—' : `${(v(model?.hv) * 100).toFixed(1)}%`, cls: 'text-subtle', swatch: 'bg-subtle' },
    ],
  }

  return (
    <>
    <div className="relative" style={{ height }}>
      <div ref={box} className="absolute inset-0" />
      {/* Pane dividers: a 2px line over the chart's 1px separator, so panes read as separate. */}
      {/* Date rows under every pane but the last (the chart's own axis is there). */}
      {shown.map((k, pi) => (pi < shown.length - 1 && tops[pi + 1] != null ? (
        <div key={`dates-${k}`} className="absolute inset-x-0 pointer-events-none text-[10px] leading-none font-mono-tab text-muted"
          style={{ top: tops[pi + 1] - DATE_ROW + 2 - (pi === 0 && footerIn ? FOOTER_H : 0), height: DATE_ROW - 4 }} aria-hidden>
          {ticks.map((tk) => (
            <span key={tk.x} className={`absolute -translate-x-1/2 whitespace-nowrap ${tk.strong ? 'text-subtle font-semibold' : ''}`} style={{ left: tk.x }}>{tk.label}</span>
          ))}
        </div>
      ) : null))}
      {footerIn && tops[1] != null && (
        <div className="absolute inset-x-0 z-20 bg-card flex items-center" style={{ top: tops[1] - FOOTER_H, height: FOOTER_H }}>
          <div className="w-full">{priceFooter}</div>
        </div>
      )}
      {shown.map((k, pi) => (pi > 0 && tops[pi] != null ? (
        <div key={`sep-${k}`} className="absolute inset-x-0 h-[2px] bg-border-hover pointer-events-none" style={{ top: tops[pi] - 1.5 }} aria-hidden />
      ) : null))}
      {shown.map((k, pi) => (
        <div key={k}>
          <div ref={k === 'price' ? priceHeadRef : undefined} className={`absolute left-3 right-[104px] pointer-events-none flex items-center gap-x-3 gap-y-0.5 text-[11px] leading-4 font-mono-tab ${k === 'price' ? 'flex-wrap' : 'flex-nowrap overflow-hidden whitespace-nowrap !gap-x-2'}`}
            style={{ top: (tops[pi] ?? 0) + 7 }}>
            <span className="bg-bg/80 rounded px-1 -mx-1 text-[11px] font-semibold text-violet-300">
              {paneTitle(k, tf)}{suiteLabel && (k === 'echo' || k === 'tango' || (k === 'price' && !daily)) ? ` · ${suiteLabel}` : ''}
            </span>
            {legends[k].map((l, li) => (
              <span key={li} className="inline-flex items-center gap-1.5 bg-bg/70 rounded px-1 -mx-1">
                {l.swatch && <span className={`inline-block w-2.5 rounded-full ${l.thick ? 'h-[3px]' : 'h-[2px]'} ${l.swatch} ${l.dashed ? 'opacity-70' : ''}`} aria-hidden />}
                {l.label && <span className="text-muted">{l.label}</span>}
                {l.value !== '' && <span className={l.cls}>{l.value}</span>}
              </span>
            ))}
            {k === 'price' && (
              <span className="basis-full grid grid-cols-[auto_auto] justify-start gap-x-4 gap-y-0.5">
                {barLegend(bars, i).flat().map((l) => (
                  <span key={l.label} className="inline-flex items-center gap-1 bg-bg/70 rounded px-1 -mx-1 whitespace-nowrap">
                    <span className="text-muted">{l.label}</span>
                    <span className={l.cls ?? 'text-fg'}>{l.value}</span>
                    {l.sub && <span className={l.subCls}>{l.sub}</span>}
                  </span>
                ))}
              </span>
            )}
          </div>
          {onExpand && !focus && (
            <button type="button" onClick={() => onExpand(k)} aria-label={`Expand ${paneTitle(k, tf)}`}
              className="absolute right-[60px] z-10 h-7 w-7 flex items-center justify-center rounded-md bg-bg/80 border border-border text-violet-300 hover:text-violet-200 hover:border-violet-400/50 transition"
              style={{ top: (tops[pi] ?? 0) + 4 }}>
              <Maximize2 size={13} aria-hidden />
            </button>
          )}
        </div>
      ))}
    </div>
    {priceFooter && !footerIn && !focus ? priceFooter : null}
    </>
  )
}
