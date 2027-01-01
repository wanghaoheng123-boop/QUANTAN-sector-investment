'use client'

/**
 * useKLineChart — imperative chart-lifecycle hook.
 *
 * Owns: chart/series instance creation, data updates, resize observation,
 * crosshair/tooltip subscriptions, and disposal on unmount.
 *
 * Returns refs to series instances (so the component can apply visibility
 * options) plus reactive state (chartReadyGen, crosshairData).
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import type {
  IChartApi,
  ISeriesApi,
  IPriceLine,
  LineStyle,
  CandlestickData,
  HistogramData,
  LineData,
  LogicalRange,
  MouseEventParams,
  Time,
} from 'lightweight-charts'
import {
  CHART_EMA_COLORS,
  CHART_EMA_PERIODS,
  type ChartEmaPeriod,
} from '@/lib/chartEma'
import { priceDigits } from '@/lib/format'
import {
  emaFull,
  rsiArray,
  macdArray,
  bollingerArray,
  atrArray,
  smaArray,
  rollingVwapArray,
  VWAP_BARS,
  type OhlcBar,
} from '@/lib/quant/indicators'
import { chartTimeKey, sortChartCandles } from '@/lib/sortChartCandles'
import type { KLineIndicatorFlags } from '@/components/klineTypes'

// ─── re-exported types used internally ───────────────────────────────────────

interface Candle {
  time: string | number
  open: number
  high: number
  low: number
  close: number
  /** null: the source gives none. */
  volume: number | null
}

// ─── indicator adapters (identical to those in KLineChart.tsx) ────────────────

function calcEMA(prices: number[], period: number): number[] {
  return emaFull(prices, period)
}

function calcRSI(prices: number[], period = 14): number[] {
  return rsiArray(prices, period)
}

interface MacdRow { macd: number; signal: number; histogram: number }

function calcMACD(prices: number[], fast = 12, slow = 26, signal = 9): MacdRow[] {
  const { line, signal: sig, histogram } = macdArray(prices, fast, slow, signal)
  return prices.map((_, i) => ({
    macd: line[i],
    signal: sig[i],
    histogram: histogram[i],
  }))
}

interface BollingerRow { mid: number; upper: number; lower: number }

function calcBollingerBands(prices: number[], period = 20, std = 2): BollingerRow[] {
  const { mid, upper, lower } = bollingerArray(prices, period, std)
  return prices.map((_, i) => ({
    mid: mid[i],
    upper: upper[i],
    lower: lower[i],
  }))
}

function calcVWAP(candles: Candle[]): number[] {
  const highs = candles.map((c) => c.high)
  const lows = candles.map((c) => c.low)
  const closes = candles.map((c) => c.close)
  const volumes = candles.map((c) => c.volume ?? 0)
  return rollingVwapArray(highs, lows, closes, volumes, VWAP_BARS)
}

function calcATR(candles: Candle[], period = 14): number[] {
  const bars: OhlcBar[] = candles.map((c) => ({
    open: c.open,
    high: c.high,
    low: c.low,
    close: c.close,
  }))
  return atrArray(bars, period)
}

/** The average of the last bars that have a volume. NaN at a bar without one. */
function calcVolumeSMA(volumes: (number | null)[], period = 20): number[] {
  const average = smaArray(volumes.filter((v) => v !== null), period)
  let known = 0
  return volumes.map((v) => (v === null ? NaN : average[known++]))
}

// ─── constants ───────────────────────────────────────────────────────────────

/** Standard Fibonacci retracement ratios (0 = swing low … 1 = swing high). */
const FIB_RATIOS = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1] as const

/** Rose-400 — matches the in-chart "Fib" legend chip (bg-rose-400/60). */
const FIB_COLOR = '#fb7185'

// ─── helper ──────────────────────────────────────────────────────────────────

function isEmaLineVisible(ind: KLineIndicatorFlags, period: ChartEmaPeriod): boolean {
  if (period === 9) return ind.ema9 !== false
  if (period === 20) return ind.ema20 !== false
  if (period === 50) return ind.ema50 !== false
  if (period === 200) return ind.ema200 !== false
  const k = `ema${period}` as keyof KLineIndicatorFlags
  return ind[k] === true
}

/**
 * Where a pane has to be when bars at the times `next` replace those at `old`, and `last` is the last bar in view.
 * null: all bars. Counted in bars from the first one, as the library does.
 */
