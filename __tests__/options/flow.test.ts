import { describe, it, expect } from 'vitest'
import * as flowModule from '@/lib/options/flow'
import { unusualFlow, UNUSUAL_VOLUME_MULTIPLIER, MIN_UNUSUAL_VOLUME } from '@/lib/options/flow'
import type { CallOrPut } from '@/lib/options/chain'

function makeContract(
  strike: number,
  volume: number,
  openInterest: number | undefined,
  lastPrice: number,
  bid: number | undefined,
  ask: number | undefined,
  type: 'call' | 'put',
): CallOrPut {
  const expiry = new Date(Date.UTC(2026, 11, 18))
  return {
    contractSymbol: `TEST${type === 'call' ? 'C' : 'P'}${strike}`,
    strike,
    lastPrice,
    change: 0,
    contractSize: 'REGULAR',
    expiration: expiry,
    lastTradeDate: new Date(Date.UTC(2026, 11, 1)),
    impliedVolatility: 0.30,
    inTheMoney: false,
    volume,
    openInterest,
    bid,
    ask,
  }
}

describe('unusualFlow — the screen (volume ≥ 3× open interest and ≥ 500 contracts)', () => {
  it('pins the screen constants', () => {
    expect(UNUSUAL_VOLUME_MULTIPLIER).toBe(3)
    expect(MIN_UNUSUAL_VOLUME).toBe(500)
  })

  it('flags contracts where volume > 3x OI', () => {
    const calls = [
      makeContract(100, 9000, 2000, 2.00, 1.90, 2.10, 'call'), // 4.5x — unusual
      makeContract(105,  600, 2000, 1.00, 0.95, 1.05, 'call'), // 0.3x — normal
    ]
    const result = unusualFlow(calls, [])
    expect(result).toHaveLength(1)
    expect(result[0].strike).toBe(100)
    expect(result[0].volumeToOI).toBeCloseTo(4.5, 12)
    expect(result[0].oiZero).toBe(false)
  })

  it('boundary: exactly 3× and exactly 500 contracts is IN; 2.99× or 499 contracts is OUT', () => {
    expect(unusualFlow([makeContract(100, 600, 200, 1, 0.9, 1.1, 'call')], [])).toHaveLength(1)   // 3.0×
    expect(unusualFlow([makeContract(100, 598, 200, 1, 0.9, 1.1, 'call')], [])).toHaveLength(0)   // 2.99×
    expect(unusualFlow([makeContract(100, 500, 100, 1, 0.9, 1.1, 'call')], [])).toHaveLength(1)   // 500, 5×
    expect(unusualFlow([makeContract(100, 499, 100, 1, 0.9, 1.1, 'call')], [])).toHaveLength(0)   // 499
  })

  // Q-165 (DV-4) — rewritten. The old test pinned the 9_999 sentinel
  // (MAX_VOL_OI_RATIO), which FlowScanner rendered as "9999.0x": a placeholder
  // displayed as a measurement. A ratio over zero open interest is undefined.
  it('OI = 0 and volume ≥ 500: listed, volumeToOI null, oiZero true (was 9_999)', () => {
    const calls = [makeContract(100, 1500, 0, 1.0, 0.9, 1.1, 'call')]
    const result = unusualFlow(calls, [])
    expect(result).toHaveLength(1)
    expect(result[0].volumeToOI).toBeNull()
    expect(result[0].oiZero).toBe(true)
    // JSON-safe: null survives serialisation as null, never as a number.
    expect(JSON.parse(JSON.stringify(result[0])).volumeToOI).toBeNull()
  })

  it('a malformed volume or open interest (NaN, negative) is not screened in', () => {
    expect(unusualFlow([makeContract(100, NaN, 10, 1, 0.9, 1.1, 'call')], [])).toHaveLength(0)
    expect(unusualFlow([makeContract(100, 5000, NaN, 1, 0.9, 1.1, 'call')], [])).toHaveLength(0)
    expect(unusualFlow([makeContract(100, 5000, -1, 1, 0.9, 1.1, 'call')], [])).toHaveLength(0)
  })

  it('a missing open interest is treated as 0 (unchanged pre-Q-165 behaviour)', () => {
    const r = unusualFlow([makeContract(100, 5000, undefined, 1, 0.9, 1.1, 'call')], [])
    expect(r).toHaveLength(1)
    expect(r[0].oiZero).toBe(true)
    expect(r[0].volumeToOI).toBeNull()
  })

  it('ignores contracts below min volume threshold', () => {
    const calls = [makeContract(100, 200, 0, 1.0, 0.9, 1.1, 'call')]
    expect(unusualFlow(calls, [])).toHaveLength(0)
  })

  it('records the side of the contract as a fact (CALL / PUT)', () => {
    const r = unusualFlow(
      [makeContract(100, 5000, 1000, 2.0, 1.9, 2.1, 'call')],
      [makeContract(95, 4000, 1000, 2.0, 1.9, 2.1, 'put')],
    )
    expect(r.map((i) => i.side)).toEqual(['CALL', 'PUT'])
  })

  it('sorts by volume descending', () => {
    const calls = [
      makeContract(100, 2000, 500, 1.0, 0.9, 1.1, 'call'),
      makeContract(105, 5000, 1000, 1.0, 0.9, 1.1, 'call'),
      makeContract(110, 8000, 1500, 1.0, 0.9, 1.1, 'call'),
    ]
    const result = unusualFlow(calls, [])
    expect(result.map((i) => i.volume)).toEqual([8000, 5000, 2000])
  })
})

