/**
 * Q-166, first slice — an option lives until the close of its expiry day in New York.
 * Yahoo stamps the expiry at 00:00 UTC of that day, and the chain took the stamp for the
 * moment itself: on an expiry day every delta was 0 or ±1 and every gamma 0, all session.
 * Yahoo's answer holds one expiry, and outside trading hours no bid, no ask and a
 * placeholder for the implied volatility. Every price here is invented.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { optionsMock } = vi.hoisted(() => ({ optionsMock: vi.fn() }))
vi.mock('yahoo-finance2', () => ({ default: class { options = optionsMock } }))

import { fetchOptionsChain } from '@/lib/options/chain'
import { blackScholesPrice, greeks } from '@/lib/options/greeks'
import { getRiskFreeRateSync } from '@/lib/quant/riskFreeRate'
import { sessionEndInstant } from '@/lib/api/marketHours'

const day = (ymd: string) => new Date(`${ymd}T00:00:00Z`)
const contract = (ymd: string, over: Record<string, unknown> = {}) => ({
  contractSymbol: `X${ymd}`, strike: 200, lastPrice: 2, change: 0, bid: 1.9, ask: 2.1, openInterest: 10,
  expiration: day(ymd), lastTradeDate: day('2026-12-01'), impliedVolatility: 0.3, ...over,
})
/** Like Yahoo: all the dates, and the contracts of the one asked for (the first if none was). */
function __SYNTHETIC__yahoo(dates: string[], over: Record<string, unknown> = {}) {
  optionsMock.mockImplementation(async (_symbol: string, { date }: { date?: Date } = {}) => {
    const ymd = date ? date.toISOString().slice(0, 10) : dates[0]
    return {
      underlyingSymbol: 'X', quote: { regularMarketPrice: 200 }, expirationDates: dates.map(day),
      options: [{ expirationDate: day(ymd), calls: [contract(ymd, over)], puts: [contract(ymd, over)] }],
    }
  })
}

beforeEach(() => { optionsMock.mockReset(); vi.useFakeTimers({ toFake: ['Date'] }) })
afterEach(() => { vi.useRealTimers() })

describe('sessionEndInstant', () => {
  it.each([
    ['winter', '2026-12-23', '2026-12-23T21:00:00.000Z'],
    ['summer', '2026-07-17', '2026-07-17T20:00:00.000Z'],
    ['a half day', '2026-12-24', '2026-12-24T18:00:00.000Z'],
    ['the Friday before the clocks change', '2027-03-12', '2027-03-12T21:00:00.000Z'],
    ['the Monday after', '2027-03-15', '2027-03-15T20:00:00.000Z'],
    ['a day without a session', '2026-12-25', '2026-12-25T21:00:00.000Z'],
  ])('%s', (_name, ymd, end) => {
    expect(sessionEndInstant(day(ymd)).toISOString()).toBe(end)
    expect(sessionEndInstant(new Date(end)).toISOString()).toBe(end)
  })

  it('leaves an unreadable date unreadable', () => {
    expect(sessionEndInstant(new Date(NaN)).getTime()).toBeNaN()
  })
})

