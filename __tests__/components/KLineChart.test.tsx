// @vitest-environment jsdom
/**
 * KL-10 — render smoke test for components/KLineChart.tsx + hooks/useKLineChart.ts.
 *
 * The chart hook drives an imperative lightweight-charts canvas and had ZERO
 * automated coverage. These tests mock `lightweight-charts` so we can assert,
 * without a real canvas, that EACH indicator toggle maps to a real series
 * operation — closing the loop on the three "user-visible lie" findings:
 *
 *   KL-1  Fibonacci: enabling `fibonacci` must draw retracement *price lines*
 *         on the candle series (previously NO createPriceLine existed anywhere).
 *   KL-2  Vol SMA(20): the series visibility must follow the `volSma` flag
 *         (previously created `visible:false` and never toggled, while the
 *         legend hard-coded it ON).
 *   KL-3  EMA / VWAP / Bollinger toggles map to series `visible` options.
 *
 * The lightweight-charts mock is built inside `vi.hoisted` so the hoisted
 * `vi.mock` factory can reference it (the established pattern in this repo).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import KLineChart, { legendChangePct } from '@/components/KLineChart'
import { CHART_EMA_COLORS, allEmaOff } from '@/lib/chartEma'

// ─── lightweight-charts mock ─────────────────────────────────────────────────

interface SeriesStub {
  kind: 'candle' | 'histogram' | 'line'
  opts: Record<string, unknown>
  applyOptionsCalls: Record<string, unknown>[]
  priceLines: Record<string, unknown>[]
  setData: ReturnType<typeof vi.fn>
  update: ReturnType<typeof vi.fn>
  applyOptions: ReturnType<typeof vi.fn>
  setMarkers: ReturnType<typeof vi.fn>
  data: () => Record<string, number>[]
  priceScale: ReturnType<typeof vi.fn>
  createPriceLine: ReturnType<typeof vi.fn>
  removePriceLine: ReturnType<typeof vi.fn>
}

/** Shape of the `subscribeCrosshairMove` payload the hook reads. */
interface CrosshairParam {
  time?: string | number
  seriesData: Map<unknown, Record<string, number>>
  point?: { x: number; y: number }
  /** Only when a pointer moved it: after new data the library repeats the last position without. */
  sourceEvent?: object
}

interface TimeScaleStub {
  fitContent: ReturnType<typeof vi.fn>
  getVisibleLogicalRange: ReturnType<typeof vi.fn>
  getVisibleRange: ReturnType<typeof vi.fn>
  setVisibleLogicalRange: ReturnType<typeof vi.fn>
  subscribeVisibleLogicalRangeChange: ReturnType<typeof vi.fn>
}

interface ChartStub {
  series: SeriesStub[]
  /** Handlers registered via subscribeCrosshairMove — invoked to simulate hover. */
  crosshairHandlers: Array<(p: CrosshairParam) => void>
  /** Where the page put the crosshair of this chart: `[value, time]`, or null. */
  crosshair: () => [number, string | number] | null
  addCandlestickSeries: ReturnType<typeof vi.fn>
  addHistogramSeries: ReturnType<typeof vi.fn>
  addLineSeries: ReturnType<typeof vi.fn>
  applyOptions: ReturnType<typeof vi.fn>
  timeScale: () => TimeScaleStub
  remove: ReturnType<typeof vi.fn>
}

