// @vitest-environment jsdom
/**
 * Q-254: a refresh keeps the bars the reader zoomed to. This runs the real chart library, on a canvas
 * that draws nothing: which bars are in view is the library's own arithmetic.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import type { IChartApi, ISeriesApi } from 'lightweight-charts'
import KLineChart from '@/components/KLineChart'
import { allEmaOff } from '@/lib/chartEma'
import { atrArray, bollingerArray, emaFull, macdArray, rollingVwapArray, rsiArray, smaArray } from '@/lib/quant/indicators'

const charts = vi.hoisted((): IChartApi[] => [])
const drawn = vi.hoisted((): { candles?: ISeriesApi<'Candlestick'>; lines: ISeriesApi<'Line'>[][]; columns: ISeriesApi<'Histogram'>[][] } => ({ lines: [], columns: [] }))

vi.mock('lightweight-charts', async (original) => {
  const real = await original<typeof import('lightweight-charts')>()
  return {
    ...real,
    createChart: (...args: Parameters<typeof real.createChart>) => {
      const chart = real.createChart(...args)
      charts.push(chart)
      const addCandles = chart.addCandlestickSeries.bind(chart)
      chart.addCandlestickSeries = (options) => (drawn.candles = addCandles(options))
      const [addLine, addColumns] = [chart.addLineSeries.bind(chart), chart.addHistogramSeries.bind(chart)]
      const [lines, columns]: [ISeriesApi<'Line'>[], ISeriesApi<'Histogram'>[]] = [[], []]
      drawn.lines.push(lines)
      drawn.columns.push(columns)
      chart.addLineSeries = (options) => { const line = addLine(options); lines.push(line); return line }
      chart.addHistogramSeries = (options) => { const column = addColumns(options); columns.push(column); return column }
      return chart
    },
  }
})

const pen = new Proxy({}, {
  get: (_, name) => (name === 'measureText' ? () => ({ width: 10 }) : name === 'canvas' ? document.createElement('canvas') : () => undefined),
  set: () => true,
})

beforeEach(() => {
  charts.length = 0
  drawn.lines = []
  drawn.columns = []
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal('matchMedia', () => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} }))
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(pen as never)
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(800)
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const HOUR = 3600
const START = 1_700_000_400 - (1_700_000_400 % (24 * HOUR))
/** Bars number `from` to `to` of an endless series; `level` tells two securities apart. */
const bars = (from: number, to: number, step = HOUR, level = 100) => Array.from({ length: to - from + 1 }, (_, k) => {
  const i = from + k
  const close = level + 10 * Math.sin(i / 9)
  return { time: START + i * step, open: close - 1, high: close + 2, low: close - 2, close, volume: 1000 + i }
})

const indicators = { ...allEmaOff(), ema9: true, vwap: false, bollingerBands: false, fibonacci: false, volSma: true }
type Bars = React.ComponentProps<typeof KLineChart>['candles']
/** One object for every render: another one would make the chart draw again. */
const NO_MORE = {}
const chartOf = (candles: Bars, range = '1h', ticker = 'BTC', lines = NO_MORE, before?: Bars) => (
  <KLineChart candles={candles} before={before} color="#fff" ticker={ticker} currency="USD" interval={null} missingDay={null} range={range} showRSI indicators={lines === NO_MORE ? indicators : { ...indicators, ...lines }} />
)

/** The first and last bar in view of a pane, as numbers of the endless series. */
const view = (pane = 0, step = HOUR) => {
  const range = charts[pane].timeScale().getVisibleRange()
  return range && [(Number(range.from) - START) / step, (Number(range.to) - START) / step]
}

/** The library moves the view at the next animation frame. */
const settled = () => act(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))))

async function mount(first: Bars, before?: Bars, lines = NO_MORE) {
  const utils = render(chartOf(first, '1h', 'BTC', lines, before))
  await waitFor(() => expect(charts).toHaveLength(4))
  // The bars come one render after the charts: on a busy machine that is later than the two frames below.
  await waitFor(() => expect(drawn.candles?.data()).toHaveLength(first.length))
  await settled()
  /** As with the wheel or by dragging: the input on the pane, then the library's own range. */
  const zoom = async (from: number, to: number, input = () => fireEvent.wheel(utils.getByRole('figure'))) => {
    input()
    // The ATR has no value for its first 14 bars, so its pane starts at bar 14.
    charts.forEach((chart, i) => chart.timeScale().setVisibleLogicalRange(i === 3 ? { from: from - 14, to: to - 14 } : { from, to }))
    await settled()
  }
  const refresh = async (...next: Parameters<typeof chartOf>) => {
    utils.rerender(chartOf(...next))
    await settled()
  }
  return { ...utils, zoom, refresh }
}

