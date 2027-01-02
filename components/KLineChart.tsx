'use client'

import { useEffect, useRef, useCallback, useMemo, useState } from 'react'
import type { ChartEmaPeriod } from '@/lib/chartEma'
import {
  CHART_EMA_PERIODS,
} from '@/lib/chartEma'
import { chartTimeKey, sortChartCandles } from '@/lib/sortChartCandles'
import {
  rsiArray,
  atrArray,
} from '@/lib/quant/indicators'
import { useKLineChart } from '@/hooks/useKLineChart'
import { assertNotSynthetic } from '@/lib/synthetic'
import { formatCompactNumber, formatPrice, formatSignedPoints, priceDigits } from '@/lib/format'

const TIMEFRAMES = ['1D', '1W', '1M', '3M', '6M', '1Y', 'ALL'] as const
type Timeframe = typeof TIMEFRAMES[number]

interface Candle {
  // Phase 14 wave 29: widened to `string | number` to remove the
  // `candles={candles as any}` cast in app/crypto/btc/page.tsx. The
  // lightweight-charts `Time` type accepts both: a string like '2024-05-15'
  // (BusinessDay form) OR a UTCTimestamp number (Unix seconds). BTC candles
  // arrive as Unix seconds; equity candles arrive as YYYY-MM-DD strings.
  // Both paths funnel through here, so the type must accept both.
  time: string | number
  open: number
  high: number
  low: number
  close: number
  /** null: the source gives none. */
  volume: number | null
  /** The day of a weekly or monthly bar that holds one day so far. */
  day?: string
}

// KLineIndicatorFlags lives in ./klineTypes (neutral leaf) to avoid a
// KLineChart ↔ useKLineChart cycle; re-exported here so the public import
// path `@/components/KLineChart` is unchanged for callers.
export type { KLineIndicatorFlags } from './klineTypes'
import type { KLineIndicatorFlags } from './klineTypes'

export interface KLineChartProps {
  candles: Candle[]
  /** Bars older than these, for the averages, RSI and the like. They are not drawn. */
  before?: Candle[]
  color: string
  ticker: string
  /** Unit of the candle prices. null prints no sign. */
  currency: string | null
  /** What a volume counts, see `volumeUnit` in lib/format.ts. */
  volumeUnit?: string | null
  /** Dividends per share that left the price with the newest bar. */
  paidOut?: number | null
  /** The interval of these bars as /api/chart names it. null: not known. */
  interval: string | null
  /** A day at the end of the chart that Yahoo has no prices for. */
  missingDay: string | null
  /** The timeframe chosen on the page. Another one shows all of its bars; a refresh keeps the reader's zoom. */
  range: string
  showRSI?: boolean
  indicators?: KLineIndicatorFlags
  /** Callback when user selects a timeframe (only when built-in selector is shown) */
  onTimeframeChange?: (tf: Timeframe) => void
  /** When set, parent page controls range via its own toolbar — hide duplicate timeframe row */
  hideTimeframeSelector?: boolean
}

/** "Dec 22" for a bar's own calendar day, wherever the reader is. */
const BAR_DAY = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
const barDay = (time: string | number) => BAR_DAY.format(chartTimeKey(time) * 1000)
const BAR_MONTH = new Intl.DateTimeFormat('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' })
const BAR_TIME = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'UTC' })
/** "Dec 23, 16:30 UTC", in the zone of the chart's time axis. */
const barTime = (time: string | number) => `${BAR_TIME.format(chartTimeKey(time) * 1000)} UTC`
/** A day, week or month, or the time Yahoo stamped: a bar's beginning, or its last trade. For the intervals of /api/chart. */
export const BAR_NAME: Record<string, (time: string | number) => string> = {
  '1m': barTime,
  '3m (from 1m)': barTime,
  '5m': barTime,
  '15m': barTime,
  '1h': barTime,
  '4h (from 1h)': barTime,
  '1d': barDay,
  '1wk': (time) => `week of ${barDay(time)}`,
  '1mo': (time) => BAR_MONTH.format(chartTimeKey(time) * 1000),
}

const DEFAULT_INDICATORS: Required<KLineIndicatorFlags> = {
  ema4: false, ema5: false, ema6: false, ema7: false, ema8: false,
  ema9: true, ema10: false, ema12: false,
  ema15: false, ema20: true, ema21: false, ema26: false,
  ema30: false, ema40: false,
  ema50: true, ema60: false,
  ema100: false,
  ema150: false,
  ema200: true,
  ema250: false,
  vwap: false,
  bollingerBands: false,
  fibonacci: false,
  volSma: true,
}