const lwc = vi.hoisted(() => {
  const charts: ChartStub[] = []

  function makeSeries(kind: SeriesStub['kind'], opts: Record<string, unknown>): SeriesStub {
    let stored: Record<string, number>[] = []
    const priceLines: Record<string, unknown>[] = []
    const applyOptionsCalls: Record<string, unknown>[] = []
    return {
      kind,
      opts,
      applyOptionsCalls,
      priceLines,
      setData: vi.fn((d: Record<string, number>[]) => { stored = d }),
      // As the library does: the last bar is replaced, a later one is added, an earlier one throws.
      update: vi.fn((bar: Record<string, number>) => {
        const last = stored[stored.length - 1]
        if (last && bar.time < last.time) throw new Error('Cannot update oldest data')
        stored = last?.time === bar.time ? [...stored.slice(0, -1), bar] : [...stored, bar]
      }),
      applyOptions: vi.fn((o: Record<string, unknown>) => { applyOptionsCalls.push(o) }),
      setMarkers: vi.fn(),
      data: vi.fn(() => stored),
      priceScale: vi.fn(() => ({ applyOptions: vi.fn() })),
      createPriceLine: vi.fn((o: Record<string, unknown>) => {
        const pl = { ...o }
        priceLines.push(pl)
        return pl
      }),
      removePriceLine: vi.fn((pl: Record<string, unknown>) => {
        const i = priceLines.indexOf(pl)
        if (i >= 0) priceLines.splice(i, 1)
      }),
    }
  }

  function makeChart(): ChartStub {
    const series: SeriesStub[] = []
    const crosshairHandlers: Array<(p: CrosshairParam) => void> = []
    let crosshair: [number, string | number] | null = null
    const timeScale = {
      fitContent: vi.fn(),
      getVisibleLogicalRange: vi.fn(() => ({ from: 0, to: 1000 })),
      getVisibleRange: vi.fn(() => null),
      setVisibleLogicalRange: vi.fn(),
      subscribeVisibleLogicalRangeChange: vi.fn(),
    }
    return {
      series,
      crosshairHandlers,
      crosshair: () => crosshair,
      addCandlestickSeries: vi.fn((o: Record<string, unknown>) => {
        const s = makeSeries('candle', o); series.push(s); return s
      }),
      addHistogramSeries: vi.fn((o: Record<string, unknown>) => {
        const s = makeSeries('histogram', o); series.push(s); return s
      }),
      addLineSeries: vi.fn((o: Record<string, unknown>) => {
        const s = makeSeries('line', o); series.push(s); return s
      }),
      subscribeCrosshairMove: vi.fn((cb: (p: CrosshairParam) => void) => {
        crosshairHandlers.push(cb)
      }),
      setCrosshairPosition: vi.fn((value: number, time: string | number) => { crosshair = [value, time] }),
      clearCrosshairPosition: vi.fn(() => { crosshair = null }),
      timeScale: vi.fn(() => timeScale),
      applyOptions: vi.fn(),
      remove: vi.fn(),
    } as unknown as ChartStub
  }

  return {
    charts,
    createChart: vi.fn(() => { const c = makeChart(); charts.push(c); return c }),
    CrosshairMode: { Normal: 0, Magnet: 1, Hidden: 2 },
    LineStyle: { Solid: 0, Dotted: 1, Dashed: 2, LargeDashed: 3, SparseDotted: 4 },
  }
})

vi.mock('lightweight-charts', () => ({
  createChart: lwc.createChart,
  CrosshairMode: lwc.CrosshairMode,
  LineStyle: lwc.LineStyle,
}))

// ─── fixtures + helpers ──────────────────────────────────────────────────────

const CANDLES = Array.from({ length: 30 }, (_, i) => {
  const base = 100 + i
  return {
    time: `2024-01-${String(i + 1).padStart(2, '0')}`,
    open: base,
    high: base + 5 + (i % 3),
    low: base - 4 - (i % 2),
    close: base + (i % 2 ? 2 : -1),
    volume: 1_000_000 + i * 10_000,
  }
})
const DATA_HIGH = Math.max(...CANDLES.map((c) => c.high))
const DATA_LOW = Math.min(...CANDLES.map((c) => c.low))

type Flags = Record<string, boolean>

/** Full indicator-flag object (avoids the dev "missing key" warning). */
function flags(overrides: Flags = {}): Flags {
  return {
    ...allEmaOff(),
    vwap: false,
    bollingerBands: false,
    fibonacci: false,
    volSma: true,
    ...overrides,
  }
}

/** Renders the chart and resolves once the async init + first data effect ran. */
async function mountChart(indicators: Flags, candles: typeof CANDLES = CANDLES, currency: string | null = 'USD', showRSI = false) {
  const utils = render(
    <KLineChart
      currency={currency}
      missingDay={null} interval={null} range="1D"
      candles={candles}
      color="#3b82f6"
      ticker="TEST"
      showRSI={showRSI}
      indicators={indicators}
    />,
  )
  await waitFor(() => expect(lwc.charts.length).toBeGreaterThan(0))
  const chart = lwc.charts[lwc.charts.length - (showRSI ? 4 : 1)]
  const candle = chart.series.find((s) => s.kind === 'candle')!
  // setData on the candle series is the last step of the data effect, after
  // which renderFib has run — so awaiting it guarantees the full path executed.
  await waitFor(() => expect(candle.setData).toHaveBeenCalled())
  return { chart, candle, ...utils }
}

/** Effective visibility = last applyOptions({visible}) if any, else creation opts. */
function effectiveVisible(s: SeriesStub | undefined): boolean | undefined {
  if (!s) return undefined
  for (let i = s.applyOptionsCalls.length - 1; i >= 0; i--) {
    const call = s.applyOptionsCalls[i]
    if ('visible' in call) return call.visible as boolean
  }
  return s.opts.visible as boolean | undefined
}

const lineByColor = (chart: ChartStub, color: string) =>
  chart.series.find((s) => s.kind === 'line' && s.opts.color === color)

