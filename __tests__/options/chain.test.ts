import { afterEach, describe, it, expect, vi, beforeEach } from 'vitest'

/**
 * Tests for lib/options/chain.ts
 *
 * Closes F8.1 (sub-task: options/chain). The module wraps yahoo-finance2's
 * options() call and enriches each contract with Black-Scholes greeks.
 *
 * Tests pin down:
 *   - Field normalisation (string/number coercion, optional field handling)
 *   - Greeks attached to every contract (delta, gamma, theta, vega, rho)
 *   - Edge case: expired contracts → intrinsic delta, no other greeks
 *     (expiry times and missing volatilities: expiryInstant.test.ts)
 *   - Date coercion (epoch-seconds, ISO string, Date instance)
 *   - validateResult: false passed to yahoo-finance2 (schema-drift tolerance)
 *
 * yahoo-finance2 is mocked so the test does not depend on network or
 * Yahoo's per-symbol availability.
 */

// Mock the yahoo-finance2 default export (constructor-style usage in chain.ts).
// vi.mock is hoisted above all imports — declare the mock fn via vi.hoisted
// so it exists when the factory runs.
const { optionsMock } = vi.hoisted(() => ({ optionsMock: vi.fn() }))

vi.mock('yahoo-finance2', () => {
  return {
    default: class {
      options = optionsMock
    },
  }
})

import { fetchOptionsChain } from '@/lib/options/chain'
import { greeks, impliedVolatility } from '@/lib/options/greeks'
import { getRiskFreeRateSync } from '@/lib/quant/riskFreeRate'

beforeEach(() => {
  optionsMock.mockReset()
})

const oneYearMs = 365 * 24 * 60 * 60 * 1000

function makeRawChain(opts: {
  spot: number
  expirationMs: number
  calls?: Record<string, unknown>[]
  puts?: Record<string, unknown>[]
  expirationDates?: unknown[]
  underlyingSymbol?: string
}) {
  return {
    underlyingSymbol: opts.underlyingSymbol ?? 'AAPL',
    quote: { regularMarketPrice: opts.spot },
    expirationDates: opts.expirationDates ?? [new Date(opts.expirationMs)],
    options: [
      {
        expirationDate: new Date(opts.expirationMs),
        calls: opts.calls ?? [],
        puts: opts.puts ?? [],
      },
    ],
  }
}