import type { ChartEmaKey } from '@/lib/chartEma'

const EMA_LEGEND_TAILWIND: Record<ChartEmaPeriod, string> = {
  4:   'bg-cyan-300',
  5:   'bg-cyan-400',
  6:   'bg-cyan-500',
  7:   'bg-cyan-700',
  8:   'bg-cyan-600',
  9:   'bg-lime-500',
  10:  'bg-lime-400',
  12:  'bg-lime-600',
  15:  'bg-amber-400',
  20:  'bg-amber-500',
  21:  'bg-orange-500',
  26:  'bg-orange-600',
  30:  'bg-yellow-600',
  40:  'bg-amber-600',
  50:  'bg-violet-500',
  60:  'bg-violet-600',
  100: 'bg-pink-500',
  150: 'bg-teal-500',
  200: 'bg-slate-400',
  250: 'bg-orange-400',
}

function isEmaLineVisible(ind: KLineIndicatorFlags, period: ChartEmaPeriod): boolean {
  if (period === 9) return ind.ema9 !== false
  if (period === 20) return ind.ema20 !== false
  if (period === 50) return ind.ema50 !== false
  if (period === 200) return ind.ema200 !== false
  const k = `ema${period}` as keyof KLineIndicatorFlags
  return ind[k] === true
}

type VisKey = ChartEmaKey | 'vwap' | 'bollingerBands' | 'fibonacci' | 'volSma'

function buildVisFromProps(ind: KLineIndicatorFlags): Record<VisKey, boolean> {
  const out = {} as Record<VisKey, boolean>
  for (const p of CHART_EMA_PERIODS) {
    const k = `ema${p}` as ChartEmaKey
    out[k] = isEmaLineVisible(ind, p)
  }
  out.vwap = ind.vwap === true
  out.bollingerBands = ind.bollingerBands === true
  out.fibonacci = ind.fibonacci === true
  out.volSma = ind.volSma !== false // default ON; reflects the real series visibility
  return out
}

/**
 * UX-8: the legend's change % is the SESSION change — latest close measured
 * against the PREVIOUS bar's close — which is the basis the page header, every
 * other surface on the site and every trading platform use.
 *
 * The old basis was the latest candle's own `open`, i.e. the candle *body*. On
 * a shared component rendered by /stock, /sector and /crypto/btc that put a
 * second, differently-anchored change % on the same screen as the header: a
 * different magnitude on every bar, and the opposite SIGN (hence the opposite
 * ▲/▼ glyph and green/red colour) on any gap day.
 *
 * Falls back to the candle body only when there is no previous bar — a
 * single-candle series has nothing else to measure against. Returns null when
 * neither basis is usable, so callers keep the pre-existing "no data"
 * rendering rather than printing NaN%.
 */
export function legendChangePct(
  candles: ReadonlyArray<{ open: number; close: number }>
): number | null {
  const last = candles[candles.length - 1]
  if (!last) return null
  const prev = candles[candles.length - 2]
  const basis = prev && prev.close > 0 ? prev.close : last.open
  if (!(basis > 0)) return null
  return ((last.close - basis) / basis) * 100
}

/** The last value of a line; null while it has none. */
function newest(line: number[]): number | null {
  const last = line.at(-1)
  return last !== undefined && Number.isFinite(last) ? last : null
}

/** "18.24B USD", "1.23M contracts". A plain number counts shares, or something that the source does not name. */
const volumeText = (volume: number | null, unit: string | null | undefined): string =>
  formatCompactNumber(volume, 2) + (volume !== null && unit && unit !== 'shares' ? ` ${unit}` : '')

// ─────────────────────────────────────────────────────────────────
// Chart component
// ─────────────────────────────────────────────────────────────────