function keepView(position: LogicalRange, last: number, old: number[], next: number[]): { from: number; to: number } | null {
  // The newest bar stays in view if it was. Otherwise the same dates do.
  const newest = old.length - 1
  const follow = last === old[newest]
  if (!follow && last < next[0]) return null
  const at = follow ? -1 : next.findIndex((time) => time >= last)
  const shift = (at < 0 ? next.length - 1 : at) - old.indexOf(last)
  // Where the oldest bars in view are gone, the view slides to those that are left.
  const slide = Math.max(Math.min(position.from, 0) - (position.from + shift), 0)
  const to = position.to + shift + slide
  const space = Math.max(position.to - newest, 0)
  if (slide > 0 && to > next.length - 1 + space) return null
  return { from: position.from + shift + slide, to }
}

// ─── hook inputs / outputs ───────────────────────────────────────────────────

export interface CrosshairData {
  price: number
  time: string
  open: number
  high: number
  low: number
  close: number
  volume: number | null
}

export interface UseKLineChartParams {
  containerRef: React.RefObject<HTMLDivElement | null>
  rsiRef: React.RefObject<HTMLDivElement | null>
  macdRef: React.RefObject<HTMLDivElement | null>
  atrRef: React.RefObject<HTMLDivElement | null>
  candles: Candle[]
  /** Older bars: the lines count them, and nothing is drawn of them. */
  before?: Candle[]
  ticker: string
  /** The timeframe on the page. Its bars arrive later than its name. */
  range: string
  color: string
  showRSI: boolean
  indicatorsProp: Required<KLineIndicatorFlags>
  visSerialised: string
  vis: Record<string, boolean>
}

export interface UseKLineChartResult {
  chartReadyGen: number
  /**
   * KL-4 (WS-F F1): true when async chart init failed (e.g. the
   * `import('lightweight-charts')` chunk fails to load, or createChart throws).
   * The component renders a text/aria fallback instead of a perpetual "loading"
   * chart that never appears.
   */
  initError: boolean
  crosshairData: CrosshairData | null
  setCrosshairData: React.Dispatch<React.SetStateAction<CrosshairData | null>>
  // Series refs — returned so the component can call applyOptions for visibility toggling
  emaLineRefs: React.MutableRefObject<Partial<Record<ChartEmaPeriod, ISeriesApi<'Line'>>>>
  vwapRef: React.MutableRefObject<ISeriesApi<'Line'> | null>
  bbUpperRef: React.MutableRefObject<ISeriesApi<'Line'> | null>
  bbMidRef: React.MutableRefObject<ISeriesApi<'Line'> | null>
  bbLowerRef: React.MutableRefObject<ISeriesApi<'Line'> | null>
  volSmaRef: React.MutableRefObject<ISeriesApi<'Line'> | null>
}

// ─── hook ────────────────────────────────────────────────────────────────────

