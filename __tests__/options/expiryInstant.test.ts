/**
 * Q-166, first slice — an option lives until the close of its expiry day in New York.
 * Yahoo stamps the expiry at 00:00 UTC of that day, and the chain took the stamp for the
 * moment itself: on an expiry day every delta was 0 or ±1 and every gamma 0, all session.
 * Yahoo's answer holds one expiry, and outside trading hours no bid and no ask.
 * Q-227 — the volatility comes from the bid and the ask. Every price here is invented.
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
  expiration: day(ymd), lastTradeDate: day('2026-12-01'), impliedVolatility: 0.3, ...over, // Yahoo's own figure, which nothing uses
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
    ['Thursday evening in winter', '2026-12-17T23:30:00Z', '2026-12-18', 21.5],
    ['just before midnight in UTC', '2026-12-17T23:45:00Z', '2026-12-18', 21.25],
    ['later that evening, when it is Friday in UTC', '2026-12-18T00:00:00Z', '2026-12-18', 21],
    ['a summer evening, when it is Friday in UTC', '2026-07-17T02:00:00Z', '2026-07-17', 18],
    ['Thursday evening in summer', '2026-07-16T23:30:00Z', '2026-07-17', 20.5],
    ['the morning of the expiry day', '2026-12-18T15:00:00Z', '2026-12-18', 6],
    ['the morning of a half day', '2026-12-24T15:00:00Z', '2026-12-24', 3],
    ['four weeks before', '2026-11-20T21:00:00Z', '2026-12-18', 672],
    ['over the change of the clocks', '2027-03-12T21:00:00Z', '2027-03-15', 71],
  ])('%s: the Greeks use the time left until the close, and the volatility that goes with it', async (_name, now, ymd, hours) => {
    vi.setSystemTime(new Date(now))
    __SYNTHETIC__yahoo([ymd, '2027-01-15'])
    const { calls, puts, currentExpiry } = await fetchOptionsChain('X')
    const years = hours / 24 / 365
    const { impliedVolatility } = calls[0]
    const rate = getRiskFreeRateSync(years * 365)
    // The call and the put cost the same, so the forward is the strike; 2 is the middle of 1.90 and 2.10.
    expect(blackScholesPrice(200 * Math.exp(-rate * years), 200, years, rate, impliedVolatility!, 'call')).toBeCloseTo(2, 9)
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

describe('the volatility of a strike comes from the quotes (Q-227)', () => {
  const NOW = new Date('2026-12-18T15:00:00Z')
  const TODAY = '2026-12-18'
  const smile = (strike: number) => 0.3 + (200 - strike) / 200
  /** Quotes made with a forward of 201 and a volatility that follows the smile. */
  const quote = (strike: number, side: 'call' | 'put', ymd = TODAY) => {
    const years = (Date.parse(`${ymd}T21:00:00Z`) - NOW.getTime()) / (365 * 86_400_000)
    const rate = getRiskFreeRateSync(years * 365)
    const price = blackScholesPrice(201 * Math.exp(-rate * years), strike, years, rate, smile(strike), side)
    return contract(ymd, { strike, bid: price - 0.0001, ask: price + 0.0001 })
  }
  const chainOf = (spot: number, calls: unknown[], puts: unknown[], ymd = TODAY) => {
    vi.setSystemTime(NOW)
    optionsMock.mockResolvedValue({ quote: { regularMarketPrice: spot }, expirationDates: [day(ymd)], options: [{ expirationDate: day(ymd), calls, puts }] })
    return fetchOptionsChain('X')
  }
  const both = (strikes: number[], ymd = TODAY) => [strikes.map((k) => quote(k, 'call', ymd)), strikes.map((k) => quote(k, 'put', ymd))] as const
  const near = (strike: number) => expect.closeTo(smile(strike), 4)
  const STRIKES = [196, 198, 200, 202, 204]

  it.each([198, 201, 204])('every strike gets the one that its quotes were made with, whatever the newer share price is: %s', async (spot) => {
    const { calls, puts } = await chainOf(spot, ...both(STRIKES))
    expect(calls.map((c) => c.impliedVolatility)).toEqual(STRIKES.map(near))
    expect(puts.map((p) => p.impliedVolatility)).toEqual(calls.map((c) => c.impliedVolatility))
    calls.forEach((c, i) => expect(puts[i].gamma).toBeCloseTo(c.gamma!, 12))
  })

  it('the same a year out, where interest counts, and when no strike is near the forward', async () => {
    const strikes = [160, 180, 215, 230] // at 250 the smile would leave a price of almost nothing
    const { calls } = await chainOf(190, ...both(strikes, '2027-12-17'), '2027-12-17')
    expect(calls.map((c) => c.impliedVolatility)).toEqual(strikes.map(near))
  })

  it('the contract out of the money decides; without its quote the strike has none', async () => {
    const [calls, puts] = both(STRIKES)
    calls[0] = { ...quote(196, 'call'), bid: 9, ask: 9.2 } // in the money, and far off
    puts[4] = { ...quote(204, 'put'), bid: 9, ask: 9.2 }
    puts[1] = { ...quote(198, 'put'), bid: 0 }
    const chain = await chainOf(201, [...calls], [...puts])
    expect(chain.calls.map((c) => c.impliedVolatility)).toEqual([near(196), null, near(200), near(202), near(204)])
    expect(chain.puts[1]).toMatchObject({ impliedVolatility: null, gamma: null })
  })

  it('an empty-looking strike, whose call and put cost the same by chance, does not set the forward', async () => {
    const [calls, puts] = both(STRIKES)
    const junk = contract('2026-12-18', { strike: 150, bid: 0.01, ask: 60 })
    const chain = await chainOf(201, [junk, ...calls], [junk, ...puts])
    expect(chain.calls.slice(1).map((c) => c.impliedVolatility)).toEqual(STRIKES.map(near))
  })

  it('the forward decides which contract is out of the money, not the newer share price', async () => {
    const strikes = [198, 200, 202, 204]
    const [calls, puts] = both(strikes)
    puts[2] = { ...quote(202, 'put'), bid: 30, ask: 30.2 } // below the share price, above the forward: in the money, and wrong
    expect((await chainOf(203, [...calls], [...puts])).calls.map((c) => c.impliedVolatility)).toEqual(strikes.map(near))
  })

  it.each([[0, 'first'], [5, 'last']])('a put deep in the money that costs its value on exercise does not set the forward, tight as it is (row %s, the %s)', async (at) => {
    const [calls, puts] = both(STRIKES)
    calls.splice(at, 0, contract(TODAY, { strike: 240, bid: 0.01, ask: 0.01 }))
    puts.splice(at, 0, contract(TODAY, { strike: 240, bid: 42, ask: 42 }))
    const chain = await chainOf(201, [...calls], [...puts])
    expect(chain.calls.filter((c) => c.strike !== 240).map((c) => c.impliedVolatility)).toEqual(STRIKES.map(near))
  })

  it('a second contract of the strike without a quote takes nothing away', async () => {
    const [calls, puts] = both(STRIKES)
    const chain = await chainOf(201, [...calls, { ...quote(204, 'call'), bid: 0 }], [...puts])
    expect(chain.calls.slice(-2).map((c) => c.impliedVolatility)).toEqual([near(204), near(204)])
  })

  describe('rough when the quotes also fit a volatility a tenth lower (Q-290)', () => {
    const IN_A_YEAR = '2027-12-17'
    /** A quote whose bid and ask are the prices at these shares of the volatility of its strike. */
    const wide = (strike: number, side: 'call' | 'put', low: number, high: number) => {
      const years = (Date.parse(`${IN_A_YEAR}T21:00:00Z`) - NOW.getTime()) / (365 * 86_400_000)
      const rate = getRiskFreeRateSync(years * 365)
      const at = (share: number) => blackScholesPrice(201 * Math.exp(-rate * years), strike, years, rate, smile(strike) * share, side)
      return contract(IN_A_YEAR, { strike, bid: at(low), ask: at(high) })
    }
    const tight = (strike: number, side: 'call' | 'put') => quote(strike, side, IN_A_YEAR)
    const roughOf = async (put196: unknown, call204: unknown) => {
      const { calls, puts } = await chainOf(201, [tight(196, 'call'), tight(200, 'call'), call204], [put196, tight(200, 'put'), tight(204, 'put')], IN_A_YEAR)
      expect(puts.map((p) => p.roughVolatility)).toEqual(calls.map((c) => c.roughVolatility)) // one for the call and the put of a strike
      return calls.map((c) => c.roughVolatility)
    }

    it.each([
      ['a bid and an ask 9.5% around it', 0.905, 1.095, false],
      ['10.5% around it', 0.895, 1.105, true],
      ['almost no bid', 0.3, 1, true],
    ])('%s', async (_name, low, high, rough) => {
      expect(await roughOf(wide(196, 'put', low, high), tight(204, 'call'))).toEqual([rough, false, false])
      expect(await roughOf(tight(196, 'put'), wide(204, 'call', low, high))).toEqual([false, false, rough])
    })

    it('a wide pair at the strike that sets the forward makes its neighbours rough, each in its own direction, and itself last', async () => {
      const [call, put] = [tight(200, 'call'), tight(200, 'put')]
      const around = (q: ReturnType<typeof contract>, by: number) => ({ ...q, bid: Number(q.bid) - by, ask: Number(q.ask) + by })
      // 196 and 204 lack the quotes of the other side. 100 has them, exact ones, but lies too far away to set the forward.
      const withPair = async (callBy: number, putBy = callBy) => {
        const { calls, puts } = await chainOf(201, [around(call, callBy), wide(204, 'call', 0.92, 1.08), tight(100, 'call')], [wide(196, 'put', 0.92, 1.08), around(put, putBy), tight(100, 'put')], IN_A_YEAR)
        return [puts[0], calls[0], calls[1]].map((c) => c.roughVolatility)
      }
      // The same quotes at 196 and 204 each time.
      expect(await withPair(0.4)).toEqual([false, false, false])
      // At 200 a call at its bid and a put at its bid belong together: no volatility a tenth lower fits both.
      expect(await withPair(1.5)).toEqual([true, false, true])
      expect(await withPair(3)).toEqual([true, true, true])
      // One of the two is enough.
      expect(await withPair(3, 0)).toEqual([true, false, true])
      expect(await withPair(0, 3)).toEqual([true, false, true])
      expect(await withPair(7, 0)).toEqual([true, true, true])
    })

    it('a strike without a volatility is not a rough one', async () => {
      const { calls } = await chainOf(201, [tight(200, 'call'), { ...tight(204, 'call'), bid: 0 }], [tight(200, 'put')], IN_A_YEAR)
      expect(calls[1]).toMatchObject({ impliedVolatility: null, roughVolatility: false })
    })
  })

  it('without a strike that has all four quotes there is no forward, and no volatility', async () => {
    const chain = await chainOf(201, [quote(202, 'call'), quote(204, 'call')], [quote(198, 'put'), quote(200, 'put')])
    expect([...chain.calls, ...chain.puts].map((c) => c.impliedVolatility)).toEqual([null, null, null, null])
  })
})

