/**
 * Q-308 — RSI, ATR and the averages of one and the same day changed with the range button, because only the
 * bars of the range were loaded. The route now sends older bars along (`before`), for the lines alone.
 * The mock is a market with one series of prices for ever; every price is invented.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { emaFull, rsiArray } from '@/lib/quant/indicators'

const { chartMock } = vi.hoisted(() => ({ chartMock: vi.fn() }))
vi.mock('yahoo-finance2', () => ({ default: class { chart = chartMock } }))
vi.mock('@/lib/api/rateLimit', () => ({ applyRateLimit: vi.fn(async () => null) }))
import { GET } from '@/app/api/chart/[ticker]/route'

const HOUR = 3_600_000
const DAY = 24 * HOUR
const STEP: Record<string, number> = { '1m': 60_000, '5m': 300_000, '15m': 900_000, '1h': HOUR, '1d': DAY, '1wk': 7 * DAY }
const priceAt = (t: number) => 100 + 10 * Math.sin(t / DAY / 9) + 4 * Math.sin(t / HOUR / 7) + 3 * Math.sin(t / 60_000 / 11)

type Row = { date: Date; open: number; high: number; low: number; close: number; volume: number }
const row = (t: number, volume = 5): Row => { const close = priceAt(t); return { date: new Date(t), open: close - 0.5, high: close + 1, low: close - 1, close, volume } }
/** Answers like Yahoo: the bars since `period1`. Weeks begin on Mondays. */
const market = (type = 'CRYPTOCURRENCY') => chartMock.mockImplementation(async (_s: string, { period1, interval }: { period1: Date; interval: string }) => {
  const step = STEP[interval]
  const zero = interval === '1wk' ? Date.UTC(1970, 0, 5) : 0
  const quotes = []
  for (let t = zero + Math.ceil((period1.getTime() - zero) / step) * step; t <= Date.now(); t += step) quotes.push(row(t))
  return { quotes, meta: { currency: 'USD', instrumentType: type, exchangeTimezoneName: 'UTC' } }
})

let id = 0
type Bar = { time: string | number; open: number; high: number; low: number; close: number; volume: number | null }
async function load(range: string, ticker = `W${id++}-USD`) {
  const res = await GET(new NextRequest(`http://x/api/chart/${ticker}?range=${range}`), { params: Promise.resolve({ ticker }) })
  const { candles = [], before, missingDay } = await res.json() as { candles: Bar[]; before: Bar[]; missingDay: string | null }
  return { candles, before, missingDay, closes: [...(before ?? []), ...candles].map((c) => c.close) }
}
const at = (time: string | number) => new Date(typeof time === 'number' ? time * 1000 : `${time}T00:00Z`).toISOString().slice(0, 16)

beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-26T12:00Z') }); chartMock.mockReset(); market() })
afterEach(() => { vi.useRealTimers() })

describe('the lines of one day do not depend on the range', () => {
  // An average depends on the bar that it begins with: after 1000 bars by 18% for UVIX, which fell to a tiny part of its price.
  // So charts of one interval begin at one bar. The prices here fall as well.
  it.each([[['1D', '1W', '1M', '3M', '6M', '1Y']], [['2Y', '5Y']]])('%s', async (ranges) => {
    const bars = chartMock.getMockImplementation()!
    chartMock.mockImplementation(async (...args: unknown[]) => {
      const answer = await bars(...args) as { quotes: Row[] }
      const fall = (q: Row) => 1e6 * 0.5 ** ((q.date.getTime() - Date.UTC(2022, 0, 1)) / (150 * DAY))
      return { ...answer, quotes: answer.quotes.map((q) => ({ ...q, open: fall(q), high: fall(q), low: fall(q), close: fall(q) })) }
    })
    const lines = []
    for (const range of ranges) {
      const { closes } = await load(range)
      lines.push([rsiArray(closes, 14), ...[20, 50, 200, 250].map((n) => emaFull(closes, n))].map((line) => line.at(-1)!))
    }
    for (const line of lines) expect(line).toEqual(lines[0])
  })

  // 3m draws all that Yahoo gives.
  it.each(['1m', '5m', '15m', '1H', '4H', '1D', '1W', '1M', '3M', '6M', '1Y', '2Y', '5Y'])('%s: enough older bars, none of them twice', async (range) => {
    const { candles, before } = await load(range)
    // A year of a coin has 366 days, the most that a chart of days or weeks draws.
    expect(before).toHaveLength(/m$|H$/.test(range) ? 1000 : 1366 - candles.length)
    const times = [...before, ...candles].map((c) => at(c.time))
    expect(new Set(times).size).toBe(times.length)
    expect([...times].sort()).toEqual(times)
  })
})

