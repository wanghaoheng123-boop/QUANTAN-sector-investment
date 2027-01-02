/**
 * Q-258 — Yahoo can end a series of minute or hour bars with the last trade: a row without volume,
 * at one price, stamped inside the bar that runs. Every price is invented.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { BAR_NAME } from '@/components/KLineChart'
import { BAR_SIZE, STOCK_CHART_RANGES } from '@/lib/chartYahoo'

const { chartMock } = vi.hoisted(() => ({ chartMock: vi.fn() }))
vi.mock('yahoo-finance2', () => ({ default: class { chart = chartMock } }))
vi.mock('@/lib/api/rateLimit', () => ({ applyRateLimit: vi.fn(async () => null) }))

/** "21:00" of 23 December, or "22 21:00". */
const at = (time: string) => new Date(`2026-12-${time.includes(' ') ? time.replace(' ', 'T') : `23T${time}`}Z`)
const bar = (time: string) => ({ date: at(time), open: 500, high: 510, low: 490, close: 505, volume: 7 })
const trade = (time: string, price = 507) => ({ date: at(time), open: price, high: price, low: price, close: price, volume: 0 })
/** A US share: every part of the day is listed, as dates, and the coming day can be there already. */
const days = (from: string, to: string) => ['22', '23', '24'].map((day) => [{ start: at(`${day} ${from}`), end: at(`${day} ${to}`) }])
const US = { pre: days('09:00', '14:30'), regular: days('14:30', '21:00'), post: days('21:00', '23:59') }
/** Most others: regular hours only, in seconds. */
const REGULAR_ONLY = [[{ start: at('08:00').getTime() / 1000, end: at('16:30').getTime() / 1000 }]]

async function served(range: string, quotes: object[], tradingPeriods?: object) {
  chartMock.mockResolvedValue({ meta: { currency: 'USD', tradingPeriods }, quotes })
  vi.resetModules() // the route keeps answers for a while
  const { GET } = await import('@/app/api/chart/[ticker]/route')
  const res = await GET(new NextRequest(`http://localhost/api/chart/KO?range=${range}`), { params: Promise.resolve({ ticker: 'KO' }) })
  return res.json() as Promise<{ interval: string; candles: Array<Record<string, number>> }>
}
const times = async (...args: Parameters<typeof served>) =>
  (await served(...args)).candles.map((c) => new Date(c.time * 1000).toISOString().slice(11, 19))

beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => {}) })
afterEach(() => { vi.restoreAllMocks() })

describe('the last trade', () => {
  it.each([[507, 510, 490], [530, 530, 490], [480, 510, 480]])('at %s becomes the close of the bar it was made in', async (price, high, low) => {
    const { candles } = await served('1H', [bar('20:30'), bar('21:00'), trade('21:59:51', price)], US)
    expect(candles).toHaveLength(2)
    expect(candles[1]).toEqual({ time: at('21:00').getTime() / 1000, open: 500, high, low, close: price, volume: 7 })
  })

  it.each([['1m', '15:01'], ['5m', '15:05'], ['15m', '15:15'], ['1H', '16:00']])('%s: until the bar is over', async (range, end) => {
    const last = new Date(at(end).getTime() - 1000).toISOString().slice(11, 19)
    expect(await times(range, [bar('14:00'), bar('15:00'), trade(last)], US)).toEqual(['14:00:00', '15:00:00'])
    expect(await times(range, [bar('14:00'), bar('15:00'), trade(end)], US)).toEqual(['14:00:00', '15:00:00', `${end}:00`])
  })

  it('closes the bar of four hours that it was made in', async () => {
    const { candles } = await served('4H', [bar('15:30'), bar('16:30'), trade('16:59:51', 507)], US)
    expect(candles.map((c) => [c.time, c.close])).toEqual([[at('15:30').getTime() / 1000, 507]])
  })

  it.each([['09:00', '09:20'], ['14:30', '15:10'], ['21:00', '21:40']])('in every part of a US day: %s, %s', async (start, last) => {
    expect(await times('1H', [bar(start), trade(last)], US)).toEqual([`${start}:00`])
  })

  it('in a thin after-hours bar, which has no volume and one price itself, in a part that ends the next day', async () => {
    const thin = { ...trade('21:00'), close: 507 }
    const winter = { ...US, post: [[{ start: at('21:00'), end: at('24 01:00') }]] }
    for (const price of [507, 508]) {
      const { candles } = await served('1H', [bar('20:00'), thin, trade('21:59:51', price)], winter)
      expect(candles).toHaveLength(2)
      expect(candles[1].close).toBe(price)
    }
  })

  it('in a market with regular hours only, on every interval, and out of order', async () => {
    for (const range of ['1m', '5m', '15m', '1H']) {
      expect(await times(range, [trade('16:00:40'), bar('16:00'), bar('15:00')], REGULAR_ONLY)).toEqual(['15:00:00', '16:00:00'])
    }
  })

  it('at the close of an exchange outside the US belongs to the last hour', async () => {
    expect(await times('1H', [bar('15:00'), bar('16:00'), trade('16:30')], REGULAR_ONLY)).toEqual(['15:00:00', '16:00:00'])
  })
})

