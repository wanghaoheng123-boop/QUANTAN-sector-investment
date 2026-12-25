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

const charts = vi.hoisted((): IChartApi[] => [])
const drawn = vi.hoisted((): { candles?: ISeriesApi<'Candlestick'> } => ({}))

vi.mock('lightweight-charts', async (original) => {
  const real = await original<typeof import('lightweight-charts')>()
  return {
    ...real,
    createChart: (...args: Parameters<typeof real.createChart>) => {
      const chart = real.createChart(...args)
      charts.push(chart)
      const addCandles = chart.addCandlestickSeries.bind(chart)
      chart.addCandlestickSeries = (options) => (drawn.candles = addCandles(options))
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
const chartOf = (candles: Bars, range = '1h', ticker = 'BTC', lines = {}) => (
  <KLineChart candles={candles} color="#fff" ticker={ticker} currency="USD" interval={null} missingDay={null} range={range} showRSI indicators={{ ...indicators, ...lines }} />
)

/** The first and last bar in view of a pane, as numbers of the endless series. */
const view = (pane = 0, step = HOUR) => {
  const range = charts[pane].timeScale().getVisibleRange()
  return range && [(Number(range.from) - START) / step, (Number(range.to) - START) / step]
}

/** The library moves the view at the next animation frame. */
const settled = () => act(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))))

async function mount(first: Bars) {
  const utils = render(chartOf(first))
  await waitFor(() => expect(charts).toHaveLength(4))
  await settled()
  /** As with the wheel or by dragging: the input on the pane, then the library's own range. */
  const zoom = async (from: number, to: number) => {
    fireEvent.wheel(utils.getByRole('img'))
    // The ATR has no value for its first 14 bars, so its pane starts at bar 14.
    charts.forEach((chart, i) => chart.timeScale().setVisibleLogicalRange(i === 3 ? { from: from - 14, to: to - 14 } : { from, to }))
    await settled()
  }
  const refresh = async (...next: Parameters<typeof chartOf>) => {
    utils.rerender(chartOf(...next))
    await settled()
  }
  return { zoom, refresh }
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
    expect(view()).toEqual([1, 500])
    await refresh(bars(1, 501))
    expect(view()).toEqual([1, 501])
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