/**
 * Q-165 (DV-1) — rewritten. These cases used to pin a BULLISH / BEARISH /
 * NEUTRAL label per contract from `lastPrice ≥ 0.98 · ask` ("near ask" =
 * bought, anything else = sold) and an aggregate `flowSentiment`. Yahoo
 * options data is delayed ≥15 minutes, carries no trade side, and the whole
 * day's volume was classified from one last price; the label cannot be
 * supported on this data, so it is removed and these quotes must produce no
 * direction at all.
 */
describe('unusualFlow — no direction is inferred from the quote', () => {
  const cases: [string, CallOrPut[], CallOrPut[]][] = [
    ['call at the ask (was BULLISH)',   [makeContract(100, 5000, 1000, 2.09, 1.90, 2.10, 'call')], []],
    ['call near the bid (was BEARISH)', [makeContract(100, 5000, 1000, 1.92, 1.90, 2.10, 'call')], []],
    ['put at the ask (was BEARISH)',    [], [makeContract(95, 5000, 1000, 1.96, 1.80, 2.00, 'put')]],
    ['put near the bid (was BULLISH)',  [], [makeContract(95, 5000, 1000, 1.82, 1.80, 2.00, 'put')]],
    ['ask 0 (was NEUTRAL)',             [makeContract(100, 5000, 1000, 0.05, 0, 0, 'call')], []],
    ['ask missing (was NEUTRAL)',       [makeContract(100, 5000, 1000, 1.50, 1.40, undefined, 'call')], []],
    ['crossed book (was NEUTRAL)',      [makeContract(100, 5000, 1000, 1.50, 2.10, 2.00, 'call')], []],
  ]
  for (const [name, calls, puts] of cases) {
    it(`${name}: listed, with no sentiment / nearAsk field`, () => {
      const r = unusualFlow(calls, puts)
      expect(r).toHaveLength(1)
      expect(r[0]).not.toHaveProperty('sentiment')
      expect(r[0]).not.toHaveProperty('nearAsk')
      expect(JSON.stringify(r)).not.toMatch(/BULLISH|BEARISH|NEUTRAL/)
    })
  }

  it('deriv-demo1 §C: the mid-filled call-heavy day yields no BULLISH / BEARISH (was aggregate BEARISH)', () => {
    const r = unusualFlow(
      [makeContract(210, 3000, 100, 1.05, 1.0, 1.1, 'call'), makeContract(215, 3000, 0, 1.05, 1.0, 1.1, 'call')],
      [makeContract(190, 1000, 100, 1.05, 1.0, 1.1, 'put')],
    )
    expect(r).toHaveLength(3)
    expect(JSON.stringify(r)).not.toMatch(/BULLISH|BEARISH/)
  })

  it('the module no longer exports an aggregate direction or the 9_999 sentinel', () => {
    expect(flowModule).not.toHaveProperty('flowSentiment')
    expect(flowModule).not.toHaveProperty('MAX_VOL_OI_RATIO')
  })
})