export default function KLineChart({
  candles,
  before,
  color,
  ticker,
  currency,
  volumeUnit,
  paidOut,
  interval,
  missingDay,
  range,
  showRSI = true,
  indicators: indicatorsIn,
  onTimeframeChange,
  hideTimeframeSelector,
}: KLineChartProps) {
  // R5-M-1 (Phase 14): warn when a caller passes a partial `indicators`
  // object. The spread below silently fills missing keys with defaults,
  // which masks bugs where a parent forgot to wire up a new flag. The
  // warning fires once per render where the prop is partial — dev only.
  if (process.env.NODE_ENV !== 'production' && indicatorsIn) {
    for (const k of Object.keys(DEFAULT_INDICATORS)) {
      if (!(k in indicatorsIn)) {
        console.warn(`KLineChart: indicators prop missing key "${k}" — using default`)
      }
    }
  }

  // I3 — the chart boundary. This is the surface Q-088's defect actually
  // reached: fabricated block prints were plotted on the real price series at
  // arbitrary candle indices. I3 requires "a runtime assertion, not just a
  // comment", and the Q-079 audit found `assertNotSynthetic` had ZERO
  // production call sites, so that clause had no executing instance anywhere.
  // This is one. It inspects the VALUE, so it fires on anything carrying the
  // __SYNTHETIC__ marker regardless of which module produced it or what that
  // module is called.
  assertNotSynthetic(candles, 'KLineChart candles')

  const indicatorsProp = useMemo(
    () => ({ ...DEFAULT_INDICATORS, ...indicatorsIn }),
    [indicatorsIn]
  )

  // DOM container refs (owned here; passed to hook)
  const containerRef = useRef<HTMLDivElement>(null)
  const rsiRef = useRef<HTMLDivElement>(null)
  const macdRef = useRef<HTMLDivElement>(null)
  const atrRef = useRef<HTMLDivElement>(null)

  const [selectedTimeframe, setSelectedTimeframe] = useState<Timeframe>('3M')
  const showBuiltinTimeframes = hideTimeframeSelector !== true && onTimeframeChange != null

  const sortedCandlesPreview = useMemo(() => sortChartCandles(candles), [candles])
  /** With the older bars: every indicator counts these. */
  const counted = useMemo(() => [...sortChartCandles(before ?? []), ...sortedCandlesPreview], [before, sortedCandlesPreview])
  // The longest price text belongs to the lowest price, the highest, or the one nearest to zero, which has the most decimals.
  const extremes = useMemo(() => {
    const r = { low: Infinity, high: -Infinity, least: Infinity, volume: 0 }
    for (const c of sortedCandlesPreview) {
      for (const price of [c.open, c.high, c.low, c.close]) {
        r.low = Math.min(r.low, price)
        r.high = Math.max(r.high, price)
        if (price !== 0) r.least = Math.min(r.least, Math.abs(price))
      }
      r.volume = Math.max(r.volume, volumeText(c.volume, volumeUnit).length)
    }
    return r
  }, [sortedCandlesPreview, volumeUnit])

  const [vis, setVis] = useState<Record<VisKey, boolean>>(() => buildVisFromProps(indicatorsProp))

  useEffect(() => {
    const next = buildVisFromProps(indicatorsProp)
    setVis((prev) => {
      // Only update if values actually changed — prevents cascading re-renders
      // when indicatorsProp reference changes but content is identical
      if (JSON.stringify(prev) === JSON.stringify(next)) return prev
      return next
    })
  }, [indicatorsProp])

  // R5-C-1 (Phase 14 S1): stable primitive dep for `vis` state.
  const visSerialised = useMemo(() => JSON.stringify(vis), [vis])

  // ── Chart lifecycle hook ───────────────────────────────────────
  const {
    chartReadyGen,
    initError,
    crosshairData,
    emaLineRefs,
    vwapRef,
    bbUpperRef,
    bbMidRef,
    bbLowerRef,
    volSmaRef,
  } = useKLineChart({
    containerRef,
    rsiRef,
    macdRef,
    atrRef,
    candles,
    before,
    ticker,
    range,
    color,
    showRSI,
    indicatorsProp,
    visSerialised,
    vis,
  })

  // Keep series visibility in sync when parent indicator preset changes (refs exist after mount).
  useEffect(() => {
    for (const p of CHART_EMA_PERIODS) {
      emaLineRefs.current[p]?.applyOptions({ visible: isEmaLineVisible(indicatorsProp, p) })
    }
    vwapRef.current?.applyOptions({ visible: indicatorsProp.vwap === true })
    const bb = indicatorsProp.bollingerBands === true
    bbUpperRef.current?.applyOptions({ visible: bb })
    bbMidRef.current?.applyOptions({ visible: bb })
    bbLowerRef.current?.applyOptions({ visible: bb })
    volSmaRef.current?.applyOptions({ visible: indicatorsProp.volSma !== false })
    // chartReadyGen: the lines exist only once the library has loaded.
  }, [indicatorsProp, chartReadyGen, emaLineRefs, vwapRef, bbUpperRef, bbMidRef, bbLowerRef, volSmaRef])

  const INDICATOR_DEFS = useMemo(() => {
    const emaDefs = CHART_EMA_PERIODS.map((p) => ({
      key: `ema${p}` as ChartEmaKey,
      label: `EMA ${p}`,
      bars: p,
      color: EMA_LEGEND_TAILWIND[p],
    }))
    return [
      ...emaDefs,
      { key: 'vwap' as const, label: 'VWAP 20', bars: 20, color: 'bg-cyan-500' },
      { key: 'bollingerBands' as const, label: 'BB(20,2)', bars: 20, color: 'bg-amber-400/60' },
      { key: 'fibonacci' as const, label: 'Fib', bars: 0, color: 'bg-rose-400/60' },
      { key: 'volSma' as const, label: 'Vol SMA(20)', bars: 20, color: 'bg-indigo-400/60' },
    ]
  }, [])

  const handleTimeframeChange = useCallback((tf: Timeframe) => {
    setSelectedTimeframe(tf)
    onTimeframeChange?.(tf)
  }, [onTimeframeChange])

  const latestCandle = sortedCandlesPreview[sortedCandlesPreview.length - 1]
  // UX-8: session change (vs the previous bar's close), not the candle body —
  // see legendChangePct. `isUp` drives the ▲/▼ glyph and the green/red colour,
  // so it must read from the same basis as the number it colours.
  const chgPctNum = legendChangePct(sortedCandlesPreview)
  const isUp = chgPctNum == null ? true : chgPctNum >= 0
  const priceText = (value: number | null | undefined) => formatPrice(value, currency, priceDigits(value, ticker))
  const priceStr = latestCandle ? priceText(latestCandle.close) : ''
  // One figure of the hovered bar. It keeps the room of the longest one in the chart, so the line
  // breaks at the same places for every bar (Q-261).
  const barFigure = (label: string, text: string | null, longest: number, color: string) => (
    <span className="text-slate-400">
      {label} <span className={`inline-block ${color}`} style={{ minWidth: `${longest}ch` }}>{text}</span>
    </span>
  )
  // With prices below zero, the one nearest to zero can have a minus sign as well.
  const longestPrice = Math.max(...[extremes.low, extremes.high, extremes.low < 0 ? -extremes.least : extremes.least].map((p) => priceText(p).length))
  const volStr = latestCandle ? volumeText(latestCandle.volume, volumeUnit) : ''
  const rangeStr = latestCandle
    ? `H ${priceText(latestCandle.high)} L ${priceText(latestCandle.low)}`
    : ''

  const previousCandle = sortedCandlesPreview[sortedCandlesPreview.length - 2]
  // Same condition as legendChangePct: otherwise the % is measured from the bar's own open.
  const barName = BAR_NAME[interval ?? '']
  const basisName = previousCandle?.close > 0 ? barName?.(previousCandle.time) : null
  const latestName = latestCandle?.day ? barDay(latestCandle.day) : latestCandle && barName?.(latestCandle.time)
  const missingSession = missingDay && latestCandle ? `${barDay(missingDay)} is not in Yahoo's daily history yet` : null

  // Yahoo's own change, in the header of the page, takes the dividend off the close before. The bars do not.
  const withoutDividend = paidOut && previousCandle?.close > paidOut
    ? `${formatSignedPoints((latestCandle.close / (previousCandle.close - paidOut) - 1) * 100)} without the dividend of ${priceText(paidOut)}` : null

  const known = counted.filter((c) => c.volume !== null).length
  /** Why a line is missing or ends early, for the legend. */
  const lack = ({ key, bars }: { key: VisKey; bars: number }): string => {
    if (counted.length <= bars) return `: needs more than ${bars} bars`
    if (key === 'vwap' && !counted.slice(-bars).some((c) => c.volume)) return ': no volume'
    if (key !== 'volSma' || known > bars) return ''
    return known === 0 ? ': no volume' : `: needs more than ${bars} bars with a volume`
  }
  const activeIndicators = INDICATOR_DEFS.filter((d) => vis[d.key])

  // Beside the panes stands the newest value of their lines.
  const latestRsi = useMemo(() => newest(rsiArray(counted.map((c) => c.close), 14)), [counted])
  const latestAtr14 = useMemo(() => newest(atrArray(counted, 14)), [counted])

  return (
    <div className="relative select-none">
      {/* Built-in timeframe row only when parent does not own range (stock/sector/BTC pages use page toolbar). */}
      {showBuiltinTimeframes && (
      <div className="flex items-center gap-1 px-3 py-2 bg-slate-950/80 border-b border-slate-800/50">
        {TIMEFRAMES.map((tf) => (
          <button
            key={tf}
            type="button"
            onClick={() => handleTimeframeChange(tf)}
            // F4 (WS-F a11y): convey the selected timeframe as a toggle-button
            // state to assistive tech (WCAG 4.1.2) — selection was visual-only.
            aria-pressed={selectedTimeframe === tf}
            aria-label={`Timeframe ${tf}`}
            className={`px-2.5 py-1 rounded text-[11px] font-mono font-medium transition-all ${
              selectedTimeframe === tf
                ? 'bg-cyan-500/20 text-cyan-400 border border-cyan-500/40'
                : 'text-slate-400 hover:text-slate-300 hover:bg-slate-800/50 border border-transparent'
            }`}
          >
            {tf}
          </button>
        ))}
        <div className="ml-auto flex items-center gap-2">
          {/* VP hint */}
          <span className="text-[10px] text-slate-400 font-mono">VP</span>
          <span className="text-[10px] text-slate-700" aria-hidden="true">|</span>
          {/* UX-37: the crosshair OHLCV readout used to live here — inside a row
              every page suppresses. It now renders in the always-present legend
              below, so it must NOT be duplicated here. */}
          <div className="text-[10px] font-mono text-slate-400">
            {priceStr} {formatSignedPoints(chgPctNum)}
          </div>
        </div>
      </div>
      )}

      {/* ── Enhanced legend with price / change / volume ── */}
      <div data-testid="kline-legend" role="region" aria-label="Chart legend" tabIndex={0} className={`relative mx-3 my-2 sm:absolute sm:m-0 ${showBuiltinTimeframes ? 'sm:top-[52px]' : 'sm:top-2'} sm:left-3 sm:right-3 z-10 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs bg-slate-950/80 backdrop-blur-sm px-3 py-2 rounded-lg border border-slate-800/50 max-h-[min(40vh,220px)] overflow-y-auto`}>
        {/* UX-37: hovering a bar swaps the last-bar summary for that bar's
            OHLCV — the interaction the on-page guide promises ("Hover crosshair
            shows OHLCV at any bar"). The hook has always computed this on every
            crosshair move; the readout was just rendered inside the built-in
            timeframe row, which all three chart pages suppress, so it was
            unreachable in the product. Mouse-out clears crosshairData and the
            summary returns. Deliberately not aria-live — announcing every mouse
            move is an AT anti-pattern. */}
        {/* Both lines stand in the same place and one is hidden, so the box keeps its height. When it
            followed the line on show, the box grew under a still mouse, which ended the hover, which
            shrank it again: about 60 times a second (Q261-R2). */}
        <span className="grid min-w-0">
          <span className="col-start-1 row-start-1 flex flex-wrap items-center gap-x-3 gap-y-1 py-0.5 text-xs font-mono whitespace-nowrap" style={{ visibility: crosshairData ? undefined : 'hidden' }}>
            {barFigure('O', crosshairData && priceText(crosshairData.open), longestPrice, 'text-slate-300')}
            {barFigure('H', crosshairData && priceText(crosshairData.high), longestPrice, 'text-green-400')}
            {barFigure('L', crosshairData && priceText(crosshairData.low), longestPrice, 'text-red-400')}
            {barFigure('C', crosshairData && priceText(crosshairData.close), longestPrice, crosshairData && crosshairData.close < crosshairData.open ? 'text-red-400' : 'text-green-400')}
            {barFigure('Vol', crosshairData && volumeText(crosshairData.volume, volumeUnit), extremes.volume, 'text-slate-300')}
          </span>
          <span className="col-start-1 row-start-1 flex flex-wrap items-center gap-x-4 gap-y-1" style={{ visibility: crosshairData ? 'hidden' : undefined }}>
            {/* Live price summary */}
            <span className={`text-sm font-mono font-bold mr-1 ${isUp ? 'text-green-400' : 'text-red-400'}`}>
              {isUp ? '▲' : '▼'} {priceStr}
            </span>
            <span className={`text-xs font-mono ${isUp ? 'text-green-400/80' : 'text-red-400/80'}`}>
              {formatSignedPoints(chgPctNum)}
            </span>
            {latestName && (
              <span className="text-[10px] font-mono text-slate-400">
                {latestName}{basisName && basisName !== latestName && ` vs ${basisName.replace(`${latestName.split(',')[0]}, `, '')}`}
              </span>
            )}
            {withoutDividend && <span className="text-[10px] text-slate-400">{withoutDividend}</span>}
            {missingSession && <span className="text-[10px] text-amber-300">{missingSession}</span>}
            {volStr && (
              <span className="text-xs font-mono text-slate-400 border-l border-slate-700 pl-2">
                Vol {volStr}
              </span>
            )}
            {rangeStr && (
              <span className="text-[10px] font-mono text-slate-400">
                {rangeStr}
              </span>
            )}
          </span>
        </span>
        <span className="border-l border-slate-700 pl-2 flex flex-wrap sm:flex-nowrap items-center gap-x-1.5 gap-y-1">
          {activeIndicators.map((d) => (
            <span key={d.key} className="flex items-center gap-1 shrink-0">
              <span className={`w-4 h-0.5 ${d.color} inline-block rounded`} />
              <span className="text-slate-400">
                {d.label}{lack(d)}
              </span>
            </span>
          ))}
        </span>
      </div>

      {/* F6.2 (Phase 13 S2): chart text alternative for screen readers — WCAG 1.1.1 + 4.1.2.
          The canvas itself isn't accessible to AT; this role+aria-label gives a summary.
          Not role="img": that hides what is inside, and the chart library puts a link there. */}
      <div
        ref={containerRef}
        role="figure"
        aria-label={
          // KL-4 (WS-F F1): on async-init failure, tell AT users the chart
          // failed rather than leaving a perpetual "loading" label.
          initError
            ? `Price chart for ${ticker} failed to load. Try refreshing the page.`
            : sortedCandlesPreview.length > 0 && latestCandle
            ? `Price chart for ${ticker}: ${sortedCandlesPreview.length} candles. ` +
              `Latest close ${priceText(latestCandle.close)}${latestName ? ` (${latestName})` : ''}, ` +
              `range ${priceText(Math.min(...sortedCandlesPreview.map(c => c.low ?? Infinity)))}–` +
              `${priceText(Math.max(...sortedCandlesPreview.map(c => c.high ?? 0)))}.` +
              (missingSession ? ` ${missingSession}.` : '')
            : `Price chart for ${ticker} (loading)`
        }
        className="w-full rounded-t-lg overflow-hidden min-h-[200px]"
      />

      {/* KL-4 (WS-F F1): visible fallback when the chart canvas fails to
          initialise (e.g. a dynamic-import chunk-load error). Rendered as a
          SIBLING — never a child of the lightweight-charts-managed container —
          to avoid React reconciling against the imperatively-appended canvas. */}
      {initError && (
        <div
          role="alert"
          className="flex w-full items-center justify-center px-4 py-6 text-center text-xs text-slate-400"
        >
          Chart failed to load. Try refreshing the page.
        </div>
      )}

      {showRSI && (
        <>
          <div className="relative border-t border-slate-800">
            <div className="absolute left-3 top-1 z-10 text-[10px] text-slate-400 font-mono">
              RSI(14) {latestRsi != null ? latestRsi.toFixed(1) : '—'}
            </div>
            <div ref={rsiRef} className="w-full overflow-hidden" />
          </div>
          <div className="relative border-t border-slate-800">
            <div className="absolute left-3 top-1 z-10 text-[10px] text-slate-400 font-mono">
              MACD(12,26,9)
            </div>
            <div ref={macdRef} className="w-full overflow-hidden" />
          </div>
          <div className="relative border-t border-slate-800">
            <div className="absolute left-3 top-1 z-10 text-[10px] text-slate-400 font-mono">
              ATR(14) {formatPrice(latestAtr14, currency, Math.max(priceDigits(latestAtr14), priceDigits(latestCandle?.close, ticker)))}
            </div>
            <div ref={atrRef} className="w-full rounded-b-lg overflow-hidden" />
          </div>
        </>
      )}
    </div>
  )
}
