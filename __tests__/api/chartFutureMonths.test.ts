/** Q-292 — Yahoo sends no monthly row of a future for a month that begins on a Sunday, so its months come from daily rows. Every price is invented. */
import { beforeEach, expect, it, vi } from 'vitest'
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

async function ask(ticker: string, range: string) {
  chartMock.mockImplementation(async (_ticker: string, { interval }: { interval: string }) => ({
    meta: { currency: 'USD', instrumentType: 'FUTURE', exchangeTimezoneName: 'America/New_York', dataGranularity: interval, regularMarketPrice: 110, regularMarketTime: __SYNTHETIC__days[4].date }, quotes: __SYNTHETIC__days,
  }))
  const { GET } = await import('@/app/api/chart/[ticker]/route')
  const res = await GET(new NextRequest(`http://localhost/api/chart/${encodeURIComponent(ticker)}?range=${range}`), { params: Promise.resolve({ ticker }) })
  expect(res.status).toBe(200)
  return { body: await res.json(), asked: chartMock.mock.calls.map(([, { interval }]) => interval) }
}

it('a future has a candle for every month, also for one that begins on a Sunday', async () => {
  const { body, asked } = await ask('GC=F', 'ALL')
  expect(asked).toEqual(['1d'])
  expect(body.interval).toBe('1mo')
  expect(body.candles).toEqual([
    // The 30th closes where the 29th did, inside its range and with less volume: its volume counts all the same.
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