it.each([['1D', '2026-12-12'], ['1W', '2026-11-26'], ['1M', '2026-11-26'], ['3M', '2026-09-26'], ['6M', '2026-06-26'], ['1Y', '2025-12-26'], ['2Y', '2024-12-23'], ['5Y', '2021-12-20']])(
  '%s draws from %s on, as before', async (range, first) => {
    expect((await load(range)).candles[0].time).toBe(first)
  })

it('enough older days also where weekends and holidays are closed', async () => {
  const quotes: Row[] = []
  // 242 days a year, as in Shanghai: weekdays without the first 19 of October.
  for (let t = Date.UTC(2019, 0, 1); t <= Date.now(); t += DAY) {
    const day = new Date(t)
    if (day.getUTCDay() % 6 !== 0 && !(day.getUTCMonth() === 9 && day.getUTCDate() <= 27)) quotes.push(row(t))
  }
  chartMock.mockImplementation(async (_s: string, { period1 }: { period1: Date }) => ({ quotes: quotes.filter((q) => q.date >= period1), meta: { currency: 'CNY', instrumentType: 'EQUITY', exchangeTimezoneName: 'UTC' } }))
  for (const range of ['1D', '1M', '1Y']) expect((await load(range, `CLOSED${range}.SS`)).closes).toHaveLength(1366)
})

describe('without a new bar there is none to draw, and older ones do not stand in for it', () => {
  const status = async (range: string, quotes: unknown[]) => {
    chartMock.mockResolvedValue({ quotes, meta: { currency: 'USD', instrumentType: 'EQUITY', exchangeTimezoneName: 'UTC' } })
    const ticker = `HALT${id++}`
    return (await GET(new NextRequest(`http://x/api/chart/${ticker}?range=${range}`), { params: Promise.resolve({ ticker }) })).status
  }
  // SBNY has no hours since November 2025, and Yahoo still sends the old ones (2027-01-02).
  it.each(['5m', '15m', '1H', '4H', '1D', '1W'])('%s', async (range) => {
    const last = (days: number) => [row(Date.now() - (days + 1) * DAY), row(Date.now() - days * DAY)]
    expect(await status(range, last(40))).toBe(404)
    // The exchange in Shanghai rests for up to eleven days.
    expect(await status(range, last(11))).toBe(200)
  })

  it.each(['1m', '4H', '1M', 'ALL'])('%s: nor rows without a price', async (range) => {
    expect(await status(range, [{ date: new Date(), open: null, high: null, low: null, close: null, volume: null }])).toBe(404)
  })
})

it('3m joins three minutes', async () => {
  const start = Date.UTC(2026, 11, 24, 15)
  const quotes = Array.from({ length: 5 }, (_, i) => row(start + i * 60_000, i < 3 ? 0 : i))
  chartMock.mockResolvedValue({ quotes, meta: { currency: 'USD', instrumentType: 'EQUITY', exchangeTimezoneName: 'UTC' } })
  const joined = (rows: Row[], volume: number | null) => ({
    time: rows[0].date.getTime() / 1000, open: rows[0].open, close: rows.at(-1)!.close, volume,
    high: Math.max(...rows.map((r) => r.high)), low: Math.min(...rows.map((r) => r.low)),
  })
  expect((await load('3m', 'THREE')).candles).toEqual([joined(quotes.slice(0, 3), null), joined(quotes.slice(3), 7)])
})

it('a stored copy is the whole answer, for half a minute', async () => {
  const ask = async () => (await GET(new NextRequest('http://x/api/chart/KEPT-USD?range=1M'), { params: Promise.resolve({ ticker: 'KEPT-USD' }) })).json()
  const { _cached: fresh, ...first } = await ask()
  vi.setSystemTime(Date.now() + 29_000)
  const { _cached: stored, ...second } = await ask()
  expect([fresh, stored]).toEqual([false, true])
  expect(second).toEqual(first)
  expect(chartMock).toHaveBeenCalledTimes(1)
  vi.setSystemTime(Date.now() + 2_000)
  expect((await ask())._cached).toBe(false)
  expect(chartMock).toHaveBeenCalledTimes(2)
})

