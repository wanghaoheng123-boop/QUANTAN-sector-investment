/**
 * Q-257 — the charts of minutes and hours were empty when the exchange had been closed for
 * longer than they reach back, and had one bar at the first trade after that: SAP on the
 * Saturday after Christmas, US shares before and at the opening on a Monday.
 * The mock answers with the bars since `period1`, and a last row without prices, as Yahoo
 * sends for some exchanges. Every price is invented.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const { chartMock } = vi.hoisted(() => ({ chartMock: vi.fn() }))
vi.mock('yahoo-finance2', () => ({ default: class { chart = chartMock } }))
vi.mock('@/lib/api/rateLimit', () => ({ applyRateLimit: vi.fn(async () => null) }))
import { GET } from '@/app/api/chart/[ticker]/route'

const DAY = 86_400_000
const MINUTES: Record<string, number> = { '1m': 1, '5m': 5, '1h': 60, '15m': 15 }

/** Sessions of eight hours from 08:00 UTC, or trading around the clock. */
const yahoo = (open: (day: Date) => boolean, aroundTheClock = false) =>
  chartMock.mockImplementation(async (_symbol: string, { period1, interval }: { period1: Date; interval: string }) => {
    const step = MINUTES[interval] * 60_000
    const quotes = []
    for (let t = Math.ceil(period1.getTime() / step) * step; t <= Date.now(); t += step) {
      const at = new Date(t)
      const hour = at.getUTCHours()
      if (open(at) && (aroundTheClock || (hour >= 8 && hour < 16))) quotes.push({ date: at, open: 10, high: 11, low: 9, close: 10, volume: 1 })
    }
    if (quotes.length) quotes.push({ date: new Date(), open: null, high: null, low: null, close: null, volume: null })
    return { quotes, meta: { currency: 'EUR', instrumentType: 'EQUITY' } }
  })
const days = (...open: string[]) => (day: Date) => open.includes(day.toISOString().slice(0, 10))

let id = 0
/** Another symbol every time: the route keeps its answers. */
const times = async (range: string, ticker = `T${id++}`) => {
  const res = await GET(new NextRequest(`http://x/api/chart/${ticker}?range=${range}`), { params: Promise.resolve({ ticker }) })
  const body = await res.json()
  return { status: res.status, times: ((body.candles ?? []) as { time: number }[]).map((c) => new Date(c.time * 1000).toISOString().slice(0, 16)) }
}

beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }) })
afterEach(() => { vi.useRealTimers() })

it.each([
  // The exchange is closed from Thursday to Monday; the time is Saturday night and Tuesday before the opening.
  ['1m', '2026-12-26T22:00Z', '2026-12-22T08:00', '2026-12-23T15:59'],
  ['5m', '2026-12-26T22:00Z', '2026-12-22T08:00', '2026-12-23T15:55'],
  ['15m', '2026-12-29T06:00Z', '2026-12-21T08:00', '2026-12-23T15:45'],
  ['1H', '2026-12-29T06:00Z', '2026-12-17T08:00', '2026-12-23T15:00'],
])('%s after days without trading (%s) shows the last sessions', async (range, now, first, last) => {
  vi.setSystemTime(new Date(now))
  yahoo(days('2026-12-16', '2026-12-17', '2026-12-18', '2026-12-21', '2026-12-22', '2026-12-23'))
  const got = await times(range, `CLOSED${range}`)
  expect(got.status).toBe(200)
  expect([got.times[0], got.times.at(-1)]).toEqual([first, last])
  expect(await times(range, `CLOSED${range}`)).toEqual(got) // the stored copy
})

it.each([
  // The first bar after the closed days, and the days before them: the closed days themselves do not count.
  ['1m', '2026-12-22T08:01'],
  ['5m', '2026-12-22T08:05'],
  ['15m', '2026-12-21T08:15'],
  ['1H', '2026-12-17T09:00'],
])('%s at the first trade after days without trading keeps the sessions before', async (range, first) => {
  vi.setSystemTime(new Date('2026-12-28T08:00Z'))
  yahoo(days('2026-12-16', '2026-12-17', '2026-12-18', '2026-12-21', '2026-12-22', '2026-12-23', '2026-12-28'))
  const got = await times(range)
  expect([got.times[0], got.times.at(-1)]).toEqual([first, '2026-12-28T08:00'])
})

it.each([['1m', 7], ['5m', 14], ['15m', 14], ['1H', 14], ['4H', 15]])('%s asks Yahoo for %d days', async (range, back) => {
  vi.setSystemTime(new Date('2026-12-26T12:00Z'))
  yahoo(() => true, true)
  await times(range)
  expect((Date.now() - chartMock.mock.lastCall![1].period1.getTime()) / DAY).toBe(back)
})

it('4H shows everything it asks for', async () => {
  vi.setSystemTime(new Date('2026-12-26T12:00Z'))
  yahoo(() => true, true)
  expect((await times('4H')).times[0]).toBe('2026-12-11T12:00')
})

it.each([['1m', 2], ['5m', 2], ['15m', 3], ['1H', 5]])('%s of a market that never closes reaches %d days back, as before', async (range, back) => {
  vi.setSystemTime(new Date('2026-12-26T12:00Z'))
  yahoo(() => true, true)
  const got = await times(range)
  expect(got.times.at(-1)).toBe('2026-12-26T12:00')
  // The bar that is exactly so old is left out: for a share it would be the last minute of one more session.
  const reach = Date.now() - Date.parse(`${got.times[0]}Z`)
  expect(reach).toBeLessThan(back * DAY)
  expect(reach).toBe(back * DAY - MINUTES[range === '1H' ? '1h' : range] * 60_000)
})

it('a symbol without any bars is still said to have none', async () => {
  vi.setSystemTime(new Date('2026-12-26T12:00Z'))
  yahoo(() => false)
  expect((await times('5m')).status).toBe(404)
})
