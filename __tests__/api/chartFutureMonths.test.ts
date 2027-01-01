/** Q-292 — Yahoo sends no monthly row of a future for a month that begins on a Sunday, so its months come from daily rows. Every price is invented. */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const { chartMock } = vi.hoisted(() => ({ chartMock: vi.fn() }))
vi.mock('yahoo-finance2', () => ({ default: class { chart = chartMock; quote = vi.fn() } }))
beforeEach(() => { vi.resetModules(); chartMock.mockReset() })

const row = (day: string, open: number, high: number, low: number, close: number, volume: number) => ({ date: new Date(`${day}T05:00Z`), open, high, low, close, volume })
/** February and March 2026 begin on a Sunday. */
const __SYNTHETIC__days = [
  row('2026-01-29', 100, 106, 99, 105, 10), row('2026-01-30', 105, 106, 104, 105, 3),
  row('2026-02-02', 106, 109, 101, 102, 20), row('2026-02-27', 102, 108, 98, 104, 30),
  row('2026-03-02', 103, 111, 102, 110, 40),
]

async function ask(ticker: string, range: string, quotes: unknown[] = __SYNTHETIC__days, tradedAt = __SYNTHETIC__days[4].date) {
  chartMock.mockImplementation(async (_ticker: string, { interval }: { interval: string }) => ({
    meta: { currency: 'USD', instrumentType: 'FUTURE', exchangeTimezoneName: 'America/New_York', dataGranularity: interval, regularMarketPrice: 110, regularMarketTime: tradedAt }, quotes,
  }))
  const { GET } = await import('@/app/api/chart/[ticker]/route')
  const res = await GET(new NextRequest(`http://localhost/api/chart/${encodeURIComponent(ticker)}?range=${range}`), { params: Promise.resolve({ ticker }) })
  expect(res.status).toBe(200)
  return { body: await res.json(), asked: chartMock.mock.calls.map(([, { interval }]) => interval) }
}

it.each(['GC=F', 'GCZ27.CMX'])('%s has a candle for every month, also for one that begins on a Sunday', async (ticker) => {
  const { body, asked } = await ask(ticker, 'ALL')
  expect(asked).toEqual(['1d'])
  expect(body.interval).toBe('1mo')
  expect(body.candles).toEqual([
    { time: '2026-01-01', open: 100, high: 106, low: 99, close: 105, volume: 13 },
    { time: '2026-02-01', open: 106, high: 109, low: 98, close: 104, volume: 50 },
    { time: '2026-03-01', day: '2026-03-02', open: 103, high: 111, low: 102, close: 110, volume: 40 },
  ])
})

it.each([['GC=F', '5Y', '1wk'], ['GC=F', '1Y', '1d'], ['AAPL', 'ALL', '1mo'], ['EURUSD=X', 'ALL', '1mo']])('%s, %s: Yahoo is asked for %s', async (ticker, range, interval) => {
  const { body, asked } = await ask(ticker, range)
  expect(asked).toEqual([interval])
  expect(body.interval).toBe(interval)
})

describe('the months of a future, from its days', () => {
  const january = (...rest: unknown[]) => ask('GC=F', 'ALL', [__SYNTHETIC__days[0], ...rest], new Date('2026-01-30T21:59Z')).then(({ body }) => body.candles)

  it('a close outside the range of its day does not stretch the month: Yahoo has such prices, one a tenth of the real one', async () => {
    expect(await january(row('2026-01-30', 105, 107, 104, 10.5, 3), row('2026-01-31', 105, 106, 104, 105, 4)))
      .toEqual([{ time: '2026-01-01', open: 100, high: 107, low: 99, close: 105, volume: 17 }])
  })

  it('but the month holds its own open and close', async () => {
    expect(await january(row('2026-01-30', 105, 107, 104, 98, 3))).toEqual([{ time: '2026-01-01', open: 100, high: 107, low: 98, close: 98, volume: 13 }])
    expect(await ask('SI=F', 'ALL', [row('2026-01-29', 108, 106, 99, 105, 10), __SYNTHETIC__days[1]]).then(({ body }) => body.candles[0])).toMatchObject({ open: 108, high: 108, low: 99 })
  })

  it('of a newest day whose range is wrong only the close counts', async () => {
    const newest = { ...row('2026-01-30', 300, 300, 200, 104, 3), date: new Date('2026-01-30T21:59Z') }
    expect(await january(newest)).toEqual([{ time: '2026-01-01', open: 100, high: 106, low: 99, close: 104, volume: 13 }])
  })

  it('a trade on Sunday evening belongs to Monday, and so to the new month', async () => {
    const sunday = { ...row('2026-05-31', 104, 105, 103, 104, 2), date: new Date('2026-05-31T22:30Z') }
    const { body } = await ask('GC=F', 'ALL', [row('2026-05-29', 100, 106, 99, 105, 10), sunday], sunday.date)
    expect(body.candles.map((c: { time: string; day?: string }) => [c.time, c.day])).toEqual([['2026-05-01', undefined], ['2026-06-01', '2026-06-01']])
  })

  it('a day without prices is no day, and oil really traded below zero', async () => {
    const empty = { ...row('2026-01-31', 0, 0, 0, 0, 0), close: null }
    expect(await january(row('2026-01-30', 105, 107, -40, 20, 3), empty)).toEqual([{ time: '2026-01-01', open: 100, high: 107, low: -40, close: 20, volume: 13 }])
  })
})
