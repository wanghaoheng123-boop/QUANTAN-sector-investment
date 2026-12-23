import { describe, it, expect } from 'vitest'
import { computeGex } from '@/lib/options/gex'
import type { EnrichedContract } from '@/lib/options/chain'

// The per-strike bar arithmetic below uses hand-picked gammas (0.05 etc.)
// that no Black–Scholes evaluation would produce at these inputs, so the
// zero-gamma re-evaluation is correctly refused here ('inputs_inconsistent');
// it is tested in zeroGamma.test.ts on chains whose gammas come from greeks().
const PRICING = { asOfMs: Date.UTC(2026, 10, 2), dividendYield: 0, riskFreeRate: () => 0.04 }

function makeEnriched(
  strike: number,
  openInterest: number,
  gamma: number,
  type: 'call' | 'put',
): EnrichedContract {
  const expiry = new Date(Date.UTC(2026, 11, 2))
  return {
    contractSymbol: `TEST${type === 'call' ? 'C' : 'P'}${strike}`,
    strike,
    lastPrice: 1.0,
    change: 0,
    contractSize: 'REGULAR',
    expiration: expiry,
    lastTradeDate: new Date(),
    impliedVolatility: 0.25,
    inTheMoney: false,
    openInterest,
    volume: 0,
    delta: type === 'call' ? 0.5 : -0.5,
    gamma,
    theta: -0.05,
    vega: 0.1,
    rho: 0.02,
  }
}