describe('fetchOptionsChain on and around the expiry day', () => {
  it.each([
    ['Thursday evening in winter', '2026-12-17T23:30:00Z', '2026-12-18', 21.5, 2],
    ['later that evening, when it is Friday in UTC', '2026-12-18T02:00:00Z', '2026-12-18', 19, 2],
    ['Thursday evening in summer', '2026-07-16T23:30:00Z', '2026-07-17', 20.5, 2],
    ['the morning of the expiry day', '2026-12-18T15:00:00Z', '2026-12-18', 6, 1],
    ['the morning of a half day', '2026-12-24T15:00:00Z', '2026-12-24', 3, 1],
    ['four weeks before', '2026-11-20T21:00:00Z', '2026-12-18', 672, 29],
    ['over the change of the clocks', '2027-03-12T21:00:00Z', '2027-03-15', 71, 4],
  ])('%s: the Greeks use the time left until the close, and the volatility that goes with it', async (_name, now, ymd, hours, yahooDays) => {
    vi.setSystemTime(new Date(now))
    __SYNTHETIC__yahoo([ymd, '2027-01-15'])
    const { calls, puts, currentExpiry } = await fetchOptionsChain('X')
    const years = hours / 24 / 365
    const { impliedVolatility } = calls[0]
    // The price that Yahoo took its volatility from: 0.3 over whole days, today included.
    expect(blackScholesPrice(200, 200, years, 0, impliedVolatility!, 'call')).toBeCloseTo(blackScholesPrice(200, 200, yahooDays / 365, 0, 0.3, 'call'), 10)
    expect(puts[0].impliedVolatility).toBe(impliedVolatility)
    expect(currentExpiry).toEqual(day(ymd))
    expect(calls[0]).toMatchObject(greeks(200, 200, years, getRiskFreeRateSync(years * 365), impliedVolatility!, 'call', 0))
    expect(puts[0]).toMatchObject(greeks(200, 200, years, getRiskFreeRateSync(years * 365), impliedVolatility!, 'put', 0))
    expect(calls[0].gamma).toBeGreaterThan(0)
    expect(optionsMock).toHaveBeenCalledTimes(1)
  })

  it('after the close it asks for the next expiry, which Yahoo\'s first answer does not hold', async () => {
    vi.setSystemTime(new Date('2026-12-18T21:05:00Z'))
    __SYNTHETIC__yahoo(['2026-12-18', '2026-12-21', '2027-01-15'])
    const chain = await fetchOptionsChain('X')
    expect(chain.currentExpiry).toEqual(day('2026-12-21'))
    expect(chain.calls[0].contractSymbol).toBe('X2026-12-21')
    expect(chain.calls[0].gamma).toBeGreaterThan(0)
    expect(optionsMock.mock.calls.map(([, query]) => query)).toEqual([{}, { date: day('2026-12-21') }])
  })

  it.each([
    ['2026-12-18T19:59:59Z', '2026-12-18'],
    ['2026-12-18T20:00:00Z', '2026-12-21'],
  ])('an hour before the close it moves on: at %s it shows %s', async (now, ymd) => {
    vi.setSystemTime(new Date(now))
    __SYNTHETIC__yahoo(['2026-12-18', '2026-12-21'])
    expect((await fetchOptionsChain('X')).currentExpiry).toEqual(day(ymd))
  })

  it('a caller who names an expiry gets that one, also when it is over', async () => {
    vi.setSystemTime(new Date('2026-12-18T21:05:00Z'))
    __SYNTHETIC__yahoo(['2026-12-18', '2026-12-21'])
    expect((await fetchOptionsChain('X', day('2026-12-18'))).currentExpiry).toEqual(day('2026-12-18'))
    expect(optionsMock).toHaveBeenCalledTimes(1)
  })

  it('without a later expiry it shows the last one', async () => {
    vi.setSystemTime(new Date('2026-12-18T21:05:00Z'))
    __SYNTHETIC__yahoo(['2026-12-18'])
    const { calls } = await fetchOptionsChain('X')
    expect(calls[0]).toMatchObject({ contractSymbol: 'X2026-12-18', gamma: 0 })
    expect(optionsMock).toHaveBeenCalledTimes(1)
  })
})

describe('when the answer for the next expiry is of no use', () => {
  it.each([
    ['fails', () => Promise.reject(new Error('Too Many Requests'))],
    ['is empty', () => Promise.resolve({ options: [] })],
    ['holds no contracts', () => Promise.resolve({ options: [{ expirationDate: day('2026-12-21'), calls: [], puts: [] }] })],
    ['does not name its expiry', () => Promise.resolve({ options: [{ calls: [{ contractSymbol: 'Y', strike: 200 }], puts: [] }] })],
  ])('it %s: the first answer stays, under its own expiry', async (_name, second) => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.setSystemTime(new Date('2026-12-18T21:05:00Z'))
    __SYNTHETIC__yahoo(['2026-12-18', '2026-12-21'])
    const first: unknown = await optionsMock('X')
    optionsMock.mockImplementation((_symbol: string, { date }: { date?: Date } = {}) => date ? second() : Promise.resolve(first))
    const chain = await fetchOptionsChain('X')
    expect(chain).toMatchObject({ currentExpiry: day('2026-12-18'), underlyingPrice: 200 })
    expect(chain.calls.map((c) => c.contractSymbol)).toEqual(['X2026-12-18'])
  })

  it('it has contracts and no price: the price of the first answer is used', async () => {
    vi.setSystemTime(new Date('2026-12-18T21:05:00Z'))
    __SYNTHETIC__yahoo(['2026-12-18', '2026-12-21'])
    const yahoo = optionsMock.getMockImplementation()!
    optionsMock.mockImplementation(async (symbol: string, query: { date?: Date }) => ({ ...await yahoo(symbol, query) as object, ...(query.date && { quote: undefined }) }))
    const chain = await fetchOptionsChain('X')
    expect(chain).toMatchObject({ currentExpiry: day('2026-12-21'), underlyingPrice: 200 })
    expect(chain.calls[0].gamma).toBeGreaterThan(0)
  })
})