describe('the bars in view (Q-254)', () => {
  it.each([
    ['drops the oldest bar and adds a new one', bars(1, 500)],
    ['brings two new bars', bars(0, 501)],
    ['brings one new bar', bars(0, 500)],
    ['changes the last bar only', bars(0, 499, HOUR, 101)],
    ['drops the bars the stream had added', bars(3, 498)],
  ])('a refresh that %s keeps the dates the reader looks at', async (_name, next) => {
    const { zoom, refresh } = await mount(bars(0, 499))
    expect(view()).toEqual([0, 499])
    await zoom(100, 160)
    for (const pane of [0, 1, 2, 3]) expect(view(pane)).toEqual([100, 160])
    await refresh(next)
    for (const pane of [0, 1, 2, 3]) expect(view(pane)).toEqual([100, 160])
    expect(drawn.candles?.data().map((b) => b.time)).toEqual(next.map((b) => b.time))
  })

  it('a reader who looks at the newest bar keeps the newest bar', async () => {
    const { zoom, refresh } = await mount(bars(0, 499))
    await zoom(440, 502)
    expect(view()).toEqual([440, 499])
    await refresh(bars(0, 500))
    expect(view()).toEqual([441, 500])
    await refresh(bars(5, 504))
    expect(view()).toEqual([445, 504])
    await refresh(bars(2000, 2499)) // the computer was asleep
    expect(view()).toEqual([2440, 2499])
  })

  it('the exact position is kept: half bars, and the space the reader left on the right', async () => {
    const { zoom, refresh } = await mount(bars(0, 499))
    for (const [from, to] of [[100.25, 160.75], [440.5, 530.25]]) {
      await zoom(from, to)
      await refresh(bars(0, 499, HOUR, 101))
      expect(charts[0].timeScale().getVisibleLogicalRange()).toEqual({ from, to })
    }
  })

  it('a reader close to the newest bar, but not at it, keeps the dates', async () => {
    const { zoom, refresh } = await mount(bars(0, 499))
    await zoom(430, 497)
    await refresh(bars(0, 500))
    expect(view()).toEqual([430, 497])
  })

  it.each([
    ['the last bar in view is gone: the one after it', bars(0, 499).filter((bar) => bar.time !== START + 160 * HOUR), [100, 161]],
    ['some of the bars in view are gone: the oldest that are left', bars(150, 499), [150, 210]],
    ['all of them are gone: all bars', bars(700, 1199), [700, 1199]],
    ['fewer bars than fit in the view: all bars', bars(470, 499), [470, 499]],
  ])('%s', async (_name, next, shown) => {
    const { zoom, refresh } = await mount(bars(0, 499))
    await zoom(100, 160)
    await refresh(next)
    for (const pane of [0, 1, 2]) expect(view(pane)).toEqual(shown)
    await refresh(next.map((bar) => ({ ...bar, volume: 1 })))
    for (const pane of [0, 1, 2]) expect(view(pane)).toEqual(shown)
  })

  it('a click without a zoom leaves no empty half when the next answer has fewer bars', async () => {
    const { refresh, getByRole } = await mount(bars(0, 779))
    fireEvent.mouseDown(getByRole('figure'))
    await refresh(bars(390, 779))
    for (const pane of [0, 1, 2]) expect(view(pane)).toEqual([390, 779])
    const { from, to } = charts[0].timeScale().getVisibleLogicalRange()!
    expect(from).toBeGreaterThan(-5)
    expect(to).toBeLessThan(400)
  })

  it.each([
    ['a finger', () => fireEvent.touchStart(document.querySelector('[role=figure]')!)],
    ['the wheel on a lower pane', () => fireEvent.wheel(charts[2].chartElement())],
  ])('%s counts as the reader', async (_name, input) => {
    const { zoom, refresh } = await mount(bars(0, 499))
    await zoom(100, 160, input)
    await refresh(bars(1, 500))
    expect(view()).toEqual([100, 160])
  })

  it.each([
    ['the mouse', (chart: HTMLElement) => fireEvent.mouseMove(chart, { buttons: 1 })],
    ['a finger', (chart: HTMLElement) => fireEvent.touchMove(chart)],
  ])('a drag with %s that began before the bars of a new timeframe came is kept', async (_name, move) => {
    const { zoom, refresh, getByRole } = await mount(bars(0, 499))
    fireEvent.mouseDown(getByRole('figure'))
    await refresh(bars(0, 499, 4 * HOUR), '4h')
    await zoom(100, 160, () => move(getByRole('figure')))
    await refresh(bars(0, 500, 4 * HOUR), '4h')
    expect(view(0, 4 * HOUR)).toEqual([100, 160])
  })

  it('a line that is switched on moves nothing, on daily bars too', async () => {
    const day = (i: number) => new Date((START + i * 24 * HOUR) * 1000).toISOString().slice(0, 10)
    const daily = bars(0, 499).map((bar, i) => ({ ...bar, time: day(i) }))
    const { zoom, refresh } = await mount(daily)
    const inView = () => charts.map((chart) => chart.timeScale().getVisibleRange())
    for (const [from, to] of [[100, 160], [440, 499]]) {
      await zoom(from, to)
      for (const lines of [{ vwap: true, ema200: true }, {}]) {
        await refresh(daily, '1h', 'BTC', lines)
        for (const range of inView()) expect(range).toEqual({ from: day(from), to: day(to) })
      }
    }
  })

  it('all bars stay in view as long as the reader has not zoomed', async () => {
    const { refresh } = await mount(bars(0, 499))
    await refresh(bars(1, 500))
    for (const pane of [0, 1, 2]) expect(view(pane)).toEqual([1, 500])
    await refresh(bars(1, 501))
    for (const pane of [0, 1, 2]) expect(view(pane)).toEqual([1, 501])
    fireEvent.mouseMove(document.querySelector('[role=figure]')!) // no button held: only the crosshair
    await refresh(bars(1, 520))
    expect(view()).toEqual([1, 520])
  })

  it('another timeframe shows all of its bars, whatever the reader does until they arrive', async () => {
    const hourly = bars(0, 499)
    const { zoom, refresh } = await mount(hourly)
    await zoom(100, 160)
    await refresh(hourly, '4h')
    expect(view()).toEqual([100, 160])
    await zoom(200, 220)
    await refresh(bars(-10, 489, 4 * HOUR), '4h')
    expect(view(0, 4 * HOUR)).toEqual([-10, 489])
    await refresh(bars(-9, 491, 4 * HOUR), '4h')
    expect(view(0, 4 * HOUR)).toEqual([-9, 491])
  })

  it('another security with the same dates shows its own bars, all of them', async () => {
    const { zoom, refresh } = await mount(bars(0, 499))
    await zoom(100, 160)
    const other = bars(0, 499, HOUR, 900)
    await refresh(other, '1h', 'ETH')
    expect(view()).toEqual([0, 499])
    expect(drawn.candles?.data()[0]).toMatchObject({ close: other[0].close })
  })
})