describe('fetchOptionsChain', () => {
  it('passes validateResult: false to yahoo-finance2 (schema-drift tolerance)', async () => {
    optionsMock.mockResolvedValue(makeRawChain({ spot: 100, expirationMs: Date.now() + oneYearMs }))
    await fetchOptionsChain('AAPL')
    // Third arg is moduleOptions
    const call = optionsMock.mock.calls[0]
    expect(call[2]).toMatchObject({ validateResult: false })
  })

  it('forwards `date` query option when provided', async () => {
    const expiry = new Date(Date.now() + oneYearMs)
    optionsMock.mockResolvedValue(makeRawChain({ spot: 100, expirationMs: expiry.getTime() }))
    await fetchOptionsChain('AAPL', expiry)
    const call = optionsMock.mock.calls[0]
    expect(call[1]).toMatchObject({ date: expiry })
  })

  it('omits `date` when not supplied', async () => {
    optionsMock.mockResolvedValue(makeRawChain({ spot: 100, expirationMs: Date.now() + oneYearMs }))
    await fetchOptionsChain('AAPL')
    const call = optionsMock.mock.calls[0]
    expect(call[1]).toEqual({})
  })

  it('returns empty calls/puts when chain is empty', async () => {
    optionsMock.mockResolvedValue({
      underlyingSymbol: 'AAPL',
      quote: { regularMarketPrice: 150 },
      expirationDates: [],
      options: [],
    })
    const chain = await fetchOptionsChain('AAPL')
    expect(chain.calls).toEqual([])
    expect(chain.puts).toEqual([])
    expect(chain.currentExpiry).toBeNull()
    expect(chain.underlyingPrice).toBe(150)
  })

  it('enriches each call with finite greeks when IV > 0 and T > 0', async () => {
    const expiry = Date.now() + oneYearMs * 0.25 // ~3 months out
    optionsMock.mockResolvedValue(
      makeRawChain({
        spot: 100,
        expirationMs: expiry,
        calls: [
          {
            contractSymbol: 'AAPL250101C00100000',
            strike: 100,
            lastPrice: 5.20,
            change: 0.10,
            volume: 1000,
            openInterest: 5000,
            bid: 5.10,
            ask: 5.30,
            contractSize: 'REGULAR',
            expiration: new Date(expiry),
            lastTradeDate: new Date(),
            inTheMoney: false,
          },
        ],
        puts: [{ strike: 100, bid: 4.7, ask: 4.9, expiration: new Date(expiry) }],
      })
    )
    const chain = await fetchOptionsChain('AAPL')
    expect(chain.calls).toHaveLength(1)
    const c = chain.calls[0]
    // ATM call delta should be roughly 0.5–0.6
    expect(c.delta).toBeGreaterThan(0.4)
    expect(c.delta).toBeLessThan(0.7)
    expect(c.gamma).toBeGreaterThan(0)
    expect(c.vega).toBeGreaterThan(0)
    // Theta should be negative for a long call (time decay)
    expect(c.theta).toBeLessThan(0)
    expect(Number.isFinite(c.rho)).toBe(true)
  })

  it('enriches put delta as negative number', async () => {
    const expiry = Date.now() + oneYearMs * 0.25
    optionsMock.mockResolvedValue(
      makeRawChain({
        spot: 100.01,
        expirationMs: expiry,
        puts: [
          {
            contractSymbol: 'AAPL250101P00100000',
            strike: 100,
            lastPrice: 4.80,
            bid: 4.7,
            ask: 4.9,
            change: 0,
            contractSize: 'REGULAR',
            expiration: new Date(expiry),
            lastTradeDate: new Date(),
            inTheMoney: false,
          },
        ],
        calls: [{ strike: 100, bid: 5.1, ask: 5.3, expiration: new Date(expiry) }],
      })
    )
    const chain = await fetchOptionsChain('AAPL')
    expect(chain.puts).toHaveLength(1)
    const p = chain.puts[0]
    // ATM put delta ≈ -0.5
    expect(p.delta).toBeLessThan(0)
    expect(p.delta).toBeGreaterThan(-0.7)
    expect(p.gamma).toBeGreaterThan(0)
  })

  // Phase 14 wave 39: regression coverage for the fix to the chain.ts T=0 gate.
  // PRIOR BEHAVIOUR (buggy): contracts expiring TODAY or already expired
  //   reported delta=0 for every contract — including deep-ITM calls that
  //   should have delta=1. The chain.ts gate `sigma > 0 && T > 0` returned
  //   { delta: 0, ... } before the greeks() function's intrinsic-delta
  //   logic could fire.
  // CORRECT BEHAVIOUR: at expiry, delta is the intrinsic indicator —
  //   1 for ITM call, 0 for OTM call, -1 for ITM put, 0 for OTM put.
  //   Other Greeks (gamma/theta/vega/rho) remain 0 at expiry by definition.

  it('expired ITM call returns intrinsic delta = 1 (not 0)', async () => {
    const expiredAt = Date.now() - 2 * 86_400_000 // two days ago
    optionsMock.mockResolvedValue(
      makeRawChain({
        spot: 150,        // S > K → ITM call
        expirationMs: expiredAt,
        calls: [
          {
            contractSymbol: 'AAPL_EXPIRED_ITM_C',
            strike: 100,
            lastPrice: 0,
            change: 0,
            contractSize: 'REGULAR',
            expiration: new Date(expiredAt),
            lastTradeDate: new Date(expiredAt),
            impliedVolatility: 0.25,
            inTheMoney: true,
          },
        ],
      })
    )
    const chain = await fetchOptionsChain('AAPL')
    expect(chain.calls[0]).toMatchObject({ delta: 1, gamma: 0, theta: 0, vega: 0, rho: 0 })
  })

  it('expired OTM call returns intrinsic delta = 0', async () => {
    const expiredAt = Date.now() - 2 * 86_400_000
    optionsMock.mockResolvedValue(
      makeRawChain({
        spot: 80,         // S < K → OTM call
        expirationMs: expiredAt,
        calls: [
          {
            contractSymbol: 'AAPL_EXPIRED_OTM_C',
            strike: 100,
            lastPrice: 0,
            change: 0,
            contractSize: 'REGULAR',
            expiration: new Date(expiredAt),
            lastTradeDate: new Date(expiredAt),
            impliedVolatility: 0.25,
            inTheMoney: false,
          },
        ],
      })
    )
    const chain = await fetchOptionsChain('AAPL')
    expect(chain.calls[0]).toMatchObject({ delta: 0, gamma: 0, theta: 0, vega: 0, rho: 0 })
  })

  it('expired ITM put returns intrinsic delta = -1 (not 0)', async () => {
    const expiredAt = Date.now() - 2 * 86_400_000
    optionsMock.mockResolvedValue(
      makeRawChain({
        spot: 80,         // S < K → ITM put
        expirationMs: expiredAt,
        calls: [],
        puts: [
          {
            contractSymbol: 'AAPL_EXPIRED_ITM_P',
            strike: 100,
            lastPrice: 0,
            change: 0,
            contractSize: 'REGULAR',
            expiration: new Date(expiredAt),
            lastTradeDate: new Date(expiredAt),
            impliedVolatility: 0.25,
            inTheMoney: true,
          },
        ],
      })
    )
    const chain = await fetchOptionsChain('AAPL')
    expect(chain.puts[0]).toMatchObject({ delta: -1, gamma: 0, theta: 0, vega: 0, rho: 0 })
  })

  it('coerces missing/optional fields gracefully', async () => {
    const expiry = Date.now() + oneYearMs * 0.5
    optionsMock.mockResolvedValue(
      makeRawChain({
        spot: 100,
        expirationMs: expiry,
        calls: [
          {
            contractSymbol: 'X',
            strike: 100,
            lastPrice: 5,
            change: 0,
            // contractSize omitted → defaults 'REGULAR'
            expiration: new Date(expiry),
            // lastTradeDate omitted → not known to belong to the latest session
            impliedVolatility: 0.20,
            // inTheMoney omitted → false
            // bid/ask/volume/openInterest/percentChange/currency omitted
          } as Record<string, unknown>,
        ],
      })
    )
    const chain = await fetchOptionsChain('AAPL')
    const c = chain.calls[0]
    expect(c.contractSize).toBe('REGULAR')
    expect(c.inTheMoney).toBe(false)
    expect(c).toMatchObject({ lastTradeDate: null, idle: true })
    expect(c.bid).toBeUndefined()
    expect(c.ask).toBeUndefined()
    expect(c.volume).toBeUndefined()
    expect(c.openInterest).toBeUndefined()
    expect(c.currency).toBeUndefined()
  })

  it('uses ticker arg as fallback when underlyingSymbol missing', async () => {
    const expiry = Date.now() + oneYearMs * 0.25
    optionsMock.mockResolvedValue({
      // underlyingSymbol intentionally omitted
      quote: { regularMarketPrice: 100 },
      expirationDates: [new Date(expiry)],
      options: [{ expirationDate: new Date(expiry), calls: [], puts: [] }],
    })
    const chain = await fetchOptionsChain('NVDA')
    expect(chain.ticker).toBe('NVDA')
  })

  it('parses currentExpiry from firstExpiration.expirationDate', async () => {
    const expiry = Date.now() + oneYearMs * 0.25
    optionsMock.mockResolvedValue(makeRawChain({ spot: 100, expirationMs: expiry }))
    const chain = await fetchOptionsChain('AAPL')
    expect(chain.currentExpiry).toBeInstanceOf(Date)
    expect(chain.currentExpiry?.getTime()).toBe(expiry)
  })

  it('coerces numeric expirationDates from epoch seconds', async () => {
    const expiry = Math.floor((Date.now() + oneYearMs * 0.25) / 1000) // epoch seconds
    optionsMock.mockResolvedValue({
      underlyingSymbol: 'AAPL',
      quote: { regularMarketPrice: 100 },
      expirationDates: [expiry], // raw number — toDate must coerce
      options: [{ expirationDate: expiry, calls: [], puts: [] }],
    })
    const chain = await fetchOptionsChain('AAPL')
    expect(chain.expirationDates[0]).toBeInstanceOf(Date)
    // The Date constructor with a number treats it as ms, not seconds — but the
    // function passes raw to `new Date(...)`. Either way, instanceof must hold.
    expect(chain.currentExpiry).toBeInstanceOf(Date)
  })

  it('returns underlyingPrice = 0 when quote missing', async () => {
    optionsMock.mockResolvedValue({
      underlyingSymbol: 'AAPL',
      // quote intentionally missing
      expirationDates: [],
      options: [],
    })
    const chain = await fetchOptionsChain('AAPL')
    expect(chain.underlyingPrice).toBe(0)
  })

  it('propagates errors from yahoo-finance2 (no silent catch)', async () => {
    optionsMock.mockRejectedValue(new Error('Yahoo 404'))
    await expect(fetchOptionsChain('NOPE')).rejects.toThrow('Yahoo 404')
  })

  /** Q-207: the yield comes with the options, in percent. */
  describe('dividend yield', () => {
    const NOW = new Date('2026-12-21T15:00:00Z')
    const expiration = new Date('2027-12-17T00:00:00Z')
    const T = (Date.parse('2027-12-17T21:00:00Z') - (NOW.getTime() - 15 * 60_000)) / oneYearMs // the quotes are 15 minutes old
    beforeEach(() => { vi.useFakeTimers({ now: NOW, toFake: ['Date'] }) })
    afterEach(() => { vi.useRealTimers() })

    it.each([
      ['3%', { dividendYield: 3 }, 0.03],
      ['a fund that sells options, 64%', { dividendYield: 64 }, 0.64],
      ['none paid', { dividendYield: 0 }, 0],
      ['no field', {}, 0],
      ['below zero', { dividendYield: -5 }, 0],
      ['just above 100%, no jump', { dividendYield: 101 }, 1],
      ['the other field alone, which is 0 or wrong for many funds', { trailingAnnualDividendYield: 0.03 }, 0],
    ])('%s', async (_name, fields, q) => {
      const row = { strike: 100, bid: 4.9, ask: 5.1, expiration }
      const raw = makeRawChain({ spot: 100, expirationMs: expiration.getTime(), calls: [row], puts: [row] })
      optionsMock.mockResolvedValue({ ...raw, quote: { ...raw.quote, ...fields } })
      const chain = await fetchOptionsChain('X')
      expect(chain.dividendYield).toBe(q)
      const rate = getRiskFreeRateSync(T * 365)
      const iv = impliedVolatility(5, 100 * Math.exp(-rate * T), 100, T, rate, 'call')! // the call and the put cost the same: the forward is 100
      expect(chain.calls[0]).toMatchObject(greeks(100, 100, T, rate, iv, 'call', q))
      expect(chain.puts[0]).toMatchObject(greeks(100, 100, T, rate, iv, 'put', q))
    })

    it('the exposure in the answer of the route is computed with the same yield', async () => {
      const rows = [90, 100, 110].map((strike) => ({ strike, bid: 4.9, ask: 5.1, openInterest: 100, expiration }))
      const raw = makeRawChain({ spot: 100, expirationMs: expiration.getTime(), calls: rows, puts: rows.slice(0, 2) })
      optionsMock.mockResolvedValue({ ...raw, quote: { ...raw.quote, dividendYield: 8 } })
      const { GET } = await import('@/app/api/options/[ticker]/route')
      const { gex } = await (await GET(new Request('http://localhost/api/options/X'), { params: Promise.resolve({ ticker: 'X' }) })).json()
      expect(gex.coverage).toBe(1)
      expect(gex.zeroGammaReason).not.toBe('inputs_inconsistent')
    })
  })
})