it('is folded when Yahoo leaves out a part of the day, and no other bar changes', async () => {
  const before = Array.from({ length: 150 }, (_, i) => ({ ...bar('22 16:00'), date: new Date(at('22 16:00').getTime() + i * 60_000), close: 500 + i / 100 }))
  const quotes = [...before, bar('15:00')]
  const { candles } = await served('1m', [...quotes, trade('15:00:40')], { regular: US.regular })
  expect(candles).toHaveLength(151)
  expect(candles.slice(0, -1)).toEqual((await served('1m', quotes, US)).candles.slice(0, -1))
})

describe('a bar stays a bar', () => {
  it.each([['14:00', '14:30'], ['14:00', '14:30:20'], ['20:30', '21:00'], ['20:30', '21:00:20'], ['22 14:00', '22 14:30']])(
    'when a part of the US day opens between it and the one before: %s, %s', async (before, first) => {
      expect(await times('1H', [bar(before), trade(first)], US)).toHaveLength(2)
    })

  it.each([
    ['it has volume', { ...trade('15:20'), volume: 3 }],
    ['it has more than one price', { ...trade('15:20'), high: 508 }],
  ])('when %s', async (_why, row) => {
    expect(await times('1H', [bar('15:00'), row], US)).toHaveLength(2)
  })

  it.each([['nothing', undefined], ['an empty list', []], ['no part of the day', {}], ['other days only', { regular: [US.regular[0]] }]])(
    'when Yahoo says %s about the hours of trading', async (_what, periods) => {
      expect(await times('1H', [bar('14:00'), trade('14:30:05')], periods)).toHaveLength(2)
    })

  it('when the bar before is of another day', async () => {
    expect(await times('1H', [bar('22 16:00'), trade('16:20')], REGULAR_ONLY)).toHaveLength(2)
  })

  it('when it is the only one', async () => {
    expect(await times('1H', [trade('15:20')], US)).toHaveLength(1)
  })
})

it.each(STOCK_CHART_RANGES)('the bars of %s have a size that the badge names as the button does', async (range) => {
  const { interval } = await served(range, [bar('15:00')], US)
  expect(BAR_NAME).toHaveProperty([interval])
  const size = { '1m': '1-MINUTE', '3m': '3-MINUTE', '5m': '5-MINUTE', '15m': '15-MINUTE', '1H': '1-HOUR', '4H': '4-HOUR', '2Y': 'WEEKLY', '5Y': 'WEEKLY', ALL: 'MONTHLY' } as Record<string, string>
  expect(BAR_SIZE[interval]).toBe(size[range] ?? 'DAILY')
})
