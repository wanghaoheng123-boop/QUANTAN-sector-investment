/**
 * Q-305 — an option row of Yahoo keeps the volume of the day it last traded, for weeks, and a quote keeps
 * standing after the close. The chain took the first for the latest session's volume and counted the time
 * left from our clock, so that every volatility rose all night and all weekend. Every price is invented.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { optionsMock } = vi.hoisted(() => ({ optionsMock: vi.fn() }))
vi.mock('yahoo-finance2', () => ({ default: class { options = optionsMock } }))

import { fetchOptionsChain } from '@/lib/options/chain'
import { computeGex } from '@/lib/options/gex'
import { unusualFlow } from '@/lib/options/flow'
import { putCallRatio } from '@/lib/options/sentiment'
import { getRiskFreeRateSync } from '@/lib/quant/riskFreeRate'

const MONDAY = '2027-01-04'
const day = (ymd: string) => new Date(`${ymd}T00:00:00Z`)
const contract = (strike: number, over: Record<string, unknown> = {}) => ({
  contractSymbol: `X${strike}`, strike, lastPrice: 2, bid: 1.9, ask: 2.1, openInterest: 10, volume: 700,
  expiration: day(MONDAY), lastTradeDate: new Date('2026-12-30T18:00:00Z'), ...over,
})

async function __SYNTHETIC__chainAt(now: string, calls: unknown[] = [contract(200)], puts: unknown[] = [contract(200)], expiry = MONDAY) {
  vi.setSystemTime(new Date(now))
  optionsMock.mockResolvedValue({
    quote: { regularMarketPrice: 200 }, expirationDates: [day(expiry)], options: [{ expirationDate: day(expiry), calls, puts }],
  })
  return fetchOptionsChain('X', day(expiry))
}

beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }) })
afterEach(() => { vi.useRealTimers() })

describe('the clock of an option is the time of its quotes', () => {
  // Thursday 31 December 2026 closes at 21:00 UTC; 1 January is a holiday; Monday opens at 14:30.
  it.each([
    ['in the session: 15 minutes ago', '2026-12-31T18:00:00Z', '2026-12-31T17:45:00Z'],
    ['ten minutes after the close', '2026-12-31T21:10:00Z', '2026-12-31T20:55:00Z'],
    ['in the evening: the close', '2027-01-01T02:00:00Z', '2026-12-31T21:00:00Z'],
    ['on the holiday', '2027-01-01T17:00:00Z', '2026-12-31T21:00:00Z'],
    ['on Sunday', '2027-01-03T20:00:00Z', '2026-12-31T21:00:00Z'],
    ['before the open on Monday', '2027-01-04T14:25:00Z', '2026-12-31T21:00:00Z'],
    ['while the first quotes of Monday are on their way', '2027-01-04T14:44:00Z', '2026-12-31T21:00:00Z'],
    ['from 15 minutes after the open', '2027-01-04T14:45:00Z', '2027-01-04T14:30:00Z'],
  ])('%s', async (_name, now, asOf) => {
    expect(new Date((await __SYNTHETIC__chainAt(now)).asOf).toISOString()).toBe(new Date(asOf).toISOString())
  })

  it('a volatility does not move while the quotes stand still', async () => {
    const seen = new Set<unknown>()
    for (const now of ['2026-12-31T21:15:00Z', '2027-01-01T17:00:00Z', '2027-01-03T20:00:00Z', '2027-01-04T14:25:00Z']) {
      const { calls } = await __SYNTHETIC__chainAt(now)
      seen.add(JSON.stringify([calls[0].impliedVolatility, calls[0].delta, calls[0].theta]))
      expect(calls[0].impliedVolatility).toBeGreaterThan(0)
    }
    expect(seen.size).toBe(1)
  })

  it('a newer trade shows that the quotes are newer, and a stamp from the future shows nothing', async () => {
    const at = async (trade: string) => new Date((await __SYNTHETIC__chainAt('2027-01-04T14:40:00Z', [contract(200), contract(210, { lastTradeDate: new Date(trade) })])).asOf).toISOString()
    expect(await at('2027-01-04T14:31:00Z')).toBe('2027-01-04T14:31:00.000Z')
    expect(await at('2027-01-05T14:31:00Z')).toBe('2026-12-31T21:00:00.000Z')
  })

  it('an expiry that is over has no time left, also in the 15 minutes after its close', async () => {
    const { calls } = await __SYNTHETIC__chainAt('2027-01-04T21:05:00Z')
    expect(calls[0]).toMatchObject({ gamma: 0, theta: 0, impliedVolatility: null })
  })

  it('the zero-gamma level uses the same clock', async () => {
    const chain = await __SYNTHETIC__chainAt('2027-01-03T20:00:00Z', [contract(200, { openInterest: 90 })])
    const pricing = { dividendYield: chain.dividendYield, riskFreeRate: getRiskFreeRateSync }
    const level = (asOfMs: number) => computeGex(chain.calls, chain.puts, chain.underlyingPrice, { ...pricing, asOfMs })
    expect(JSON.stringify(level(chain.asOf))).not.toContain('inputs_inconsistent')
    expect(JSON.stringify(level(Date.now()))).toContain('inputs_inconsistent')
    const { GET } = await import('@/app/api/options/[ticker]/route')
    const { gex } = await (await GET(new Request('http://localhost/api/options/X'), { params: Promise.resolve({ ticker: 'X' }) })).json()
    expect(gex).toMatchObject(JSON.parse(JSON.stringify(level(chain.asOf))))
  })
})

describe('the volume of a contract is that of the latest session', () => {
  const traded = (at: string | null | undefined, volume: number | undefined = 700) => contract(200, { lastTradeDate: at && new Date(at), volume })
  const volumeAt = async (now: string, at: string | null | undefined, volume?: number) => {
    const { calls: [c] } = await __SYNTHETIC__chainAt(now, [traded(at, volume)])
    return [c.volume, c.idle]
  }

  it.each([
    ['traded in it', '2027-01-03T20:00:00Z', '2026-12-31T15:00:00Z', 700, false],
    ['traded after its close', '2027-01-03T20:00:00Z', '2026-12-31T21:12:00Z', 700, false],
    ['traded the day before', '2027-01-03T20:00:00Z', '2026-12-30T20:59:00Z', 0, true],
    ['traded weeks before', '2027-01-03T20:00:00Z', '2026-12-02T20:59:00Z', 0, true],
    ['traded on Thursday, seen before Monday opens', '2027-01-04T14:25:00Z', '2026-12-31T15:00:00Z', 700, false],
    ['traded on Thursday, seen while the first quotes of Monday are on their way', '2027-01-04T14:40:00Z', '2026-12-31T15:00:00Z', 700, false],
    ['traded on Thursday, seen on Monday morning', '2027-01-04T16:00:00Z', '2026-12-31T15:00:00Z', 0, true],
    ['the day is not known', '2027-01-03T20:00:00Z', undefined, undefined, true],
    ['the day is null', '2027-01-03T20:00:00Z', null, undefined, true],
    ['the day is no date', '2027-01-03T20:00:00Z', 'yesterday', undefined, true],
  ])('%s', async (_name, now, at, volume, idle) => {
    expect(await volumeAt(now, at)).toEqual([volume, idle])
  })

  it('a contract of the session without a volume keeps none', async () => {
    const { calls: [c] } = await __SYNTHETIC__chainAt('2027-01-03T20:00:00Z', [contract(200, { lastTradeDate: new Date('2026-12-31T15:00:00Z'), volume: undefined })])
    expect(c).toMatchObject({ idle: false })
    expect(c.volume).toBeUndefined()
  })

  it('so the put/call ratio and the flow scanner leave older volume out', async () => {
    const thursday = new Date('2026-12-31T15:00:00Z')
    const { calls, puts } = await __SYNTHETIC__chainAt('2027-01-03T20:00:00Z',
      [contract(200, { volume: 5_000 }), contract(210, { volume: 800, lastTradeDate: thursday })],
      [contract(200, { volume: 600, lastTradeDate: thursday }), contract(190, { volume: 9_000 })])
    expect(putCallRatio(calls, puts).volumeRatio).toBe(0.75)
    expect(unusualFlow(calls, puts).map((i) => [i.side, i.strike, i.volume])).toEqual([['CALL', 210, 800], ['PUT', 200, 600]])
  })
})