export function useKLineChart({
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
}: UseKLineChartParams): UseKLineChartResult {
  // Chart / series instance refs
  const chartRef = useRef<IChartApi | null>(null)
  const candleRef = useRef<ISeriesApi<'Candlestick'> | null>(null)
  const volumeRef = useRef<ISeriesApi<'Histogram'> | null>(null)
  const emaLineRefs = useRef<Partial<Record<ChartEmaPeriod, ISeriesApi<'Line'>>>>({})
  const vwapRef = useRef<ISeriesApi<'Line'> | null>(null)
  const bbUpperRef = useRef<ISeriesApi<'Line'> | null>(null)
  const bbMidRef = useRef<ISeriesApi<'Line'> | null>(null)
  const bbLowerRef = useRef<ISeriesApi<'Line'> | null>(null)
  const rsiChartRef = useRef<IChartApi | null>(null)
  const rsiLineRef = useRef<ISeriesApi<'Line'> | null>(null)
  const rsiObRef = useRef<ISeriesApi<'Line'> | null>(null)
  const rsiOsRef = useRef<ISeriesApi<'Line'> | null>(null)
  const macdChartRef = useRef<IChartApi | null>(null)
  const macdLineRef = useRef<ISeriesApi<'Line'> | null>(null)
  const macdSignalRef = useRef<ISeriesApi<'Line'> | null>(null)
  const macdHistRef = useRef<ISeriesApi<'Histogram'> | null>(null)
  const macdZeroRef = useRef<ISeriesApi<'Line'> | null>(null)
  const atrChartRef = useRef<IChartApi | null>(null)
  const atrLineRef = useRef<ISeriesApi<'Line'> | null>(null)
  const volSmaRef = useRef<ISeriesApi<'Line'> | null>(null)
  const resizeRef = useRef<ResizeObserver | null>(null)

  // Fibonacci retracement: horizontal price lines drawn on the candle series
  // from the visible-range swing high/low. Tracked so we can clear/redraw on
  // toggle, data change, and zoom/pan.
  const fibLinesRef = useRef<IPriceLine[]>([])
  const fibVisibleRef = useRef(false)
  const fibExtremesRef = useRef<{ hi: number; lo: number } | null>(null)
  /** LineStyle.Dashed captured at init (enum lives in the lazily-imported lib). */
  const lineStyleDashedRef = useRef<LineStyle>(2 as LineStyle)

  /** The bars on the chart, their times, and the security and timeframe they belong to. */
  const drawnRef = useRef<{ view: string; candles: Candle[]; times: number[] } | null>(null)

  /**
   * UX-7: true while the chart is in a programmatically-fitted state, i.e. the
   * user has not zoomed or panned the time scale since the last fitContent().
   * A container resize or a refresh re-fits only while this holds — so a chart
   * initialised before its grid cell settled at its final width gets repaired,
   * and a chart the user has scaled themselves is left alone.
   *
   * The interaction signal is pointer/wheel/touch input rather than the
   * visible-range subscription, because fitContent() itself moves the visible
   * range: mistaking that for user input would suppress the re-fit and leave
   * the chart compressed, which is the very defect being fixed. Failing the
   * other way (a click that didn't actually scale anything stops auto-fit)
   * only ever means "don't touch the user's view".
   */
  const autoFitRef = useRef(true)

  /** Bumped when async chart init() finishes so the data effect runs after candleRef exists. */
  const [chartReadyGen, setChartReadyGen] = useState(0)

  const [crosshairData, setCrosshairData] = useState<CrosshairData | null>(null)
  const markOthersRef = useRef<() => void>(() => {})
  const [initError, setInitError] = useState(false)

  // ── Fibonacci retracement render ───────────────────────────────────────────
  // Draws horizontal price lines on the candle series at the standard Fib
  // ratios, anchored to the swing high/low of the *visible* logical range.
  // Reads only refs, so a single stable identity is safe to reuse from both the
  // data effect and the visible-range subscription.
  const renderFib = useCallback(() => {
    const series = candleRef.current
    if (!series) return

    const clear = () => {
      for (const pl of fibLinesRef.current) {
        try { series.removePriceLine(pl) } catch { /* series may be disposed */ }
      }
      fibLinesRef.current = []
    }

    if (!fibVisibleRef.current) {
      if (fibLinesRef.current.length) clear()
      fibExtremesRef.current = null
      return
    }

    const data = series.data() as CandlestickData<Time>[]
    if (!data.length) {
      if (fibLinesRef.current.length) clear()
      return
    }

    // Visible logical range → clamped data indices (fallback: full series).
    const range = chartRef.current?.timeScale().getVisibleLogicalRange() ?? null
    let lo = 0
    let hi = data.length - 1
    if (range) {
      lo = Math.max(0, Math.floor(range.from))
      hi = Math.min(data.length - 1, Math.ceil(range.to))
      if (lo > hi) { lo = 0; hi = data.length - 1 }
    }

    let high = -Infinity
    let low = Infinity
    for (let i = lo; i <= hi; i++) {
      const d = data[i]
      if (!d) continue
      if (d.high > high) high = d.high
      if (d.low < low) low = d.low
    }

    if (!Number.isFinite(high) || !Number.isFinite(low) || high <= low) {
      if (fibLinesRef.current.length) clear()
      fibExtremesRef.current = null
      return
    }

    // Skip the churn of remove+recreate while panning if the extremes (hence
    // every level) are unchanged from the last draw.
    const prev = fibExtremesRef.current
    if (prev && prev.hi === high && prev.lo === low && fibLinesRef.current.length) return

    clear()
    fibExtremesRef.current = { hi: high, lo: low }
    for (const r of FIB_RATIOS) {
      const pl = series.createPriceLine({
        price: low + (high - low) * r,
        color: FIB_COLOR,
        lineWidth: 1,
        lineStyle: lineStyleDashedRef.current,
        axisLabelVisible: true,
        title: `Fib ${(r * 100).toFixed(1)}%`,
      })
      fibLinesRef.current.push(pl)
    }
  }, [])

  // ── A0. User scale/pan detection (UX-7) ───────────────────────────────────
  // Standalone mount effect: it only flips a ref, so it must not ride along
  // with the async init() — a chunk-load failure there would leave the
  // listeners unattached (or unremovable), and this has nothing to do with the
  // chart instances. Every pane is its own IChartApi with its own scroll/scale,
  // so all four containers are observed.
  useEffect(() => {
    const els = [containerRef.current, rsiRef.current, macdRef.current, atrRef.current]
      .filter((el): el is HTMLDivElement => el != null)
    if (els.length === 0) return

    const markScaled = () => { autoFitRef.current = false }
    // A drag can outlast the arrival of a new timeframe, which fits the view again.
    const markDrag = (event: MouseEvent) => { if (event.buttons) markScaled() }
    // Capture phase: the events land on the lightweight-charts canvas inside
    // the container, so the signal must not depend on them bubbling out.
    const opts = { capture: true, passive: true } as const

    for (const el of els) {
      el.addEventListener('mousedown', markScaled, opts)
      el.addEventListener('wheel', markScaled, opts)
      el.addEventListener('touchstart', markScaled, opts)
      el.addEventListener('touchmove', markScaled, opts)
      el.addEventListener('mousemove', markDrag, opts)
    }
    return () => {
      for (const el of els) {
        el.removeEventListener('mousedown', markScaled, opts)
        el.removeEventListener('wheel', markScaled, opts)
        el.removeEventListener('touchstart', markScaled, opts)
        el.removeEventListener('touchmove', markScaled, opts)
        el.removeEventListener('mousemove', markDrag, opts)
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // ── A. Mount: create chart once ───────────────────────────────────────────
  useEffect(() => {
    let mounted = true
    if (!containerRef.current) return

    const init = async () => {
      const { createChart, CrosshairMode, LineStyle } = await import('lightweight-charts')
      if (!mounted || !containerRef.current) return
      lineStyleDashedRef.current = LineStyle.Dashed

      const main = createChart(containerRef.current, {
        layout: { background: { color: '#0a0a12' }, textColor: '#94a3b8' },
        grid: { vertLines: { color: '#1e1e2e' }, horzLines: { color: '#1e1e2e' } },
        crosshair: {
          mode: CrosshairMode.Normal,
          vertLine: {
            color: '#64748b',
            labelBackgroundColor: '#0f172a',
            style: LineStyle.Dashed,
            width: 1,
            labelVisible: true,
          },
          horzLine: {
            color: '#64748b',
            labelBackgroundColor: '#0f172a',
            style: LineStyle.Dashed,
            width: 1,
            labelVisible: true,
          },
        },
        rightPriceScale: { borderColor: '#1e1e2e' },
        timeScale: { borderColor: '#1e1e2e', timeVisible: true, secondsVisible: false, rightOffset: 5 },
        width: containerRef.current.clientWidth,
        height: (() => {
          const vh = typeof window !== 'undefined' ? window.innerHeight : 800
          if (showRSI) return Math.max(220, Math.min(Math.round(vh * 0.45), 320))
          return Math.max(280, Math.min(Math.round(vh * 0.6), 420))
        })(),
      })

      /** The legend shows the bar under the pointer. */
      const showBar = (param: MouseEventParams<Time>) => {
        if (!param.time || !param.seriesData.size || !candleRef.current || !volumeRef.current) {
          setCrosshairData(null)
          return
        }
        const candleSeries = candleRef.current
        const volumeSeries = volumeRef.current
        const candleData = param.seriesData.get(candleSeries)
        const volumeData = param.seriesData.get(volumeSeries)
        if (candleData && 'open' in candleData) {
          setCrosshairData({
            time: String(param.time),
            open: candleData.open,
            high: candleData.high,
            low: candleData.low,
            close: candleData.close,
            price: candleData.close,
            volume: volumeData && 'value' in volumeData ? volumeData.value : null,
          })
        }
      }
      chartRef.current = main

      // Re-anchor Fibonacci levels to the new swing high/low when the user
      // zooms/pans (no-op when Fib is off or extremes are unchanged).
      main.timeScale().subscribeVisibleLogicalRangeChange(() => {
        if (fibVisibleRef.current) renderFib()
      })

      const cs = main.addCandlestickSeries({
        upColor: '#00d084',
        downColor: '#ff4757',
        borderUpColor: '#00d084',
        borderDownColor: '#ff4757',
        wickUpColor: '#00d084',
        wickDownColor: '#ff4757',
      })
      candleRef.current = cs

      const vs = main.addHistogramSeries({
        color: '#3b82f630',
        priceFormat: { type: 'volume' },
        priceScaleId: 'volume',
      })
      vs.priceScale().applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } })
      volumeRef.current = vs

      // Volume SMA(20) — created once; visibility honours `indicatorsProp.volSma`
      // (default ON) here and via applyOptions from the component's sync effect.
      const volSmaSeries = main.addLineSeries({
        color: '#6366f180',
        lineWidth: 1,
        priceLineVisible: false,
        lastValueVisible: false,
        crosshairMarkerVisible: false,
        visible: indicatorsProp.volSma !== false,
        priceScaleId: 'volume',
      })
      volSmaRef.current = volSmaSeries

      const indMount = indicatorsProp
      for (const p of CHART_EMA_PERIODS) {
        emaLineRefs.current[p] = main.addLineSeries({
          color: CHART_EMA_COLORS[p],
          lineWidth: 1,
          priceLineVisible: false,
          crosshairMarkerVisible: false,
          lastValueVisible: false,
          visible: isEmaLineVisible(indMount, p),
        })
      }
      vwapRef.current = main.addLineSeries({
        color: '#06b6d4',
        lineWidth: 1,
        priceLineVisible: false,
        crosshairMarkerVisible: false,
        lastValueVisible: false,
        visible: indMount.vwap === true,
      })
      // Always create BB series so preset / legend toggles work after mount.
      bbUpperRef.current = main.addLineSeries({
        color: '#fbbf2480',
        lineWidth: 1,
        priceLineVisible: false,
        lastValueVisible: false,
        visible: indMount.bollingerBands === true,
      })
      bbMidRef.current = main.addLineSeries({
        color: '#fbbf2440',
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
        priceLineVisible: false,
        lastValueVisible: false,
        visible: indMount.bollingerBands === true,
      })
      bbLowerRef.current = main.addLineSeries({
        color: '#fbbf2480',
        lineWidth: 1,
        priceLineVisible: false,
        lastValueVisible: false,
        visible: indMount.bollingerBands === true,
      })

      const panels: Array<[IChartApi, ISeriesApi<'Candlestick'> | ISeriesApi<'Line'>]> = [[main, cs]]
      if (showRSI && rsiRef.current) {
        const rc = createChart(rsiRef.current, {
          layout: { background: { color: '#0a0a12' }, textColor: '#94a3b8' },
          grid: { vertLines: { color: '#1e1e2e' }, horzLines: { color: '#1e1e2e' } },
          rightPriceScale: { borderColor: '#1e1e2e' },
          timeScale: { borderColor: '#1e1e2e', timeVisible: true, secondsVisible: false },
          crosshair: { mode: CrosshairMode.Normal },
          width: rsiRef.current.clientWidth,
          height: 90,
        })
        rsiChartRef.current = rc
        const rl = rc.addLineSeries({ color, lineWidth: 1, priceLineVisible: false, lastValueVisible: true })
        rsiLineRef.current = rl
        rsiObRef.current = rc.addLineSeries({
          color: '#ff475760',
          lineWidth: 1,
          priceLineVisible: false,
          lastValueVisible: false,
          lineStyle: LineStyle.Dashed,
        })
        rsiOsRef.current = rc.addLineSeries({
          color: '#00d08460',
          lineWidth: 1,
          priceLineVisible: false,
          lastValueVisible: false,
          lineStyle: LineStyle.Dashed,
        })
        rc.timeScale().fitContent()
        panels.push([rc, rl])
      }

      if (showRSI && macdRef.current) {
        const mc = createChart(macdRef.current, {
          layout: { background: { color: '#0a0a12' }, textColor: '#94a3b8' },
          grid: { vertLines: { color: '#1e1e2e' }, horzLines: { color: '#1e1e2e' } },
          rightPriceScale: { borderColor: '#1e1e2e' },
          timeScale: { borderColor: '#1e1e2e', timeVisible: true, secondsVisible: false },
          crosshair: { mode: CrosshairMode.Normal },
          width: macdRef.current.clientWidth,
          height: 90,
        })
        macdChartRef.current = mc
        const ml = mc.addLineSeries({ color: '#3b82f6', lineWidth: 1, priceLineVisible: false, lastValueVisible: true })
        const sl = mc.addLineSeries({ color: '#f59e0b', lineWidth: 1, priceLineVisible: false, lastValueVisible: true })
        const hl = mc.addHistogramSeries({ priceLineVisible: false, lastValueVisible: false })
        const zl = mc.addLineSeries({ color: '#475569', lineWidth: 1, priceLineVisible: false, lastValueVisible: false })
        macdLineRef.current = ml
        macdSignalRef.current = sl
        macdHistRef.current = hl
        macdZeroRef.current = zl
        mc.timeScale().fitContent()
        panels.push([mc, ml])
      }

      // ATR(14) panel — volatility panel alongside RSI/MACD
      if (showRSI && atrRef.current) {
        const ac = createChart(atrRef.current, {
          layout: { background: { color: '#0a0a12' }, textColor: '#94a3b8' },
          grid: { vertLines: { color: '#1e1e2e' }, horzLines: { color: '#1e1e2e' } },
          rightPriceScale: { borderColor: '#1e1e2e' },
          timeScale: { borderColor: '#1e1e2e', timeVisible: true, secondsVisible: false },
          crosshair: { mode: CrosshairMode.Normal },
          width: atrRef.current.clientWidth,
          height: 80,
        })
        atrChartRef.current = ac
        const al = ac.addLineSeries({
          color: '#a78bfa',
          lineWidth: 1,
          priceLineVisible: false,
          lastValueVisible: true,
          crosshairMarkerVisible: true,
        })
        atrLineRef.current = al
        ac.timeScale().fitContent()
        panels.push([ac, al])
      }

      // The bar under the pointer is marked in the other charts too, at their own value of it (Q-259).
      // The charts share no zoom: where that bar is out of view nothing is marked, because the
      // library would show its value at another date.
      let pointed: { chart: IChartApi; time?: Time } | null = null
      markOthersRef.current = () => {
        const time = pointed?.time
        for (const [chart, series] of panels) {
          if (chart === pointed?.chart) continue
          const x = time === undefined ? null : chart.timeScale().timeToCoordinate(time)
          const inView = x !== null && x >= 0 && x <= chart.timeScale().width()
          const bar: Partial<CandlestickData & LineData> | undefined = inView ? series.data().find((d) => d.time === time) : undefined
          const value = bar?.close ?? bar?.value
          if (time !== undefined && value !== undefined) chart.setCrosshairPosition(value, time, series)
          else chart.clearCrosshairPosition()
        }
      }
      for (const [chart] of panels) {
        chart.subscribeCrosshairMove((param) => {
          // Without a pointer event the library has moved a mark itself (new data, a scroll, a zoom) or the pointer has left.
          if (param.sourceEvent || chart === pointed?.chart) pointed = param.point ? { chart, time: param.time } : null
          if (pointed?.chart !== main) setCrosshairData(null)
          else if (chart === main) showBar(param)
          markOthersRef.current()
        })
        // A chart without a mark sends no event when the bar comes into its view.
        chart.timeScale().subscribeVisibleLogicalRangeChange(() => markOthersRef.current())
      }

      resizeRef.current = new ResizeObserver((entries) => {
        if (!mounted) return
        const { width } = entries[0].contentRect
        main.applyOptions({ width })
        rsiChartRef.current?.applyOptions({ width })
        macdChartRef.current?.applyOptions({ width })
        atrChartRef.current?.applyOptions({ width })

        // UX-7: pushing the new width in is not enough. lightweight-charts
        // preserves barSpacing and the right anchor across a width change, so a
        // chart fitted against an early, narrower width (this container is a
        // grid cell beside the indicator sidebar and settles after init) keeps
        // that spacing forever — the series ends up drawn into 5-15% of the
        // pane with the rest dead space, until something forces a re-fit.
        // Re-fit here, but only while the user hasn't scaled the time scale
        // themselves; their zoom/pan must survive a resize.
        if (!autoFitRef.current) return
        try {
          main.timeScale().fitContent()
          rsiChartRef.current?.timeScale().fitContent()
          macdChartRef.current?.timeScale().fitContent()
          atrChartRef.current?.timeScale().fitContent()
        } catch {
          /* ignore */
        }
      })
      resizeRef.current.observe(containerRef.current)

      if (mounted) setChartReadyGen((g) => g + 1)
    }

    // KL-4 (WS-F F1): init() is async (dynamic import + createChart). Without a
    // .catch, a chunk-load failure or a createChart throw becomes an UNHANDLED
    // promise rejection — error boundaries don't catch async effect rejections,
    // so the chart silently stays blank forever and chartReadyGen never fires.
    // Surface the failure as state so the component can render an accessible
    // fallback instead of a perpetual "loading" chart.
    init().catch((err) => {
      if (mounted) setInitError(true)
      console.error('[useKLineChart] chart init failed', err)
    })

    return () => {
      mounted = false
      drawnRef.current = null
      resizeRef.current?.disconnect()
      resizeRef.current = null
      chartRef.current?.remove()
      chartRef.current = null
      rsiChartRef.current?.remove()
      rsiChartRef.current = null
      macdChartRef.current?.remove()
      macdChartRef.current = null
      candleRef.current = null
      volumeRef.current = null
      for (const p of CHART_EMA_PERIODS) {
        // The ref's object is mutated, never replaced, so reading .current here
        // reaches the same map the effect populated.
        // eslint-disable-next-line react-hooks/exhaustive-deps
        delete emaLineRefs.current[p]
      }
      vwapRef.current = null
      bbUpperRef.current = null
      bbMidRef.current = null
      bbLowerRef.current = null
      rsiLineRef.current = null
      markOthersRef.current = () => {}
      macdLineRef.current = null
      macdSignalRef.current = null
      macdHistRef.current = null
      atrChartRef.current?.remove()
      atrChartRef.current = null
      atrLineRef.current = null
      volSmaRef.current = null
      // Candle series is gone with chart.remove(); just drop our references.
      fibLinesRef.current = []
      fibVisibleRef.current = false
      fibExtremesRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // ── B. Data update ─────────────────────────────────────────────────────────
  useEffect(() => {
    const sortedCandles = sortChartCandles(candles)
    if (!candleRef.current || sortedCandles.length === 0) return

    // A page names the new timeframe before it has its bars, so other bars must have come too.
    const view = `${ticker} ${range}`
    const drawn = drawnRef.current
    const newView = drawn === null || (drawn.view !== view && drawn.candles !== candles)
    if (newView) autoFitRef.current = true

    const times = sortedCandles.map((c) => chartTimeKey(c.time))
    const panes = [chartRef, rsiChartRef, macdChartRef, atrChartRef].flatMap((ref) => ref.current?.timeScale() ?? [])
    const kept = panes.map((scale) => {
      const position = scale.getVisibleLogicalRange()
      const bars = scale.getVisibleRange()
      if (!drawn || !position || !bars) return undefined
      return keepView(position, chartTimeKey(bars.to as string | number), drawn.times, times)
    })

    const candleArr = sortedCandles.map((c) => ({
      time: c.time as Time,
      open: c.open,
      high: c.high,
      low: c.low,
      close: c.close,
    })) as CandlestickData<Time>[]

    // The lines are computed on `counted`, and drawn from its bar `skip` on.
    const counted = [...sortChartCandles(before ?? []), ...sortedCandles]
    const skip = counted.length - sortedCandles.length
    const closes = counted.map((c) => c.close)

    // The library prints two decimals on every axis unless told otherwise.
    const digits = priceDigits(closes[closes.length - 1], ticker)
    const axis = (precision: number) => ({ priceFormat: { type: 'price' as const, precision, minMove: 10 ** -precision } })
    for (const series of [candleRef, vwapRef, bbUpperRef, bbMidRef, bbLowerRef]) series.current?.applyOptions(axis(digits))
    for (const series of Object.values(emaLineRefs.current)) series.applyOptions(axis(digits))
    for (const series of [macdLineRef, macdSignalRef, macdHistRef, macdZeroRef, atrLineRef]) {
      series.current?.applyOptions(axis(digits > 2 ? digits + 1 : 2))
    }

    const volSMA = calcVolumeSMA(counted.map((c) => c.volume), 20)

    const lineData = (values: number[]) =>
      sortedCandles
        .map((c, i) => ({ time: c.time as Time, value: values[skip + i] }))
        .filter((d) => !isNaN(d.value)) as LineData<Time>[]

    const volArr = sortedCandles.flatMap((c, i): HistogramData<Time>[] => {
      if (c.volume === null) return []
      const baseColor = c.close >= c.open ? '#22c55e' : '#ef4444'
      const isUnusual = c.volume > volSMA[skip + i] * 2
      return [{ time: c.time as Time, value: c.volume, color: isUnusual ? baseColor + 'dd' : baseColor + '60' }]
    })

    candleRef.current.setData(candleArr)
    volumeRef.current?.setData(volArr)

    // Only a visible line is computed. A hidden one is emptied: the library puts
    // its times on the axis too, and after a timeframe change those are old bars.
    const fill = (series: ISeriesApi<'Line'> | null | undefined, shown: boolean, points: () => LineData<Time>[]) => {
      if (!series) return
      if (shown) series.setData(points())
      else if (series.data().length > 0) series.setData([])
    }

    // The SMA itself is computed above for the unusual-volume bar colouring.
    fill(volSmaRef.current, indicatorsProp.volSma !== false, () => lineData(volSMA))

    // Fibonacci retracement — anchored to the visible swing high/low.
    fibVisibleRef.current = indicatorsProp.fibonacci === true
    renderFib()

    // KL-6 (perf, WS-P P2): only (re)compute + push EMA data for series that
    // are actually visible. There are ~20 EMA periods but the default is 4 on
    // (9/20/50/200), so the old unconditional loop did ~16 wasted full setData
    // + calcEMA passes on EVERY render — and this effect re-runs on every
    // `candles` change, i.e. every live WebSocket tick. Hidden series are
    // display-toggled off via applyOptions and nothing reads their data (the
    // crosshair tooltip is candle-only), so skipping their data is
    // behaviour-preserving. Toggling a series ON re-runs this effect
    // (indicatorsProp / visSerialised are deps), so the newly-visible series
    // gets its data then. Same predicate as series creation (L421) and the
    // component's visibility sync — mirrors the volSma / vwap / bollingerBands
    // gating already used below.
    for (const p of CHART_EMA_PERIODS) {
      fill(emaLineRefs.current[p], isEmaLineVisible(indicatorsProp, p), () => lineData(calcEMA(closes, p)))
    }

    // Use `vis` (not props-only `indicators`) so in-chart legend toggles refresh series data.
    fill(vwapRef.current, vis.vwap, () => lineData(calcVWAP(counted)))

    const bb = vis.bollingerBands ? calcBollingerBands(closes) : []
    fill(bbUpperRef.current, vis.bollingerBands, () => lineData(bb.map((b) => b.upper)))
    fill(bbMidRef.current, vis.bollingerBands, () => lineData(bb.map((b) => b.mid)))
    fill(bbLowerRef.current, vis.bollingerBands, () => lineData(bb.map((b) => b.lower)))

    if (showRSI && rsiLineRef.current && rsiChartRef.current) {
      const rsiVals = calcRSI(closes)
      rsiLineRef.current.setData(lineData(rsiVals))
      // RSI 70 (overbought) and 30 (oversold) horizontal ref lines
      if (rsiObRef.current && rsiOsRef.current) {
        rsiObRef.current.setData(lineData(rsiVals.map(() => 70)))
        rsiOsRef.current.setData(lineData(rsiVals.map(() => 30)))
      }
    }

    if (showRSI && macdLineRef.current && macdSignalRef.current && macdHistRef.current && macdChartRef.current) {
      const macdVals = calcMACD(closes)
      macdLineRef.current.setData(lineData(macdVals.map((m) => m.macd)))
      macdSignalRef.current.setData(lineData(macdVals.map((m) => m.signal)))
      macdHistRef.current.setData(
        sortedCandles
          .map((c, i) => ({
            time: c.time as Time,
            value: macdVals[skip + i].histogram,
            color: macdVals[skip + i].histogram >= 0 ? '#00d08490' : '#ff475790',
          }))
          .filter((d) => !isNaN(d.value)) as HistogramData<Time>[]
      )
      // MACD zero line
      if (macdZeroRef.current) {
        macdZeroRef.current.setData(lineData(macdVals.map(() => 0)))
      }
    }

    // ATR(14) data
    if (showRSI && atrLineRef.current && atrChartRef.current) {
      const atrVals = calcATR(counted, 14)
      atrLineRef.current.setData(lineData(atrVals))
    }

    markOthersRef.current()
    drawnRef.current = { view: newView ? view : drawn.view, candles, times }
    panes.forEach((scale, i) => {
      const position = kept[i]
      if (autoFitRef.current || position === null) scale.fitContent()
      else if (position) scale.setVisibleLogicalRange(position)
    })
    // `vis` is tracked through `visSerialised` (its JSON.stringify), so a new
    // object with identical flags does not re-run this effect.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [candles, before, ticker, range, showRSI, indicatorsProp, visSerialised, chartReadyGen, renderFib])

  return {
    chartReadyGen,
    initError,
    crosshairData,
    setCrosshairData,
    emaLineRefs,
    vwapRef,
    bbUpperRef,
    bbMidRef,
    bbLowerRef,
    volSmaRef,
  }
}