describe('computeGex', () => {
  const at = (strike: number, oi: number, gamma: number | null) => ({ ...makeEnriched(strike, oi, 0.01, 'call'), gamma })

  it('a contract without a gamma adds nothing but its share of what is missing (Q-166)', () => {
    const known = computeGex([at(200, 100, 0.02)], [], 200, PRICING)
    expect(known).toMatchObject({ totalGex: 80_000, coverage: 1, strikeGex: [{ strike: 200, gex: 80_000 }] })
    // Also at the same strike and side; and its own strike is left out, not zero.
    for (const gamma of [null, NaN]) {
      const some = computeGex([at(200, 40, gamma), at(200, 100, 0.02)], [at(200, 20, gamma), at(210, 40, gamma)], 200, PRICING)
      expect(some).toMatchObject({ ...known, coverage: 0.5 })
    }
  })

  it('two contracts of one strike count with their own gammas', () => {
    expect(computeGex([at(200, 100, 0.02), at(200, 300, 0.01)], [], 200, PRICING).totalGex).toBe(200_000)
  })

  it('below half of the open interest there is no total and no level, and without any no share', () => {
    expect(computeGex([at(200, 100, 0.02)], [at(210, 101, null)], 200, PRICING)).toMatchObject({ totalGex: null, zeroGammaLevel: null, zeroGammaReason: 'low_coverage' })
    expect(computeGex([at(200, 0, 0.02)], [], 200, PRICING).coverage).toBeNull()
  })

  const SPOT = 100

  it('returns zero GEX when calls and puts have equal OI', () => {
    const calls = [makeEnriched(100, 1000, 0.05, 'call')]
    const puts  = [makeEnriched(100, 1000, 0.05, 'put')]
    const result = computeGex(calls, puts, SPOT, PRICING)
    expect(result.totalGex).toBeCloseTo(0, 6)
  })

  it('positive GEX when calls OI > puts OI', () => {
    const calls = [makeEnriched(100, 2000, 0.05, 'call')]
    const puts  = [makeEnriched(100,  500, 0.05, 'put')]
    const result = computeGex(calls, puts, SPOT, PRICING)
    expect(result.totalGex).toBeGreaterThan(0)
  })

  it('negative GEX when puts OI > calls OI', () => {
    const calls = [makeEnriched(100,  500, 0.05, 'call')]
    const puts  = [makeEnriched(100, 2000, 0.05, 'put')]
    const result = computeGex(calls, puts, SPOT, PRICING)
    expect(result.totalGex).toBeLessThan(0)
  })

  it('strikeGex is sorted ascending by strike', () => {
    const calls = [110, 100, 90].map((s) => makeEnriched(s, 1000, 0.05, 'call'))
    const puts  = [110, 100, 90].map((s) => makeEnriched(s,  500, 0.05, 'put'))
    const { strikeGex } = computeGex(calls, puts, SPOT, PRICING)
    for (let i = 1; i < strikeGex.length; i++) {
      expect(strikeGex[i].strike).toBeGreaterThan(strikeGex[i - 1].strike)
    }
  })

  // Q-165 (DV-3) — rewritten. Eight tests here pinned `flipPoint` /
  // `flipPoints`: the strike(s) at which the running sum of per-strike GEX,
  // added from the lowest strike upward, changed sign. That quantity was
  // shown on the panel as "Flip" but is not the zero-gamma level (the spot
  // at which dealer gamma RE-EVALUATED at that spot changes sign) — on the
  // diagnosis's scenario C it read 85 against a true level of ≈103.25, and a
  // far-OTM put wing moved it by 28 points. Nothing else consumed it, so it is
  // removed rather than renamed; the zero-gamma level is pinned in
  // zeroGamma.test.ts.
  it('reports no cumulative-sum "flip" (flipPoint / flipPoints removed)', () => {
    const calls = [makeEnriched(90, 2000, 0.05, 'call'), makeEnriched(110, 50, 0.05, 'call')]
    const puts = [makeEnriched(90, 50, 0.05, 'put'), makeEnriched(110, 5000, 0.05, 'put')]
    const result = computeGex(calls, puts, SPOT, PRICING)
    expect(result).not.toHaveProperty('flipPoint')
    expect(result).not.toHaveProperty('flipPoints')
  })

  it('hand-picked gammas inconsistent with the pricing inputs → no zero-gamma level', () => {
    const calls = [90, 100, 110].map((s) => makeEnriched(s, 2000, 0.05, 'call'))
    const puts  = [90, 100, 110].map((s) => makeEnriched(s,  100, 0.05, 'put'))
    const result = computeGex(calls, puts, SPOT, PRICING)
    expect(result.totalGex).toBeGreaterThan(0)
    expect(result.zeroGammaLevel).toBeNull()
    expect(result.zeroGammaReason).toBe('inputs_inconsistent')
  })

  it('handles empty arrays', () => {
    const result = computeGex([], [], SPOT, PRICING)
    expect(result.totalGex).toBe(0)
    expect(result.strikeGex).toHaveLength(0)
    expect(result.zeroGammaLevel).toBeNull()
    expect(result.zeroGammaReason).toBe('no_gamma')
  })

  // F3.3 (Phase 13 S2): per-side gamma — call_gamma and put_gamma tracked
  // independently so vol skew correctly weights each side.
  describe('per-side gamma (F3.3)', () => {
    it('matches old behavior when call_gamma === put_gamma at every strike', () => {
      // With uniform gamma, per-side and averaged give identical results.
      const calls = [makeEnriched(100, 1000, 0.04, 'call')]
      const puts = [makeEnriched(100, 1000, 0.04, 'put')]
      const result = computeGex(calls, puts, SPOT, PRICING)
      expect(result.strikeGex[0].gex).toBeCloseTo(0, 4)  // equal OI cancels
    })

    it('differs from averaged-gamma when call/put gammas diverge under skew', () => {
      // Skew scenario: at-the-money put has higher gamma than ATM call (typical
      // put skew on equity indices). Per-side weights the dominant put more.
      const calls = [makeEnriched(100, 5000, 0.03, 'call')]   // call gamma 0.03
      const puts = [makeEnriched(100, 5000, 0.06, 'put')]     // put gamma 0.06 (skew)
      const result = computeGex(calls, puts, SPOT, PRICING)
      // Per-side: gex = (5000·0.03 - 5000·0.06) × 1e4 = -1_500_000
      // Averaged-gamma (old buggy): gex = (5000-5000) × 0.045 × 1e4 = 0
      // The fix MUST produce non-zero GEX in this scenario.
      expect(Math.abs(result.strikeGex[0].gex)).toBeGreaterThan(0)
      // And direction should be negative (put gamma dominates).
      expect(result.strikeGex[0].gex).toBeLessThan(0)
    })

    it('isolates gamma per side (zero-OI side does not pollute)', () => {
      // Strike 100: only calls (no put data). Old impl averaged 0+gamma → wrong.
      // Per-side: only call_gamma is used.
      const calls = [makeEnriched(100, 5000, 0.05, 'call')]
      const puts: ReturnType<typeof makeEnriched>[] = []
      const result = computeGex(calls, puts, SPOT, PRICING)
      // gex = 5000 × 0.05 × 1e4 = 2_500_000
      expect(result.strikeGex[0].gex).toBeCloseTo(5000 * 0.05 * 1e4, 0)
    })
  })
})