describe('a contract without a usable implied volatility', () => {
  const NONE = { impliedVolatility: null, delta: null, gamma: null, theta: null, vega: null, rho: null }
  it.each([
    ['no bid and no ask', { bid: 0, ask: 0 }],
    ['no quote at all', { bid: undefined, ask: undefined }],
    ['an ask and no bid', { bid: 0 }],
    ['a bid and no ask', { ask: 0 }],
    ['a bid above the ask', { bid: 2.2 }],
    ['a price that no volatility up to 500% gives', { bid: 180, ask: 190 }],
  ])('%s: no Greeks, instead of zeros', async (_name, over) => {
    vi.setSystemTime(new Date('2026-12-17T15:00:00Z'))
    __SYNTHETIC__yahoo(['2026-12-18'], over)
    const { calls, puts } = await fetchOptionsChain('X')
    expect(calls[0]).toMatchObject({ ...NONE, strike: 200, openInterest: 10 })
    expect(puts[0]).toMatchObject(NONE)
  })
  it.each([
    ['expiry', { expiration: undefined }, expect.closeTo(0.3, 0)],
    ['expiry (null)', { expiration: null }, expect.closeTo(0.3, 0)],
    ['strike', { strike: 0 }, null],
  ])('without an %s of its own it has no Greeks', async (_name, over, iv) => {
    vi.setSystemTime(new Date('2026-12-17T15:00:00Z'))
    __SYNTHETIC__yahoo(['2026-12-18'], over)
    expect((await fetchOptionsChain('X')).calls[0]).toMatchObject({ ...NONE, impliedVolatility: iv })
  })
})