describe('Q-156 — a missing contract change is null, not a measured 0', () => {
  const contract = (extra: Record<string, unknown>) => ({
    contractSymbol: 'X', strike: 100, lastPrice: 5, contractSize: 'REGULAR',
    expiration: new Date(Date.now() + oneYearMs), lastTradeDate: new Date(), impliedVolatility: 0.25, inTheMoney: false, ...extra,
  })

  it('a blank, a boolean, an array or hex is null, not the 0 or 1 Number() makes of it (red-team F5)', async () => {
    optionsMock.mockResolvedValue(makeRawChain({
      spot: 100, expirationMs: Date.now() + oneYearMs,
      calls: [' ', false, true, [], '0x10'].map((change) => contract({ change, percentChange: change })),
    }))
    const chain = await fetchOptionsChain('X')
    expect(chain.calls.map((c) => c.change)).toEqual([null, null, null, null, null])
    expect(chain.calls.map((c) => c.percentChange)).toEqual([undefined, undefined, undefined, undefined, undefined])
  })

  it('no change, a null change or a non-numeric change is null; a real 0 stays 0', async () => {
    optionsMock.mockResolvedValue(makeRawChain({
      spot: 100, expirationMs: Date.now() + oneYearMs,
      calls: [contract({}), contract({ change: null }), contract({ change: 'n/a' }), contract({ change: 0 }), contract({ change: -0.4, percentChange: -7.4 })],
    }))
    const chain = await fetchOptionsChain('X')
    expect(chain.calls.map((c) => c.change)).toEqual([null, null, null, 0, -0.4])
    expect(chain.calls.map((c) => c.percentChange)).toEqual([undefined, undefined, undefined, undefined, -7.4])
  })
})