/**
 * VWAP shares its color (#06b6d4 / cyan-500) with EMA period 6, and the EMA
 * lines are created before VWAP — so pick the LAST series with that color.
 */
const vwapSeries = (chart: ChartStub) => {
  const matches = chart.series.filter((s) => s.kind === 'line' && s.opts.color === '#06b6d4')
  return matches[matches.length - 1]
}

/** ResizeObserver callbacks registered by the hook — invoked to simulate a resize. */
type ResizeEntryStub = { contentRect: { width: number; height: number } }
let resizeCallbacks: Array<(entries: ResizeEntryStub[]) => void> = []

beforeEach(() => {
  lwc.charts.length = 0
  lwc.createChart.mockClear()
  resizeCallbacks = []
  vi.stubGlobal('ResizeObserver', class {
    constructor(cb: (entries: ResizeEntryStub[]) => void) { resizeCallbacks.push(cb) }
    observe() {}
    unobserve() {}
    disconnect() {}
  })
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

// ─── tests ───────────────────────────────────────────────────────────────────

describe('KLineChart render smoke (KL-10)', () => {
  it('creates candle, volume and Vol-SMA series on mount', async () => {
    const { chart } = await mountChart(flags())

    expect(lwc.createChart).toHaveBeenCalledTimes(1)
    expect(chart.series.some((s) => s.kind === 'candle')).toBe(true)
    expect(chart.series.some((s) => s.kind === 'histogram')).toBe(true)
    expect(lineByColor(chart, '#6366f180')).toBeDefined() // Vol SMA(20)
  })

  it('KL-2: Vol SMA(20) series is VISIBLE by default and feeds data', async () => {
    const { chart } = await mountChart(flags({ volSma: true }))
    const volSma = lineByColor(chart, '#6366f180')

    expect(effectiveVisible(volSma)).toBe(true)
    expect(volSma!.setData).toHaveBeenCalled() // data pushed when visible
  })

  it('KL-2: toggling Vol SMA(20) off hides the real series and skips its data', async () => {
    const { chart } = await mountChart(flags({ volSma: false }))
    const volSma = lineByColor(chart, '#6366f180')

    expect(effectiveVisible(volSma)).toBe(false)
    expect(volSma!.setData).not.toHaveBeenCalled() // gated on visibility
  })

  it('KL-3: EMA line visibility follows the indicator flags', async () => {
    const { chart } = await mountChart(flags({ ema9: true, ema20: false }))

    expect(effectiveVisible(lineByColor(chart, CHART_EMA_COLORS[9]))).toBe(true)
    expect(effectiveVisible(lineByColor(chart, CHART_EMA_COLORS[20]))).toBe(false)
  })

  it('KL-6: hidden EMA series skip setData (per-tick perf); visible ones push data', async () => {
    // ema9 visible, ema20 hidden (default-off). The data effect must push data
    // only to the visible series — hidden EMAs are display-toggled off and
    // nothing reads their data, so skipping their per-tick setData is the perf
    // win (and behaviour-preserving). Mirrors the Vol-SMA gating above.
    const { chart } = await mountChart(flags({ ema9: true, ema20: false }))
    const ema9 = lineByColor(chart, CHART_EMA_COLORS[9])
    const ema20 = lineByColor(chart, CHART_EMA_COLORS[20])

    expect(ema9!.setData).toHaveBeenCalled()       // visible → data pushed
    expect(ema20!.setData).not.toHaveBeenCalled()  // hidden → gated (KL-6)
  })

  it('KL-4: surfaces an accessible fallback when async chart init fails', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    // Force createChart to throw on this mount so the async init() rejects —
    // simulating a dynamic-import chunk-load failure or a createChart throw.
    lwc.createChart.mockImplementationOnce(() => {
      throw new Error('chunk load failed')
    })

    const utils = render(
      <KLineChart currency="USD" missingDay={null} interval={null} range="1D" candles={CANDLES} color="#3b82f6" ticker="TEST" showRSI={false} indicators={flags()} />,
    )

    // The hook's init().catch sets initError → the component renders an alert
    // fallback and an aria-label that announces the failure (instead of a
    // perpetual "loading" chart and an unhandled promise rejection).
    await waitFor(() => expect(utils.getByRole('alert')).toBeInTheDocument())
    expect(utils.getByRole('img', { name: /failed to load/i })).toBeInTheDocument()
    expect(errSpy).toHaveBeenCalled() // failure is logged for operators
    errSpy.mockRestore()
  })

  it('KL-3: VWAP and Bollinger toggles drive series visibility', async () => {
    const { chart } = await mountChart(flags({ vwap: true, bollingerBands: true }))

    expect(effectiveVisible(vwapSeries(chart))).toBe(true) // VWAP
    const bbBands = chart.series.filter(
      (s) => s.kind === 'line' && (s.opts.color === '#fbbf2480' || s.opts.color === '#fbbf2440'),
    )
    expect(bbBands).toHaveLength(3) // upper / mid / lower
    expect(bbBands.every((s) => effectiveVisible(s) === true)).toBe(true)
  })

  it('KL-3: VWAP and Bollinger are hidden when their flags are off', async () => {
    const { chart } = await mountChart(flags({ vwap: false, bollingerBands: false }))

    expect(effectiveVisible(vwapSeries(chart))).toBe(false)
    const bbBands = chart.series.filter(
      (s) => s.kind === 'line' && (s.opts.color === '#fbbf2480' || s.opts.color === '#fbbf2440'),
    )
    expect(bbBands.every((s) => effectiveVisible(s) === false)).toBe(true)
  })

  it('KL-1: Fibonacci preset draws 7 retracement price lines spanning the swing high/low', async () => {
    const { candle } = await mountChart(flags({ fibonacci: true }))

    expect(candle.createPriceLine).toHaveBeenCalledTimes(7)
    expect(candle.priceLines).toHaveLength(7)

    const prices = candle.createPriceLine.mock.calls.map((c) => (c[0] as { price: number }).price)
    expect(Math.min(...prices)).toBeCloseTo(DATA_LOW) // 0% level = swing low
    expect(Math.max(...prices)).toBeCloseTo(DATA_HIGH) // 100% level = swing high

    const titles = candle.createPriceLine.mock.calls.map((c) => (c[0] as { title: string }).title)
    expect(titles).toContain('Fib 61.8%')
  })

  it('KL-1: no price lines are drawn when Fibonacci is off', async () => {
    const { candle } = await mountChart(flags({ fibonacci: false }))
    expect(candle.createPriceLine).not.toHaveBeenCalled()
    expect(candle.priceLines).toHaveLength(0)
  })
})

// ─── UX-7: the series must be re-fitted when the container resizes ───────────

describe('KLineChart resize re-fit (UX-7)', () => {
  /** Fires the hook's ResizeObserver callback with a new container width. */
  function resizeTo(width: number) {
    expect(resizeCallbacks.length).toBeGreaterThan(0)
    act(() => { resizeCallbacks[0]([{ contentRect: { width, height: 300 } }]) })
  }

  it('re-fits the time scale on resize while the user has not scaled it', async () => {
    const { chart } = await mountChart(flags())
    const timeScale = chart.timeScale()
    // Clear the init/data-effect fits so the assertion is about THIS resize.
    timeScale.fitContent.mockClear()
    chart.applyOptions.mockClear()

    resizeTo(900)

    expect(chart.applyOptions).toHaveBeenCalledWith({ width: 900 })
    // Pushing the width alone leaves barSpacing (and so the compressed series)
    // untouched — the fit is the part that repairs the pane.
    expect(timeScale.fitContent).toHaveBeenCalled()
  })

  it('leaves the view alone on resize once the user has zoomed or panned', async () => {
    const { chart, getByRole } = await mountChart(flags())
    const timeScale = chart.timeScale()

    // Wheel-zoom over the chart canvas container = user-owned view from here on.
    fireEvent.wheel(getByRole('img'))
    timeScale.fitContent.mockClear()
    chart.applyOptions.mockClear()

    resizeTo(900)

    expect(chart.applyOptions).toHaveBeenCalledWith({ width: 900 }) // still tracks width
    expect(timeScale.fitContent).not.toHaveBeenCalled()             // but never re-fits
  })

  it('a drag on the pane also counts as user scaling', async () => {
    const { chart, getByRole } = await mountChart(flags())
    const timeScale = chart.timeScale()

    fireEvent.mouseDown(getByRole('img'))
    timeScale.fitContent.mockClear()

    resizeTo(900)

    expect(timeScale.fitContent).not.toHaveBeenCalled()
  })
})

// ─── UX-8: legend change % is the session change, not the candle body ────────

/**
 * A gap-DOWN bar whose body is UP: previous close 100, latest bar opens at 90
 * and closes at 95. Body = (95 − 90) / 90 = +5.56 % (green ▲); session change
 * vs the previous close = (95 − 100) / 100 = −5.00 % (red ▼). The two bases
 * disagree in SIGN, which is exactly the header-vs-legend contradiction UX-8
 * reported, so this fixture fails loudly if the basis ever reverts.
 */
const GAP_DOWN_CANDLES = [
  { time: '2024-02-01', open: 98, high: 101, low: 97, close: 100, volume: 1_000_000 },
  { time: '2024-02-02', open: 90, high: 96, low: 89, close: 95, volume: 2_400_000 },
]

describe('KLineChart legend change % (UX-8)', () => {
  it('measures against the PREVIOUS bar close, not the latest candle body', () => {
    expect(legendChangePct(GAP_DOWN_CANDLES)).toBeCloseTo(-5, 10)
  })

  it('falls back to the candle body when there is no previous bar', () => {
    expect(legendChangePct([{ open: 90, close: 95 }])).toBeCloseTo(5.5555, 3)
  })

  it('returns null when there is no candle, or no usable basis', () => {
    expect(legendChangePct([])).toBeNull()
    expect(legendChangePct([{ open: 0, close: 95 }])).toBeNull()
  })

  it('renders the session change — sign, glyph and colour — in the legend', async () => {
    const { getByText } = await mountChart(flags(), GAP_DOWN_CANDLES)

    // −5.00 %, not the +5.56 % candle body the old formula produced.
    const chg = getByText('−5.00%')
    expect(chg).toBeInTheDocument()
    expect(chg.className).toContain('text-red-400')
    // The glyph reads from the same basis as the number it colours.
    expect(getByText('▼ $95.00')).toBeInTheDocument()
  })
})

// ─── UX-37: crosshair OHLCV readout reaches the page ─────────────────────────

describe('KLineChart crosshair OHLCV readout (UX-37)', () => {
  /** Simulates a crosshair move over a bar of the main chart. */
  function hover(chart: ChartStub, candle: SeriesStub, bar: Record<string, number>, volume: number) {
    const volSeries = chart.series.find((s) => s.kind === 'histogram')!
    const seriesData = new Map<unknown, Record<string, number>>([
      [candle, bar],
      [volSeries, { value: volume }],
    ])
    act(() => { chart.crosshairHandlers[0]({ time: '2024-01-10', seriesData }) })
  }

  it('shows the hovered bar OHLCV in the legend the pages actually render', async () => {
    const { chart, candle, getByText, queryByRole } = await mountChart(flags())

    // Every call site passes `hideTimeframeSelector`, so the built-in timeframe
    // row — where this readout used to live, unreachable — is absent here too.
    expect(queryByRole('button', { name: 'Timeframe 1D' })).toBeNull()

    hover(chart, candle, { open: 109, high: 115, low: 105, close: 111 }, 2_500_000)

    expect(getByText('109.00')).toBeInTheDocument() // O
    expect(getByText('115.00')).toBeInTheDocument() // H
    expect(getByText('105.00')).toBeInTheDocument() // L
    expect(getByText('111.00')).toBeInTheDocument() // C
    expect(getByText('2.50M')).toBeInTheDocument()  // Vol
  })

  it('replaces the last-bar summary while hovering and restores it on mouse-out', async () => {
    const { chart, candle, getByText, queryByText } = await mountChart(flags())
    const summary = () => queryByText(/^[▲▼] \$/)

    expect(summary()).toBeInTheDocument()

    hover(chart, candle, { open: 109, high: 115, low: 105, close: 111 }, 2_500_000)
    expect(summary()).toBeNull()

    // Mouse-out: lightweight-charts fires with no time / no series data.
    act(() => { chart.crosshairHandlers[0]({ seriesData: new Map() }) })
    expect(summary()).toBeInTheDocument()
    expect(getByText('Vol 1.29M')).toBeInTheDocument() // last bar volume is back
  })
})

// ─── Q-259: one crosshair over the price chart and the panels below it ───────

describe('KLineChart crosshair', () => {
  // MACD needs more than the 30 bars of CANDLES.
  const BARS = Array.from({ length: 60 }, (_, i) => ({ ...CANDLES[i % 30], time: new Date(Date.UTC(2024, 0, 1 + i)).toISOString().slice(0, 10) }))
  const POINT = { x: 300, y: 73 }
  const send = (chart: ChartStub, p: Partial<CrosshairParam>) =>
    act(() => { chart.crosshairHandlers.forEach((h) => h({ seriesData: new Map(), ...p })) })
  const point = (chart: ChartStub, time: string) => send(chart, { time, point: POINT, sourceEvent: {} })
  const leave = (chart: ChartStub) => send(chart, {})
  const newData = (chart: ChartStub, time: string, seriesData = new Map()) => send(chart, { time, point: POINT, seriesData })
  const valueAt = (s: SeriesStub, time: string) => s.data().find((d) => String(d.time) === time)!

  async function panels() {
    const view = await mountChart(flags(), BARS, 'USD', true)
    const [main, rsi, macd, atr] = lwc.charts.slice(-4)
    return { ...view, main, rsi, macd, atr, others: (c: ChartStub) => [main, rsi, macd, atr].filter((o) => o !== c) }
  }

  it('marks the same bar in every chart, each at its own value', async () => {
    const { main, rsi, macd, atr } = await panels()
    point(main, '2024-02-20')
    for (const c of [rsi, macd, atr]) expect(c.crosshair()).toEqual([valueAt(c.series[0], '2024-02-20').value, '2024-02-20'])
    expect(main.crosshair()).toBeNull()
    point(rsi, '2024-02-21')
    expect(main.crosshair()).toEqual([valueAt(main.series[0], '2024-02-21').close, '2024-02-21'])
    for (const c of [macd, atr]) expect(c.crosshair()![1]).toBe('2024-02-21')
  })

  it('marks nothing where a panel has no value yet', async () => {
    const { main, rsi, macd, atr } = await panels()
    point(main, '2024-02-20')
    point(main, '2024-01-02')
    for (const c of [rsi, macd, atr]) expect(c.crosshair()).toBeNull()
  })

  it.each(['main', 'rsi', 'macd', 'atr'] as const)('leaves no mark behind when the pointer leaves: %s', async (name) => {
    const all = await panels()
    point(all[name], '2024-02-20')
    leave(all[name])
    for (const c of all.others(all[name])) expect(c.crosshair()).toBeNull()
  })

  it('new data moves no mark, and the legend is the newest bar again after a panel was left', async () => {
    const { main, rsi, candle, queryByText } = await panels()
    const summary = () => queryByText(/^[▲▼] \$/)
    point(rsi, '2024-02-20')
    newData(main, '2024-02-20', new Map([[candle, { open: 1, high: 4, low: 1, close: 2 }]]))
    expect(rsi.crosshair()).toBeNull()
    leave(rsi)
    expect(summary()).toBeInTheDocument()
  })
})

// ─── Q-170 (UX-8/UX-10): legend honesty + phone layout ───────────────────────

describe('KLineChart legend (Q-170)', () => {
  // On the ranges 1D to 1M a stock has 9 to 24 daily bars.
  it('says why a chosen line is not there (Q-250)', async () => {
    const lines = flags({ ema9: true, vwap: true, bollingerBands: true })
    const { getByTestId, unmount } = await mountChart(lines, CANDLES.slice(0, 20))
    const legend = getByTestId('kline-legend').textContent
    expect(legend).toContain('EMA 9VWAP 20: needs more than 20 barsBB(20,2): needs more than 20 barsVol SMA(20): needs more than 20 bars')
    unmount()
    const more = await mountChart(lines, CANDLES.slice(0, 21))
    expect(more.getByTestId('kline-legend').textContent).not.toContain('needs more')
    const typical = (c: (typeof CANDLES)[number]) => (c.high + c.low + c.close) / 3
    const vwap = (bars: typeof CANDLES) => bars.reduce((sum, c) => sum + typical(c) * c.volume, 0) / bars.reduce((sum, c) => sum + c.volume, 0)
    const points = vwapSeries(more.chart).data()
    expect(points.map((p) => p.time)).toEqual(CANDLES.slice(19, 21).map((c) => c.time))
    expect(points[0].value).toBeCloseTo(vwap(CANDLES.slice(0, 20)), 9)
    expect(points[1].value).toBeCloseTo(vwap(CANDLES.slice(1, 21)), 9)
  })

  // An index or a currency pair has bars without any volume (Q-250).
  it('says that there is no volume when a line needs it', async () => {
    const lines = flags({ ema20: true, vwap: true })
    const still = CANDLES.map((c, i) => (i < CANDLES.length - 20 ? c : { ...c, volume: 0 }))
    const { getByTestId, unmount } = await mountChart(lines, still)
    expect(getByTestId('kline-legend').textContent).toMatch(/EMA 20VWAP 20: no volumeVol SMA\(20\)$/)
    unmount()
    const last = await mountChart(lines, still.map((c, i) => (i === still.length - 1 ? { ...c, volume: 5 } : c)))
    expect(last.getByTestId('kline-legend').textContent).toMatch(/EMA 20VWAP 20Vol SMA\(20\)$/)
  })

  it('does not advertise markers that no longer exist (Dark Pool / News)', async () => {
    const { getByTestId } = await mountChart(flags())
    const text = getByTestId('kline-legend').textContent ?? ''
    expect(text).not.toMatch(/Dark Pool/i)
    expect(text).not.toMatch(/News/i)
  })

  it('is in normal flow on phones: absolute positioning only from the sm breakpoint', async () => {
    const { getByTestId } = await mountChart(flags())
    const tokens = getByTestId('kline-legend').className.split(/\s+/)
    // A bare `absolute` would overlay the 280-420px canvas on a phone.
    expect(tokens).not.toContain('absolute')
    expect(tokens).toContain('sm:absolute')
    expect(tokens).toContain('relative')
  })
})

// ─── Q-195: last price, H, L and ATR carry the unit of the candles ───────────

describe('KLineChart price unit (Q-195)', () => {
  /** Every bar identical, so last price, H, L and ATR(14) = high − low are known. */
  const flat = (close: number, spread: number) => CANDLES.map((c) => ({
    ...c, open: close, close, high: close + spread / 2, low: close - spread / 2,
  }))

  async function legend(currency: string | null, close = 1250.5, spread = 3, ticker = 'TEST') {
    const utils = render(
      <KLineChart currency={currency} missingDay={null} interval={null} range="1D" candles={flat(close, spread)} color="#3b82f6" ticker={ticker} showRSI indicators={flags()} />,
    )
    await waitFor(() => expect(utils.container.textContent).toContain('ATR(14)'))
    return `${utils.container.textContent} ${utils.container.querySelector('[role=img]')?.getAttribute('aria-label')}`
  }

  it.each([
    ['USD', '▲ $1,250.50', 'H $1,252.00 L $1,249.00', 'ATR(14) $3.00'],
    ['GBp', '▲ 1,250.50 GBp', 'H 1,252.00 GBp L 1,249.00 GBp', 'ATR(14) 3.00 GBp'],
    [null, '▲ 1,250.50', 'H 1,252.00 L 1,249.00', 'ATR(14) 3.00'],
  ])('%s: last price, high, low and ATR', async (currency, last, range, atr) => {
    const text = await legend(currency)
    expect(text).toContain(last)
    expect(text).toContain(range)
    expect(text).toContain(atr)
    if (currency !== 'USD') expect(text).not.toContain('$')
  })

  it('hovered prices below 1 keep their figures', async () => {
    const { chart, candle, container } = await mountChart(flags())
    act(() => { chart.crosshairHandlers[0]({ time: '2024-01-10', seriesData: new Map([[candle, { open: 0.000001, high: 0.000004, low: 0.0000005, close: 0.000003 }]]) }) })
    expect(container.textContent).toContain('O 0.000001000H 0.000004000L 0.0000005000C 0.000003000')
  })

  it('a high and low below 100 keep their decimals', async () => {
    expect(await legend('USD', 5.25, 0.5)).toContain('H $5.50 L $5.00')
  })

  it('a currency pair has four decimals everywhere (Q-245)', async () => {
    const text = await legend('USD', 1.23456, 0.02, 'AAABBB=X')
    for (const shown of ['▲ $1.2346', 'H $1.2446 L $1.2246', 'Latest close $1.2346', 'range $1.2246–$1.2446']) expect(text).toContain(shown)
    await waitFor(() => expect(lwc.charts[0].crosshairHandlers.length).toBeGreaterThan(0))
    const candle = lwc.charts[0].series.find((s) => s.kind === 'candle')
    act(() => { lwc.charts[0].crosshairHandlers[0]({ time: '2024-01-10', seriesData: new Map([[candle, { open: 1.23456, high: 1.24456, low: 1.22456, close: 1.23654 }]]) }) })
    expect(document.body.textContent).toContain('O 1.2346H 1.2446L 1.2246C 1.2365')
  })

  it.each([
    ['TEST', 0.000003, 9, 10], ['TEST', 1250.5, 2, 2], ['TEST', 1.23456, 2, 2], ['AAABBB=X', 1.23456, 4, 5],
  ])('the axis of %s at %s has %i decimals, and %i under MACD and ATR', async (ticker, close, price, difference) => {
    await legend('USD', close, close / 100, ticker)
    const decimals = (s: { applyOptionsCalls: Record<string, unknown>[] }) =>
      s.applyOptionsCalls.map((o) => (o.priceFormat as { precision: number; minMove: number } | undefined)).filter((f) => f)
    const [main, , macd, atr] = await waitFor(() => {
      expect(lwc.charts.length).toBeGreaterThan(3)
      const four = lwc.charts.slice(-4)
      expect(four[0].series[0].setData).toHaveBeenCalled()
      return four
    })
    for (const s of main.series.filter((x) => x.kind !== 'histogram' && x.opts.priceScaleId !== 'volume')) {
      expect(decimals(s).at(-1)).toEqual({ type: 'price', precision: price, minMove: 10 ** -price })
    }
    for (const s of [...macd.series, ...atr.series]) expect(decimals(s).at(-1)?.precision).toBe(difference)
  })

  it('the axis follows the newest price and the security (Q-245)', async () => {
    const candles = flat(1.2, 0.01).map((c, i) => (i === 0 ? { ...c, open: 12, high: 12, low: 12, close: 12 } : c))
    const indicators = flags() // the same object both times: only the ticker changes
    const chart = (ticker: string) => <KLineChart currency="USD" missingDay={null} interval={null} range="1D" candles={candles} color="#3b82f6" ticker={ticker} showRSI indicators={indicators} />
    const { rerender } = render(chart('AAABBB=X'))
    const precision = () => {
      const candle = lwc.charts.flatMap((c) => c.series).filter((s) => s.kind === 'candle').at(-1)
      const formats = candle?.applyOptionsCalls.map((o) => o.priceFormat as { precision: number } | undefined).filter((f) => f)
      return formats?.at(-1)?.precision
    }
    await waitFor(() => expect(precision()).toBe(4))
    rerender(chart('TEST'))
    await waitFor(() => expect(precision()).toBe(2))
  })

  // Rounded to whole dollars this low read 124, above the price.
  it('high and low from 100 up are not rounded to whole units (Q-245)', async () => {
    expect(await legend('USD', 123.75, 0.4)).toContain('H $123.95 L $123.55')
  })

  it.each([
    ['XX=F', 67.89, 2.31, '$2.31'], ['AAABBB=X', 1.23456, 0.02, '$0.02000'], ['TEST', 12.5, 0.4, '$0.4000'],
  ])('the ATR of %s at %s has the decimals of the price or more (Q-245)', async (ticker, close, spread, atr) => {
    expect(/ATR\(14\) (\$[\d.]+)/.exec(await legend('USD', close, spread, ticker))?.[1]).toBe(atr)
  })

  it('an ATR of 1,000 or more gets the thousands separator the other prices have', async () => {
    expect(await legend('USD', 60_000, 1500)).toContain('ATR(14) $1,500.00')
  })
})

describe('KLineChart refresh (Q-197)', () => {
  const later = (i: number, close: number) => ({ ...CANDLES[29], time: `2024-02-0${i}`, close, volume: close })
  const props = { currency: 'USD', missingDay: null, interval: null, range: '1D', color: '#3b82f6', ticker: 'TEST', showRSI: false, indicators: flags() }

  it.each([
    ['one new bar, and the bar before it was corrected', [later(1, 128), later(2, 131)]],
    ['one new bar, nothing else changed', [later(1, 127), later(2, 131)]],
    ['the last bar moved', [later(1, 129)]],
    ['two new bars', [later(1, 128), later(2, 131), later(3, 132)]],
  ])('%s: the canvas shows the bars of the last answer', async (_name, tail) => {
    const { chart, candle, rerender } = await mountChart(flags(), [...CANDLES, later(1, 127)])
    const volume = chart.series.find((s) => s.kind === 'histogram')!
    rerender(<KLineChart {...props} candles={[...CANDLES, ...tail]} />)
    await waitFor(() => expect(candle.data()).toHaveLength(30 + tail.length))
    expect(candle.data().slice(30).map((b) => b.close)).toEqual(tail.map((b) => b.close))
    expect(volume.data().slice(30).map((b) => b.value)).toEqual(tail.map((b) => b.volume))
  })

  // The library puts the times of hidden lines on the axis too: old ones squeezed the candles into half the chart.
  it('a line that was switched off keeps no bars of the previous timeframe (Q-252)', async () => {
    const all = flags({ ema9: true, vwap: true, bollingerBands: true })
    const { chart, candle, rerender } = await mountChart(all)
    const filled = () => chart.series.filter((s) => s.kind === 'line' && s.data().length > 0)
    expect(filled()).toHaveLength(6)
    const hourly = CANDLES.map((c, i) => ({ ...c, time: `2025-03-${String(i + 1).padStart(2, '0')}` }))
    rerender(<KLineChart {...props} indicators={flags({ volSma: false })} candles={CANDLES} />)
    rerender(<KLineChart {...props} indicators={flags({ volSma: false })} candles={hourly} />)
    await waitFor(() => expect(candle.data()[0].time).toBe('2025-03-01'))
    expect(filled()).toEqual([])
    expect(effectiveVisible(vwapSeries(chart))).toBe(false)
  })

  it('a button pressed while the chart library still loads counts (Q-252)', async () => {
    const { rerender } = render(<KLineChart {...props} candles={CANDLES} />)
    expect(lwc.charts).toHaveLength(0)
    rerender(<KLineChart {...props} indicators={flags({ vwap: true })} candles={CANDLES} />)
    await waitFor(() => expect(lwc.charts.length).toBeGreaterThan(0))
    const vwap = vwapSeries(lwc.charts[lwc.charts.length - 1])
    await waitFor(() => expect(vwap.data().length).toBeGreaterThan(0))
    expect(effectiveVisible(vwap)).toBe(true)
  })
})
