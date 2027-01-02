/** Q-200 — /api/chart serves one bar per week or month, named by the exchange's calendar. Every price is invented. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const { chartMock } = vi.hoisted(() => ({ chartMock: vi.fn() }))
vi.mock('yahoo-finance2', () => ({ default: class { chart = chartMock; quote = vi.fn() } }))

type Price = number | null
const row = (date: string, open: Price, high: Price, low: Price, close: Price, volume: Price) => ({ date: new Date(date), open, high, low, close, volume })
const TRADE = '2026-12-23T18:30Z'
/** Yahoo's shape: the row of the running period stops the day before, and the newest day is a row of its own. */
const __SYNTHETIC__rows = (before: string, current: string, trade = TRADE) => [
  row(before, 100, 110, 90, 105, 50),
  row(current, 105, 112, 101, 108, 20),
  row(trade, 108, 115, 99, 103, 7),
]

let ip = 0
async function get(range: string, zone: string | undefined, quotes: unknown[], instrumentType = 'EQUITY', tradedAt = TRADE) {
  chartMock.mockResolvedValue({ meta: { currency: 'USD', instrumentType, exchangeTimezoneName: zone, regularMarketPrice: 103, regularMarketTime: new Date(tradedAt) }, quotes })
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
    expect(body).toMatchObject({ interval, missingDay: null, _cached })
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
  const { candles } = await get(range, last.endsWith('00:00Z') ? 'UTC' : 'America/New_York', [row(last, 100, 110, 90, 105, 50), row(trade, 108, 115, 99, 103, 7)], 'EQUITY', trade)
  expect(candles).toHaveLength(2)
  expect(candles[0]).toMatchObject({ high: 110, low: 90, close: 105, volume: 50 })
  expect(candles[1]).toEqual({ time, day: trade.slice(0, 10), open: 108, high: 115, low: 99, close: 103, volume: 7 })
})

it.each([
  ['FUTURE', 'America/New_York', '2Y', '2026-12-21T05:00Z', '2026-12-27T23:30Z', '2026-12-28', '2026-12-28'],
  ['FUTURE', 'America/New_York', 'ALL', '2027-01-01T05:00Z', '2027-01-31T23:30Z', '2027-02-01', '2027-02-01'],
  ['CURRENCY', 'Europe/London', '2Y', '2026-12-21T00:00Z', '2026-12-27T22:05Z', '2026-12-28', '2026-12-28'],
  ['CRYPTOCURRENCY', 'UTC', 'ALL', '2027-01-01T00:00Z', '2027-02-28T23:30Z', '2027-02-01', '2027-02-28'],
])('%s in %s, %s: a trade on Sunday evening', async (instrumentType, zone, range, before, trade, time, day) => {
  const { candles } = await get(range, zone, [row(before, 100, 110, 90, 105, 50), row(trade, 108, 115, 99, 103, 7)], instrumentType, trade)
  expect(candles).toHaveLength(2)
  expect(candles[1]).toMatchObject({ time, day })
})

it('a future\'s month that starts on a Sunday, and the Sunday evening after it, stay one month', async () => {
  const trade = '2026-11-08T23:30Z'
  const { candles } = await get('ALL', 'America/New_York', [row('2026-11-01T04:00Z', 105, 112, 101, 108, 20), row(trade, 108, 115, 99, 103, 7)], 'FUTURE', trade)
  expect(candles).toEqual([{ time: '2026-11-01', ...NEWEST }])
})

it('a last row that is not the last trade is its whole period: a mutual fund has no row of the newest day', async () => {
  const { candles } = await get('ALL', 'America/New_York', [row('2026-11-01T04:00Z', 100, 110, 90, 105, 0), row('2026-12-01T05:00Z', 105, 112, 101, 108, 0)], 'MUTUALFUND', '2026-12-23T23:01Z')
  expect(candles[1]).toEqual({ time: '2026-12-01', open: 105, high: 112, low: 101, close: 108, volume: null })
})

