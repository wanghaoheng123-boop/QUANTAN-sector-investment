/** Q-200 — /api/chart serves one bar per week or month, named by the exchange's calendar. Every price is invented. */
import { beforeEach, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const { chartMock } = vi.hoisted(() => ({ chartMock: vi.fn() }))
vi.mock('yahoo-finance2', () => ({ default: class { chart = chartMock; quote = vi.fn() } }))

const row = (date: string, open: number, high: number, low: number, close: number | null, volume: number | null) => ({ date: new Date(date), open, high, low, close, volume })
const TRADE = '2026-12-23T18:30Z'
/** Yahoo's shape: the row of the running period stops the day before, and the newest day is a row of its own. */
const __SYNTHETIC__rows = (before: string, current: string, trade = TRADE) => [
  row(before, 100, 110, 90, 105, 50),
  row(current, 105, 112, 101, 108, 20),
  row(trade, 108, 115, 99, 103, 7),
]

let ip = 0
async function get(range: string, zone: string | undefined, quotes: unknown[], instrumentType = 'EQUITY') {
  chartMock.mockResolvedValue({ meta: { currency: 'USD', instrumentType, exchangeTimezoneName: zone, regularMarketPrice: 103, regularMarketTime: new Date(TRADE) }, quotes })
  const { GET } = await import('@/app/api/chart/[ticker]/route')
  const res = await GET(new NextRequest(`http://localhost/api/chart/AAPL?range=${range}`, { headers: { 'x-real-ip': `10.9.8.${++ip}` } }), { params: Promise.resolve({ ticker: 'AAPL' }) })
  expect(res.status).toBe(200)
  return await res.json()
}
beforeEach(() => { vi.resetModules(); chartMock.mockReset() })

const NEWEST = { open: 105, high: 115, low: 99, close: 103, volume: 27 }

it.each([
  ['2Y', '1wk', '2026-12-14', '2026-12-21'],
  ['5Y', '1wk', '2026-12-14', '2026-12-21'],
  ['ALL', '1mo', '2026-11-01', '2026-12-01'],
])('%s: the newest day is part of its period, not a bar of its own', async (range, interval, before, current) => {
  for (const _cached of [false, true]) {
    const body = await get(range, 'America/New_York', __SYNTHETIC__rows(`${before}T05:00Z`, `${current}T05:00Z`))
    expect(body).toMatchObject({ interval, lastTradeDay: null, _cached })
    expect(body.candles).toEqual([
      { time: before, open: 100, high: 110, low: 90, close: 105, volume: 50 },
      { time: current, ...NEWEST },
    ])
  }
})

it.each([
  ['Sydney', '2Y', 'Australia/Sydney', '2026-12-13T13:00Z', '2026-12-20T13:00Z', ['2026-12-14', '2026-12-21']],
  ['Frankfurt', 'ALL', 'Europe/Berlin', '2026-10-31T23:00Z', '2026-11-30T23:00Z', ['2026-11-01', '2026-12-01']],
  ['an unknown zone keeps UTC', '2Y', undefined, '2026-12-14T00:00Z', '2026-12-21T00:00Z', ['2026-12-14', '2026-12-21']],
])('%s: local midnight is the first day of the period, not the day before', async (_name, range, zone, before, current, days) => {
  const { candles } = await get(range, zone, __SYNTHETIC__rows(before, current, '2026-12-22T01:00Z'))
  expect(candles.map((c: { time: string }) => c.time)).toEqual(days)
  expect(candles[1]).toMatchObject(NEWEST)
})

it.each([
  ['2Y', 'week', '2026-12-21T05:00Z', '2026-12-28T18:30Z', '2026-12-28'],
  ['2Y', 'week that starts with a holiday', '2026-01-12T05:00Z', '2026-01-20T18:30Z', '2026-01-19'],
  ['2Y', 'week, seen on a Sunday', '2026-12-14T00:00Z', '2026-12-27T12:00Z', '2026-12-21'],
  ['ALL', 'month', '2026-12-01T05:00Z', '2027-01-04T18:30Z', '2027-01-01'],
])('%s: the first trade of a new %s starts a new bar', async (range, _what, last, trade, time) => {
  const { candles } = await get(range, last.endsWith('00:00Z') ? 'UTC' : 'America/New_York', [row(last, 100, 110, 90, 105, 50), row(trade, 108, 115, 99, 103, 7)])
  expect(candles).toHaveLength(2)
  expect(candles[0]).toMatchObject({ high: 110, low: 90, close: 105, volume: 50 })
  expect(candles[1]).toEqual({ time, open: 108, high: 115, low: 99, close: 103, volume: 7 })
})

it('the high and the low of the period stay when the newest day is inside them', async () => {
  const { candles } = await get('2Y', 'America/New_York', [row('2026-12-21T05:00Z', 105, 120, 95, 108, 20), row(TRADE, 108, 115, 99, 103, 7)])
  expect(candles).toEqual([{ time: '2026-12-21', open: 105, high: 120, low: 95, close: 103, volume: 27 }])
})

it('a row without prices or without a date changes nothing', async () => {
  const { candles } = await get('2Y', 'America/New_York', [...__SYNTHETIC__rows('2026-12-14T05:00Z', '2026-12-21T05:00Z'), row(TRADE, 1, 999, 1, null, 9), row('not a date', 1, 999, 1, 1, 9)])
  expect(candles[1]).toEqual({ time: '2026-12-21', ...NEWEST })
})

it('intraday bars keep their own times', async () => {
  const { candles } = await get('5m', 'America/New_York', __SYNTHETIC__rows('2026-12-23T15:00Z', '2026-12-23T15:05Z'))
  expect(candles.map((c: { time: number }) => c.time)).toEqual(['2026-12-23T15:00Z', '2026-12-23T15:05Z', TRADE].map((t) => Date.parse(t) / 1000))
})