// Yahoo takes the dividend off the close before, in 18 of 18 shares of 2026-12-31; its bars do not. So the page header said +0.5% and the chart -3.8%.
describe('the dividend that left the price with the newest bar (Q-311)', () => {
  const paid = async (range: string, ...days: [string, number][]) => {
    market('EQUITY')
    const bars = chartMock.getMockImplementation()!
    chartMock.mockImplementation(async (...args: unknown[]) => ({ ...await bars(...args), events: { dividends: days.map(([day, amount]) => ({ date: new Date(`${day}T00:00Z`), amount })) } }))
    const ticker = `PAID${id++}`
    const res = await GET(new NextRequest(`http://x/api/chart/${ticker}?range=${range}`), { params: Promise.resolve({ ticker }) })
    return (await res.json()).paidOut
  }
  // Now is Saturday, 26 December.
  it.each([
    ['a day', '1M', [['2026-12-25', 0.3], ['2026-12-26', 0.5]], 0.5],
    ['two on one day', '1D', [['2026-12-26', 0.5], ['2026-12-26', 0.25]], 0.75],
    ['a day without one', '1Y', [['2026-12-25', 0.3]], null],
    ['a week', '5Y', [['2026-12-18', 0.3], ['2026-12-22', 0.5]], 0.5],
    ['hours have no close of the day before', '1H', [['2026-12-26', 0.5]], null],
  ] as [string, string, [string, number][], number | null][])('%s', async (_name, range, days, sum) => {
    expect(await paid(range, ...days)).toBe(sum)
  })

  it('a month', async () => {
    const quotes = [10, 11].map((month) => row(Date.UTC(2026, month, 1)))
    const dividends = ['2026-11-30', '2026-12-01', '2026-12-15'].map((day, i) => ({ date: new Date(`${day}T00:00Z`), amount: 2 ** i }))
    chartMock.mockResolvedValue({ quotes, meta: { currency: 'USD', instrumentType: 'EQUITY', exchangeTimezoneName: 'UTC' }, events: { dividends } })
    const res = await GET(new NextRequest('http://x/api/chart/PAIDM?range=ALL'), { params: Promise.resolve({ ticker: 'PAIDM' }) })
    expect((await res.json()).paidOut).toBe(6)
  })
})

it.each([['CRYPTOCURRENCY', 'UNIT-USD', 'USD'], ['FUTURE', 'CL=F', 'contracts'], ['EQUITY', 'UNIT', 'shares'], ['INDEX', '^UNIT', null]])('the volume of a %s has its unit (Q-310)', async (type, ticker, unit) => {
  market(type)
  const res = await GET(new NextRequest(`http://x/api/chart/${ticker}?range=3M`), { params: Promise.resolve({ ticker }) })
  expect((await res.json()).volumeUnit).toBe(unit)
})