describe('older bars for the lines (Q-308)', () => {
  const ON = { vwap: true, bollingerBands: true, ema200: true }
  /** The value at the last bar of each line of a pane. */
  const ends = (pane: number) => drawn.lines[pane].flatMap((line) => line.data().slice(-1)).map((d) => (d as { value: number }).value)
  const all = bars(0, 299)
  const closes = all.map((b) => b.close)
  const of = (pick: 'high' | 'low' | 'volume') => all.map((b) => b[pick] as number)

  it('count for every line and for the figures beside them, and are not drawn', async () => {
    const { container } = await mount(all.slice(260), all.slice(0, 260), ON)
    const { mid, upper, lower } = bollingerArray(closes, 20, 2)
    const { line, signal, histogram } = macdArray(closes, 12, 26, 9)
    const expected = [
      [emaFull(closes, 9), emaFull(closes, 200), mid, upper, lower, rollingVwapArray(of('high'), of('low'), closes, of('volume'), 20), smaArray(of('volume'), 20)],
      [rsiArray(closes, 14)],
      [line, signal],
      [atrArray(all.map(({ open, high, low, close }) => ({ open, high, low, close })), 14)],
    ]
    expected.forEach((lines, pane) => {
      const shown = ends(pane)
      for (const values of lines) expect(shown.some((end) => Math.abs(end - values.at(-1)!) < 1e-9)).toBe(true)
    })
    expect(container.textContent).toContain(`RSI(14) ${rsiArray(closes, 14).at(-1)!.toFixed(1)}`)
    expect(container.textContent).toContain(`ATR(14) $${expected[3][0].at(-1)!.toFixed(2)}`)
    expect((drawn.columns[2][0].data().at(-1) as { value: number }).value).toBeCloseTo(histogram.at(-1)!, 9)
    const times = all.slice(260).map((b) => b.time)
    expect(drawn.candles?.data().map((b) => b.time)).toEqual(times)
    for (const series of [...drawn.lines.flat(), ...drawn.columns.flat()]) {
      if (series.data().length) expect(series.data().map((d) => d.time)).toEqual(times)
    }
    for (const pane of [0, 1, 2, 3]) expect(view(pane)).toEqual([260, 299])
  })

  it('the legend does not ask for more bars than there are with them', async () => {
    const short = await mount(all.slice(260), undefined, ON)
    expect(short.container.textContent).toContain('needs more than 200 bars')
    cleanup()
    const long = await mount(all.slice(260), all.slice(0, 260), ON)
    expect(long.container.textContent).not.toContain('needs more than')
  })

  it('come anew with every refresh', async () => {
    const shown = all.slice(260)
    const { refresh } = await mount(shown, all.slice(0, 260))
    const first = ends(1)[0]
    await refresh(shown, '1h', 'BTC', undefined, all.slice(200, 260))
    expect(ends(1)[0]).not.toBe(first)
    expect(ends(1)[0]).toBeCloseTo(rsiArray(closes.slice(200), 14).at(-1)!, 9)
  })
})