describe('Q-291: the month of a currency ends at the open of the next month', () => {
  const NOVEMBER = '2026-11-23T18:30Z'
  const months = (nextOpen: number) => [row('2026-10-01T00:00Z', 104, 108, 103, 105, 0), row('2026-11-01T00:00Z', nextOpen, 120, 95, 108, 0), row(NOVEMBER, 103, 103, 103, 103, 0)]

  it.each([
    ['inside the range of the month', 107, { high: 108, low: 103, close: 107 }],
    ['above it', 110, { high: 110, low: 103, close: 110 }],
    ['below it', 100, { high: 108, low: 100, close: 100 }],
    ['more than 5% above Yahoo\'s close: a fault, the close stays', 110.3, { high: 108, low: 103, close: 105 }],
    ['more than 5% below Yahoo\'s close: a fault, the close stays', 99.7, { high: 108, low: 103, close: 105 }],
  ])('%s', async (_name, nextOpen, month) => {
    const { candles } = await get('ALL', 'Europe/London', months(nextOpen), 'CURRENCY', NOVEMBER)
    expect(candles[0]).toEqual({ time: '2026-10-01', open: 104, volume: null, ...month })
    expect(candles[1]).toMatchObject({ time: '2026-11-01', open: nextOpen, close: 103 }) // the running month: the last trade
  })

  it('a finished month without a trade after it ends at the last price', async () => {
    const empty = row('2027-01-01T00:00Z', null, null, null, null, null)
    const { candles } = await get('ALL', 'Europe/London', [row('2026-12-01T00:00Z', 104, 108, 103.5, 105, 0), empty], 'CURRENCY', '2026-12-31T22:00Z')
    expect(candles).toEqual([{ time: '2026-12-01', open: 104, high: 108, low: 103, close: 103, volume: null }])
  })

  it.each([
    ['its first day', '2027-01-04', 107],
    ['a later day: the days before it are not in yet', '2027-01-05', 105],
  ])('the new month has an empty row, and the newest day is %s', async (_what, newest, close) => {
    const trade = `${newest}T09:00Z`
    const { candles } = await get('ALL', 'Europe/London', [row('2026-12-01T00:00Z', 104, 108, 103, 105, 0), row('2027-01-01T00:00Z', null, null, null, null, null), row(trade, 107, 108, 102, 103, 0)], 'CURRENCY', trade)
    expect(candles[0]).toMatchObject({ time: '2026-12-01', close })
  })

  it('January ends at the open of February, its shortest neighbour', async () => {
    const { candles } = await get('ALL', 'Europe/London', [row('2026-01-01T00:00Z', 104, 108, 103, 105, 0), row('2026-02-01T00:00Z', 107, 120, 95, 108, 0)], 'CURRENCY')
    expect(candles[0]).toMatchObject({ time: '2026-01-01', close: 107 })
  })

  it('the open of a later month than the next is not its close', async () => {
    const { candles } = await get('ALL', 'Europe/London', [row('2003-05-01T00:00Z', 104, 108, 103, 105, 0), row('2003-12-01T00:00Z', 107, 120, 95, 108, 0)], 'CURRENCY')
    expect(candles[0]).toMatchObject({ time: '2003-05-01', close: 105 })
  })

  it.each(['EQUITY', 'FUTURE', 'CRYPTOCURRENCY'])('not so for %s: there the row has the right close', async (type) => {
    const { candles } = await get('ALL', 'Europe/London', months(107), type, NOVEMBER)
    expect(candles[0]).toMatchObject({ open: 104, high: 108, low: 103, close: 105 })
  })

  it('nor for the week of a currency, also when the next one begins with a month', async () => {
    const { candles } = await get('2Y', 'Europe/London', [row('2026-05-25T00:00Z', 104, 108, 103, 105, 0), row('2026-06-01T00:00Z', 107, 120, 95, 108, 0)], 'CURRENCY', '2026-05-31T22:00Z')
    expect(candles[0]).toMatchObject({ time: '2026-05-25', high: 108, low: 103, close: 105 })
  })
})