describe('the 4H button', () => {
  it('draws bars of four hours', async () => {
    const { candles } = await load('4H')
    expect(candles.slice(0, 3).map((c) => at(c.time))).toEqual(['2026-12-11T16:00', '2026-12-11T20:00', '2026-12-12T00:00'])
    const hours = [0, 1, 2, 3].map((h) => row(Date.UTC(2026, 11, 20, 8 + h)))
    expect(candles.find((c) => at(c.time) === '2026-12-20T08:00')).toEqual({
      time: Date.UTC(2026, 11, 20, 8) / 1000, open: hours[0].open, close: hours[3].close, volume: 20,
      high: Math.max(...hours.map((h) => h.high)), low: Math.min(...hours.map((h) => h.low)),
    })
  })

  // The hours are those of Yahoo's rows. New York: each part of the day begins its own, at 4:00, 9:30 and 16:00, and
  // the last hour of the evening is the next day in UTC. A future rests for an hour at 17:00 in New York.
  it.each([
    ['New York', 'America/New_York', ['09:00', '10:00', '11:00', '12:00', '13:00', '14:00', '14:30', '15:30', '16:30', '17:30', '18:30', '19:30', '20:30', '21:00', '22:00', '23:00', '24:00'], ['09:00', '13:00', '14:30', '18:30', '21:00']],
    ['Hong Kong', 'Asia/Hong_Kong', ['01:30', '02:30', '03:30', '04:30', '05:30', '06:30', '07:30'], ['01:30', '05:30']],
  ])('%s: a part of the day begins a new bar', async (_name, zone, hours, starts) => {
    const quotes = ['2026-12-21', '2026-12-22'].flatMap((day) => hours.map((h) => row(Date.parse(`${day}T00:00Z`) + Number(h.slice(0, 2)) * HOUR + Number(h.slice(3)) * 60_000)))
    chartMock.mockResolvedValue({ quotes, meta: { currency: 'USD', instrumentType: 'EQUITY', exchangeTimezoneName: zone } })
    expect((await load('4H', `PART${id++}`)).candles.map((c) => at(c.time))).toEqual(['2026-12-21', '2026-12-22'].flatMap((day) => starts.map((h) => `${day}T${h}`)))
  })

  it.each([
    ['winter', '2026-12-20', 23, ['20T23', '21T03', '21T07', '21T11', '21T15', '21T19', '21T23', '22T03', '22T07', '22T11', '22T15', '22T19']],
    ['summer', '2026-07-19', 22, ['19T22', '20T02', '20T06', '20T10', '20T14', '20T18', '20T22', '21T02', '21T06', '21T10', '21T14', '21T18']],
    ['winter, cotton, which Yahoo calls something else', '2026-12-20', 23, ['20T23', '21T03', '21T07', '21T11', '21T15', '21T19', '21T23', '22T03', '22T07', '22T11', '22T15', '22T19']],
  ])('a future in %s: a session begins after the hour of rest, on Sunday evening too', async (_name, sunday, opens, starts) => {
    vi.setSystemTime(new Date(Date.parse(`${sunday}T00:00Z`) + 2 * DAY + 21 * HOUR))
    const quotes = [0, 1].flatMap((day) => Array.from({ length: 23 }, (_, h) => row(Date.parse(`${sunday}T00:00Z`) + day * DAY + (opens + h) * HOUR)))
    const [ticker, instrumentType] = _name === 'winter' ? ['ES=F', 'FUTURE'] : _name === 'summer' ? ['GC=F', 'FUTURE'] : ['CT=F', 'ALTSYMBOL']
    chartMock.mockResolvedValue({ quotes, meta: { currency: 'USD', instrumentType, exchangeTimezoneName: 'America/New_York' } })
    const { candles } = await load('4H', ticker)
    expect(candles.map((c) => at(c.time).slice(8, 13))).toEqual(starts)
    expect(candles.map((c) => c.volume)).toEqual(starts.map((_, i) => (i % 6 === 5 ? 15 : 20)))
  })
})

it('4H: the day after a short session begins its own bars', async () => {
  // On 24 December the last part of the day begins at 13:00 in New York. Four hours counted from there do not meet 4:00.
  const hours = ['2026-12-24T18:00', '2026-12-24T19:00', '2026-12-28T09:00', '2026-12-28T10:00']
  chartMock.mockResolvedValue({ quotes: hours.map((h) => row(Date.parse(`${h}Z`))), meta: { currency: 'USD', instrumentType: 'EQUITY', exchangeTimezoneName: 'America/New_York' } })
  expect((await load('4H', 'SHORTDAY')).candles.map((c) => at(c.time))).toEqual(['2026-12-24T18:00', '2026-12-28T09:00'])
})

it('1H of a fund, which has one bar a day at the same time, draws five days', async () => {
  const quotes = Array.from({ length: 40 }, (_, i) => new Date(Date.parse('2026-12-24T14:30Z') - (39 - i) * DAY)).filter((d) => d.getUTCDay() % 6 !== 0).map((d) => row(d.getTime(), 0))
  chartMock.mockResolvedValue({ quotes, meta: { currency: 'USD', instrumentType: 'MUTUALFUND', exchangeTimezoneName: 'America/New_York' } })
  const { candles, before } = await load('1H', 'FUNDX')
  expect(candles.map((c) => at(c.time).slice(0, 10))).toEqual(['2026-12-18', '2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24'])
  expect(before).toHaveLength(quotes.length - 5)
})