describe('a bar without a volume (Q-308)', () => {
  /** Each third bar has no volume, as the hours before and after a US session. */
  const gaps = bars(0, 99).map((b, i) => ({ ...b, volume: i % 3 === 0 ? null : b.volume }))

  it('has no column and does not lower the average', async () => {
    await mount(gaps)
    const known = gaps.filter((b) => b.volume !== null)
    const [columns] = drawn.columns[0]
    expect(columns.data().map((d) => d.time)).toEqual(known.map((b) => b.time))
    const average = smaArray(known.map((b) => b.volume as number), 20)
    const line = drawn.lines[0].find((l) => Math.abs((l.data().at(-1) as { value: number })?.value - average.at(-1)!) < 1e-9)!
    expect(line.data().map((d) => d.time)).toEqual(known.slice(19).map((b) => b.time))
  })

  it('the legend speaks of the bars that have a volume', async () => {
    const some = (known: number) => bars(0, 59).map((b, i) => ({ ...b, volume: i < known ? 5 : null }))
    for (const [known, says] of [[30, /Vol SMA\(20\)$/], [10, /Vol SMA\(20\): needs more than 20 bars with a volume$/], [0, /Vol SMA\(20\): no volume$/]] as const) {
      const { getByTestId } = await mount(some(known))
      expect(getByTestId('kline-legend').textContent).toMatch(says)
      cleanup()
      charts.length = 0
    }
  })

  it('stands out against the bars before it, drawn or not', async () => {
    // The older bars trade a tenth of the volume, so at first every drawn one has more than twice the average.
    const older = bars(0, 99).map((b) => ({ ...b, volume: 100 }))
    await mount(bars(100, 139).map((b) => ({ ...b, volume: 1000 })), older)
    const bright = drawn.columns[0][0].data().map((d) => (d as { color: string }).color.endsWith('dd'))
    // n of the 20 bars trade 1000: the average is 100 + 45 n, and 1000 is more than twice that for n < 9.
    expect(bright).toEqual(Array.from({ length: 40 }, (_, i) => i < 8))
  })

  it('stands out only against bars with a volume', async () => {
    // 20 quiet hours without a volume, then the session: no bar of it has more than twice the average of the others.
    await mount([...bars(0, 39), ...bars(40, 59).map((b) => ({ ...b, volume: null })), ...bars(60, 64)])
    const colours = drawn.columns[0][0].data().map((d) => (d as { color: string }).color)
    expect(colours.filter((c) => c.endsWith('dd'))).toEqual([])
  })
})