it('a call and a put of one strike share the volatility of the one that is out of the money', async () => {
  vi.setSystemTime(new Date('2026-12-18T15:00:00Z'))
  const rows = (...ivs: [strike: number, iv: number, bid?: number][]) => ivs.map(([strike, iv, bid = 1.9]) => contract('2026-12-18', { strike, bid, impliedVolatility: iv }))
  optionsMock.mockResolvedValue({
    quote: { regularMarketPrice: 200 }, expirationDates: [day('2026-12-18')],
    options: [{
      expirationDate: day('2026-12-18'),
      calls: rows([180, 0.9], [190, 0.9], [195, 0.9], [200, 0.1], [210, 0.2]),
      puts: rows([190, 0.3], [195, 0.4, 0], [200, 0.9], [210, 0.9], [220, 0.5]),
    }],
  })
  const { calls, puts } = await fetchOptionsChain('X')
  const twice = (iv: number) => expect.closeTo(iv * 2, 12) // a full day for Yahoo, six hours for us
  expect(calls.map((c) => c.impliedVolatility)).toEqual([twice(0.9), twice(0.3), null, twice(0.1), twice(0.2)])
  expect(puts.map((c) => c.impliedVolatility)).toEqual([twice(0.3), null, twice(0.1), twice(0.2), twice(0.5)])
  expect(calls[1].gamma).toBeCloseTo(puts[0].gamma!, 12)
  expect(calls[2].gamma).toBeNull()
})

describe('a contract without a usable implied volatility', () => {
  const NONE = { impliedVolatility: null, delta: null, gamma: null, theta: null, vega: null, rho: null }
  it.each([
    ['no bid and no ask, and Yahoo\'s placeholder', { bid: 0, ask: 0, impliedVolatility: 0.250007 }],
    ['no quote at all', { bid: undefined, ask: undefined }],
    ['an ask and no bid', { bid: 0 }],
    ['a bid and no ask', { ask: 0 }],
    ['no volatility', { impliedVolatility: undefined }],
    ['a volatility of zero', { impliedVolatility: 0 }],
    ['a volatility in percent', { impliedVolatility: 30 }],
    ['the lower end of Yahoo\'s search, although it has a bid and an ask', { impliedVolatility: 0.00001 }],
  ])('%s: no Greeks, instead of zeros', async (_name, over) => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.setSystemTime(new Date('2026-12-17T15:00:00Z'))
    __SYNTHETIC__yahoo(['2026-12-18'], over)
    const { calls, puts } = await fetchOptionsChain('X')
    expect(calls[0]).toMatchObject({ ...NONE, strike: 200, openInterest: 10 })
    expect(puts[0]).toMatchObject(NONE)
  })
  it.each([
    ['expiry', { expiration: undefined }],
    ['expiry (null)', { expiration: null }],
    ['strike', { strike: 0 }],
  ])('without an %s it has a volatility and no Greeks', async (_name, over) => {
    vi.setSystemTime(new Date('2026-12-17T15:00:00Z'))
    __SYNTHETIC__yahoo(['2026-12-18'], over)
    expect((await fetchOptionsChain('X')).calls[0]).toMatchObject({ ...NONE, impliedVolatility: expect.any(Number) })
  })
})