describe('a volume that Yahoo does not give', () => {
  // ^VIX, a currency pair, a fund: 0 in every bar that Yahoo has (2027-01-02). Of 21 instruments no other.
  it.each(['1M', '5Y', 'ALL'])('%s: 0 in every bar is no volume', async (range) => {
    for (const volume of [0, 5]) {
      chartMock.mockResolvedValue({ quotes: Array.from({ length: 300 }, (_, i) => ({ ...row(Date.now() - (299 - i) * DAY), volume })), meta: { currency: 'USD', instrumentType: 'CURRENCY', exchangeTimezoneName: 'UTC' } })
      const { candles, before } = await load(range, `PAIR${volume}=X`)
      expect(candles.length).toBeGreaterThan(5)
      expect([...candles, ...before].every((c) => (volume ? c.volume! > 0 : c.volume === null))).toBe(true)
    }
  })

  // Measured 2027-01-01: every bar before and after the US session has the volume 0, though it has trades.
  it('is unknown, not 0, on a bar of minutes or hours', async () => {
    const quotes = Array.from({ length: 12 }, (_, i) => row(Date.parse('2026-12-24T12:00Z') + i * HOUR, i < 6 ? 0 : 7))
    chartMock.mockResolvedValue({ quotes, meta: { currency: 'USD', instrumentType: 'EQUITY', exchangeTimezoneName: 'America/New_York' } })
    expect((await load('1H')).candles.map((c) => c.volume)).toEqual([...Array(6).fill(null), ...Array(6).fill(7)])
    expect((await load('4H')).candles.map((c) => c.volume)).toEqual([null, 14, 28])
  })
  it('a day without a trade keeps its 0', async () => {
    chartMock.mockResolvedValue({ quotes: [row(Date.UTC(2026, 11, 23), 0), row(Date.UTC(2026, 11, 24), 3)], meta: { currency: 'USD', instrumentType: 'EQUITY', exchangeTimezoneName: 'UTC' } })
    expect((await load('1M')).candles.map((c) => c.volume)).toEqual([0, 3])
  })
})

it('the month of a coin ends with its last day', async () => {
  vi.setSystemTime(new Date('2027-01-01T18:00Z'))
  const { candles } = await load('ALL', 'MONTH-USD')
  expect(chartMock.mock.lastCall![1].interval).toBe('1d')
  const december = candles.find((c) => c.time === '2026-12-01')!
  expect(december.close).toBe(priceAt(Date.UTC(2026, 11, 31)))
  // 31 May 2026 was a Sunday. A future files it under Monday, and so under June. A coin trades on it.
  expect(candles.find((c) => c.time === '2026-05-01')!.close).toBe(priceAt(Date.UTC(2026, 4, 31)))
})

it('the month of a coin says so while it holds one day only', async () => {
  // As on 2 January 2027: Yahoo had no prices of New Year's Day yet.
  vi.setSystemTime(new Date('2027-01-02T03:28Z'))
  const empty = { ...row(Date.UTC(2027, 0, 1)), open: null, high: null, low: null, close: null, volume: null }
  const meta = { currency: 'USD', instrumentType: 'CRYPTOCURRENCY', exchangeTimezoneName: 'UTC', regularMarketTime: new Date() }
  const until = (...days: object[]) => chartMock.mockResolvedValue({ quotes: [row(Date.UTC(2026, 11, 30)), row(Date.UTC(2026, 11, 31)), ...days], meta })
  const marks = async (ticker: string) => (await load('ALL', ticker)).candles.map((c) => [c.time, (c as { day?: string }).day])
  until(empty, row(Date.UTC(2027, 0, 2)))
  expect(await marks('ONEDAY-USD')).toEqual([['2026-12-01', undefined], ['2027-01-01', '2027-01-02']])
  expect((await load('ALL', 'ONEDAY-USD')).missingDay).toBe('2027-01-01')
  until(row(Date.UTC(2027, 0, 1)), row(Date.UTC(2027, 0, 2)))
  expect(await marks('TWODAYS-USD')).toEqual([['2026-12-01', undefined], ['2027-01-01', undefined]])
})

it('a warrant or a preferred share is no coin: its months are those of Yahoo', async () => {
  chartMock.mockResolvedValue({ quotes: [row(Date.UTC(2026, 10, 1)), row(Date.UTC(2026, 11, 1))], meta: { currency: 'USD', instrumentType: 'EQUITY', exchangeTimezoneName: 'America/New_York' } })
  for (const ticker of ['ACHR-WT', 'BAC-PL', 'BRK-B']) {
    await load('ALL', ticker)
    expect([ticker, chartMock.mock.lastCall![1].interval]).toEqual([ticker, '1mo'])
  }
})