describe('the newest row can carry a wrong open, high or low', () => {
  const period = row('2026-12-21T05:00Z', 105, 112, 101, 108, 20)

  it.each([
    ['closes above its own high, beyond the period', [108, 109, 107, 115], { high: 115, low: 101 }],
    ['closes above its own high, inside the period', [90, 95, 90, 110], { high: 112, low: 101 }],
    ['closes below its own low, beyond the period', [108, 109, 107, 95], { high: 112, low: 95 }],
    ['closes below its own low, inside the period', [300, 300, 200, 104], { high: 112, low: 101 }],
    ['has a low of zero', [108, 120, 0, 110], { high: 112, low: 101 }],
    ['has a negative low', [108, 120, -5, 110], { high: 112, low: 101 }],
    ['has an open of zero', [0, 120, 99, 110], { high: 112, low: 101 }],
    ['has no high', [108, null, 99, 110], { high: 112, low: 101 }],
    ['has only a close', [0, 0, 0, 110], { high: 112, low: 101 }],
  ] as const)('%s: only its close and its volume count', async (_name, [open, high, low, close], range) => {
    const { candles } = await get('2Y', 'America/New_York', [period, row(TRADE, open, high, low, close, 7)])
    expect(candles).toEqual([{ time: '2026-12-21', open: 105, ...range, close, volume: 27 }])
  })

  it.each([['high', 115, 115], ['low', 99, 99]])('a close at its own %s is inside', async (_name, close) => {
    const { candles } = await get('2Y', 'America/New_York', [period, row(TRADE, 108, 115, 99, close, 7)])
    expect(candles).toEqual([{ time: '2026-12-21', open: 105, high: 115, low: 99, close, volume: 27 }])
  })

  it.each([0, -1])('a close of %d is no price: the row changes nothing', async (close) => {
    const { candles } = await get('2Y', 'America/New_York', [period, row(TRADE, 108, 115, -1, close, 7)])
    expect(candles).toEqual([{ time: '2026-12-21', open: 105, high: 112, low: 101, close: 108, volume: 20 }])
  })

  it.each([
    ['its close alone', [108, 109, 107, 115], { open: 115, high: 115, low: 115 }],
    ['a range that holds its open, above', [116, 115, 99, 103], { open: 116, high: 116, low: 99 }],
    ['a range that holds its open, below', [98, 115, 99, 103], { open: 98, high: 115, low: 98 }],
  ] as const)('the first day of a week is a bar with %s', async (_name, [open, high, low, close], prices) => {
    const { candles } = await get('2Y', 'America/New_York', [row('2026-12-14T05:00Z', 100, 110, 90, 105, 50), row(TRADE, open, high, low, close, 7)])
    expect(candles[1]).toEqual({ time: '2026-12-21', day: '2026-12-23', ...prices, close, volume: 7 })
  })

  it('a finished period keeps the prices Yahoo gives it: crude oil traded below zero in April 2020', async () => {
    const { candles } = await get('ALL', 'America/New_York', [row('2020-04-01T04:00Z', 20, 29, -40, 18, 50), row('2026-12-01T05:00Z', 105, 112, 101, 108, 20), row(TRADE, 108, 115, 99, 103, 7)], 'FUTURE')
    expect(candles[0]).toEqual({ time: '2020-04-01', open: 20, high: 29, low: -40, close: 18, volume: 50 })
  })
})

it('the high and the low of the period stay when the newest day is inside them', async () => {
  const { candles } = await get('2Y', 'America/New_York', [row('2026-12-21T05:00Z', 105, 120, 95, 108, 20), row(TRADE, 108, 115, 99, 103, 7)])
  expect(candles).toEqual([{ time: '2026-12-21', open: 105, high: 120, low: 95, close: 103, volume: 27 }])
})

describe('a newest day that Yahoo has settled is in the row of its period too', () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-24T07:00Z') }) }) // 12.5 hours after the last trade
  afterEach(() => { vi.useRealTimers() })
  const newest = row(TRADE, 108, 115, 99, 103, 7)
  it.each([
    ['its volume counts once', row('2026-12-21T05:00Z', 105, 115, 99, 103, 27), 27],
    ['also when it is the first day of the period', row('2026-12-21T05:00Z', 108, 115, 99, 103, 7), 7],
    ['also when Yahoo has corrected its volume down a little', row('2026-12-21T05:00Z', 108, 115, 99, 103, 6.6), 6.6],
    ['another close: not in yet', row('2026-12-21T05:00Z', 105, 115, 99, 103.01, 20), 27],
    ['the same close by chance, its high not reached: not in yet', row('2026-12-21T05:00Z', 105, 114, 99, 103, 20), 27],
    ['nor its low', row('2026-12-21T05:00Z', 105, 115, 100, 103, 20), 27],
    ['nor its volume', row('2026-12-21T05:00Z', 105, 115, 99, 103, 5), 12],
  ])('%s', async (_name, period, volume) => {
    const { candles } = await get('2Y', 'America/New_York', [period, newest])
    expect(candles).toHaveLength(1)
    expect(candles[0]).toMatchObject({ high: 115, low: 99, close: 103, volume })
  })

  it('not within 12 hours: a share can stand where it closed the day before', async () => {
    vi.setSystemTime(new Date('2026-12-24T06:00Z'))
    const { candles } = await get('2Y', 'America/New_York', [row('2026-12-21T05:00Z', 105, 115, 99, 103, 20), newest])
    expect(candles[0]).toMatchObject({ close: 103, volume: 27 })
  })
})

it.each([
  ['no high and no low', [100, 0, 0, 105], [100, 105, 100, 105]],
  ['no open', [0, 110, 90, 105], [105, 110, 90, 105]],
  ['a close above its high', [100, 104, 90, 105], [100, 105, 90, 105]],
  ['an open below its low', [89, 110, 90, 105], [89, 110, 89, 105]],
])('a finished period with %s still holds its open and close', async (_name, [open, high, low, close], shown) => {
  const { candles } = await get('ALL', 'America/New_York', [row('2025-05-01T04:00Z', open, high, low, close, 50)], 'MUTUALFUND')
  expect([candles[0].open, candles[0].high, candles[0].low, candles[0].close]).toEqual(shown)
})

it('a finished period that closes at zero has no price', async () => {
  const { candles } = await get('ALL', 'America/New_York', [row('2025-05-01T04:00Z', 100, 110, 90, 0, 50), row('2025-06-01T04:00Z', 100, 110, 90, 105, 50)])
  expect(candles.map((c: { time: string }) => c.time)).toEqual(['2025-06-01'])
})

it.each([
  ['Saturday', '2026-12-21T12:00Z', '2000-10-16', '2024-12-16'],
  ['Sunday', '2026-12-22T12:00Z', '2000-10-16', '2024-12-16'],
  ['Monday', '2026-12-23T12:00Z', '2000-10-16', '2024-12-23'],
  ['Tuesday', '2026-12-24T12:00Z', '2000-10-16', '2024-12-23'],
])('two years ago was a %s: weekly bars start on its Monday, so that the first is a whole week', async (_name, now, asked, drawn) => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(now) })
  try {
    const { candles } = await get('2Y', 'America/New_York', __SYNTHETIC__rows('2024-12-09T05:00Z', '2024-12-16T05:00Z', '2024-12-23T05:00Z'))
    expect(candles[0].time).toBe(drawn)
  } finally { vi.useRealTimers() }
  // 1366 weeks before this one, for the lines of the chart (Q-308).
  expect(chartMock.mock.calls[0][1].period1.toISOString()).toBe(`${asked}T00:00:00.000Z`)
})

it('a row without prices or without a date changes nothing', async () => {
  const { candles } = await get('2Y', 'America/New_York', [...__SYNTHETIC__rows('2026-12-14T05:00Z', '2026-12-21T05:00Z'), row(TRADE, 1, 999, 1, null, 9), row('not a date', 1, 999, 1, 1, 9)])
  expect(candles[1]).toEqual({ time: '2026-12-21', ...NEWEST })
})

it('intraday bars keep their own times', async () => {
  const { candles } = await get('5m', 'America/New_York', __SYNTHETIC__rows('2026-12-23T15:00Z', '2026-12-23T15:05Z'))
  expect(candles.map((c: { time: number }) => c.time)).toEqual(['2026-12-23T15:00Z', '2026-12-23T15:05Z', TRADE].map((t) => Date.parse(t) / 1000))
})
