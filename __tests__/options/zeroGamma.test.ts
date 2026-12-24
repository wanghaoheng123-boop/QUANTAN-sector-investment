/**
 * Q-165 (DV-3) — the zero-gamma level, computed by RE-EVALUATION.
 *
 * The pre-Q-165 "flip" was the strike at which the running sum of per-strike
 * GEX, added from the lowest strike up, changed sign. That is a property of
 * the open-interest distribution across strikes, not a price level at which
 * anything changes: on scenario C it printed 85 with spot 100 while dealer
 * gamma at spot was negative and turned positive only above ~103.
 *
 * The zero-gamma level is the hypothetical spot S′ at which
 *   Σ_i sign_i · OI_i · Γ_i(S′) · 100 · S′² · 0.01
 * changes sign, with every Γ_i re-evaluated at S′ from the contract's own
 * σ, T, r and q (sign = +1 calls, −1 puts — the same dealer convention as the
 * per-strike bars).
 */
import { describe, it, expect } from 'vitest'
import { greeks } from '@/lib/options/greeks'
import {
  MIN_COVERAGE,
  computeGex,
  dealerGammaAt,
  zeroCrossings,
  ZERO_GAMMA_RANGE_FRACTION,
} from '@/lib/options/gex'
import {
  AS_OF_MS, IV, OI_A, OI_B, OI_C, OI_CALLS_ONLY, PRICING, R, SPOT, T_YEARS,
  chain, contract,
} from './gexScenarios'

const gexOf = (oi: Parameters<typeof chain>[0], spot = SPOT) => {
  const { calls, puts } = chain(oi, spot)
  return { calls, puts, result: computeGex(calls, puts, spot, PRICING) }
}

describe('zero-gamma level — diagnosis scenarios (deriv-demo2 §F)', () => {
  it('C: the level is ≈103.25, not the cumulative-sum 85', () => {
    const { result } = gexOf(OI_C)
    expect(result.zeroGammaReason).toBeNull()
    expect(result.zeroGammaLevel).not.toBeNull()
    // demo2 printed the 0.25-grid point after the sign change: root ∈ (103.0, 103.25].
    expect(result.zeroGammaLevel!).toBeGreaterThan(103.0)
    expect(result.zeroGammaLevel!).toBeLessThanOrEqual(103.25)
    expect(Math.abs(result.zeroGammaLevel! - 103.25)).toBeLessThan(0.5)
  })

  it('C: the sign of net dealer gamma at spot matches the side of the level spot is on', () => {
    const { calls, puts, result } = gexOf(OI_C)
    const level = result.zeroGammaLevel!
    const atSpot = dealerGammaAt(calls, puts, SPOT, PRICING)
    expect(atSpot).toBeLessThan(0) // demo2: −1.29M
    expect(atSpot / 1e6).toBeCloseTo(-1.29, 1)
    expect(Math.sign(result.totalGex!)).toBe(Math.sign(atSpot))
    // Spot is below the level; just below the level gamma has spot's sign,
    // just above it the opposite.
    expect(SPOT).toBeLessThan(level)
    expect(Math.sign(dealerGammaAt(calls, puts, level - 0.05, PRICING))).toBe(Math.sign(atSpot))
    expect(Math.sign(dealerGammaAt(calls, puts, level + 0.05, PRICING))).toBe(-Math.sign(atSpot))
  })

  it('A: the level is ≈99.75', () => {
    const { result } = gexOf(OI_A)
    expect(result.zeroGammaLevel!).toBeGreaterThan(99.5)
    expect(result.zeroGammaLevel!).toBeLessThanOrEqual(99.75)
  })

  it('B (A + far-OTM put wing): the level moves by less than 0.5', () => {
    const a = gexOf(OI_A).result.zeroGammaLevel!
    const b = gexOf(OI_B).result.zeroGammaLevel!
    expect(Math.abs(b - a)).toBeLessThan(0.5)
  })

  it('no crossing within ±15% → null with reason, never a number', () => {
    const { result } = gexOf(OI_CALLS_ONLY)
    expect(result.totalGex).toBeGreaterThan(0)
    expect(result.zeroGammaLevel).toBeNull()
    expect(result.zeroGammaLevels).toEqual([])
    expect(result.zeroGammaReason).toBe('no_crossing_in_range')
    expect(result.zeroGammaRange).toEqual({ lo: 85, hi: 115 })
  })
})

describe('zero-gamma level — the re-evaluation uses the chain\'s own gammas', () => {
  it('re-evaluating at S′ = spot reproduces the bars (Σ per-strike GEX = totalGex)', () => {
    const { calls, puts, result } = gexOf(OI_C)
    const reEval = dealerGammaAt(calls, puts, SPOT, PRICING)
    expect(Math.abs(reEval - result.totalGex!)).toBeLessThan(1e-9 * Math.abs(result.totalGex!))
  })

  it('every contract: Γ re-evaluated at spot equals its stored gamma', () => {
    const { calls, puts } = chain(OI_C)
    for (const c of [...calls, ...puts]) {
      const side = calls.includes(c) ? 1 : -1
      const one = side === 1
        ? dealerGammaAt([c], [], SPOT, PRICING)
        : dealerGammaAt([], [c], SPOT, PRICING)
      const stored = side * (c.openInterest ?? 0) * c.gamma! * 100 * SPOT * SPOT * 0.01
      expect(Math.abs(one - stored)).toBeLessThanOrEqual(1e-12 + 1e-9 * Math.abs(stored))
    }
  })

  it('a dividend yield the chain did not use is detected → null "inputs_inconsistent"', () => {
    const { calls, puts } = chain(OI_C)
    const r = computeGex(calls, puts, SPOT, { ...PRICING, dividendYield: 0.05 })
    expect(r.zeroGammaLevel).toBeNull()
    expect(r.zeroGammaReason).toBe('inputs_inconsistent')
  })

  it('a different as-of instant (time-to-expiry convention drift) is detected', () => {
    const { calls, puts } = chain(OI_C)
    const r = computeGex(calls, puts, SPOT, { ...PRICING, asOfMs: AS_OF_MS - 21 * 3600 * 1000 })
    expect(r.zeroGammaLevel).toBeNull()
    expect(r.zeroGammaReason).toBe('inputs_inconsistent')
  })

  it('the consistency tolerance is 1e-3 relative L1: 0.2% off is refused, 0.05% off is accepted', () => {
    // Scaling every stored gamma by (1 + ε) makes Σ OI·|Γ_re − Γ_stored| /
    // Σ OI·|Γ_stored| exactly ε, so these two cases bracket the tolerance.
    const { calls, puts } = chain(OI_C)
    const scaled = (eps: number) => (c: (typeof calls)[number]) => ({ ...c, gamma: c.gamma! * (1 + eps) })
    const off = computeGex(calls.map(scaled(2e-3)), puts.map(scaled(2e-3)), SPOT, PRICING)
    expect(off.zeroGammaReason).toBe('inputs_inconsistent')
    const near = computeGex(calls.map(scaled(5e-4)), puts.map(scaled(5e-4)), SPOT, PRICING)
    expect(near.zeroGammaReason).toBeNull()
    expect(near.zeroGammaLevel).not.toBeNull()
  })

  it('the dividend yield the chain DID use is consistent and moves Γ', () => {
    const q = 0.03
    const calls = [contract(SPOT, 95, 'call', 1000, { q }), contract(SPOT, 105, 'call', 1000, { q })]
    const puts = [contract(SPOT, 100, 'put', 4000, { q })]
    const r = computeGex(calls, puts, SPOT, { ...PRICING, dividendYield: q })
    expect(r.zeroGammaReason).not.toBe('inputs_inconsistent')
  })

  it('an all-zero gamma chain (every contract expired) → null "no_gamma"', () => {
    const expired = (c: ReturnType<typeof contract>) => ({ ...c, expiration: new Date(AS_OF_MS - 1000), gamma: 0 })
    const calls = [expired(contract(SPOT, 100, 'call', 1000))]
    const puts = [expired(contract(SPOT, 100, 'put', 500))]
    const r = computeGex(calls, puts, SPOT, PRICING)
    expect(r.zeroGammaLevel).toBeNull()
    expect(r.zeroGammaReason).toBe('no_gamma')
  })

  it('invalid spot → null "invalid_spot"', () => {
    const { calls, puts } = chain(OI_C)
    for (const bad of [0, -1, NaN, Infinity]) {
      const r = computeGex(calls, puts, bad, PRICING)
      expect(r.zeroGammaLevel).toBeNull()
      expect(r.zeroGammaReason).toBe('invalid_spot')
    }
  })
})

describe('zero-gamma level — range, multiple crossings, selection', () => {
  it('the scanned range is exactly ±15% of spot', () => {
    expect(ZERO_GAMMA_RANGE_FRACTION).toBe(0.15)
  })

  it('a crossing just outside ±15% is not reported; just inside, it is', () => {
    // C's only crossing (~103.1) does not depend on where spot is — Γ_i(S′)
    // depends on S′, K, σ, T, r, q only. Spot 88 → range [74.8, 101.2]
    // excludes it; spot 90 → [76.5, 103.5] includes it.
    const out = gexOf(OI_C, 88).result
    expect(out.zeroGammaLevel).toBeNull()
    expect(out.zeroGammaReason).toBe('no_crossing_in_range')
    const inn = gexOf(OI_C, 90).result
    expect(inn.zeroGammaLevel!).toBeGreaterThan(103.0)
    expect(inn.zeroGammaLevel!).toBeLessThanOrEqual(103.25)
  })

  it('two crossings: both listed ascending, the one NEAREST spot is the level (not the first)', () => {
    // Calls at 86 and 107 (positive), heavy puts at 100 (negative): gamma is
    // + far below, − around 100, + above. The lower crossing is farther from
    // spot than the upper one, so "first" and "nearest" disagree.
    const calls = [contract(SPOT, 86, 'call', 3000), contract(SPOT, 107, 'call', 3000)]
    const puts = [contract(SPOT, 100, 'put', 3000)]
    const r = computeGex(calls, puts, SPOT, PRICING)
    expect(r.zeroGammaLevels).toHaveLength(2)
    const [lo, hi] = r.zeroGammaLevels
    expect(lo).toBeLessThan(hi)
    expect(SPOT - lo).toBeGreaterThan(hi - SPOT)
    expect(r.zeroGammaLevel).toBe(hi)
    // Between the two crossings dealer gamma is negative.
    expect(dealerGammaAt(calls, puts, (lo + hi) / 2, PRICING)).toBeLessThan(0)
  })

  describe('only as far as MIN_COVERAGE of the exposure is measured there', () => {
    /** Scenario C, with a put strike whose volatility is missing. */
    const without = (strike: number, openInterest: number) => {
      const { calls, puts } = chain(OI_C)
      return computeGex(calls, puts.map((p) => (p.strike === strike ? { ...p, openInterest, impliedVolatility: null, gamma: null } : p)), SPOT, PRICING)
    }

    it('nearly all is measured at the price and little of it at the level: no level, and the reason', () => {
      const r = without(110, 900)
      expect(r.coverage).toBeGreaterThan(MIN_COVERAGE)
      expect(r.totalGex).not.toBeNull()
      expect(r).toMatchObject({ zeroGammaLevel: null, zeroGammaLevels: [], zeroGammaReason: 'range_not_covered' })
      expect(r.zeroGammaRange!.lo).toBeCloseTo(85, 9)
      expect(r.zeroGammaRange!.hi).toBeGreaterThan(SPOT)
      expect(r.zeroGammaRange!.hi).toBeLessThan(103.25)
    })

    it('what is missing far from the level does not hide it', () => {
      const r = without(82.5, 900)
      expect(r.zeroGammaRange!.lo).toBeGreaterThan(85)
      expect(r.zeroGammaRange!.hi).toBeCloseTo(115, 9)
      expect(r.zeroGammaLevel).toBeCloseTo(computeGex(chain(OI_C).calls, chain(OI_C).puts, SPOT, PRICING).zeroGammaLevel!, 1)
    })

    it('the range ends where the share falls below the limit', () => {
      const { calls, puts } = chain(OI_C)
      const share = (at: number) => {
        const g = (c: typeof calls[0], side: 'call' | 'put') => c.openInterest! * greeks(at, c.strike, T_YEARS, R, IV, side, 0).gamma
        const rest = calls.reduce((s, c) => s + g(c, 'call'), 0) + puts.reduce((s, c) => s + (c.strike === 110 ? 0 : g(c, 'put')), 0)
        return rest / (rest + 900 * greeks(at, 110, T_YEARS, R, IV, 'put', 0).gamma)
      }
      const { hi } = without(110, 900).zeroGammaRange!
      expect(share(hi)).toBeGreaterThanOrEqual(MIN_COVERAGE)
      expect(share(hi + SPOT * 0.00125)).toBeLessThan(MIN_COVERAGE)
    })
  })

  it('IV is held per contract as S′ moves (sticky strike): a different IV moves the level', () => {
    const c0 = chain(OI_C)
    const base = computeGex(c0.calls, c0.puts, SPOT, PRICING).zeroGammaLevel!
    const puts = c0.puts.map((p) => contract(SPOT, p.strike, 'put', p.openInterest ?? 0, { iv: IV * 1.5 }))
    const moved = computeGex(c0.calls, puts, SPOT, PRICING).zeroGammaLevel
    expect(moved).not.toBeNull()
    expect(Math.abs(moved! - base)).toBeGreaterThan(0.1)
  })
})

describe('zeroCrossings — grid scan + bisection', () => {
  it('bisects to within 1e-6 of the range width', () => {
    const roots = zeroCrossings((x) => x - 100.0123, 85, 115)
    expect(roots).toHaveLength(1)
    expect(Math.abs(roots[0] - 100.0123)).toBeLessThan(30 * 1e-6)
  })

  // Red-team R11: grid resolution checked by EFFECT. Two roots 0.2 apart on
  // [85, 115] (0.2% of a spot of 100): the 240-step grid (0.125 per step)
  // always puts a point strictly between them, wherever they sit; a 120-step
  // grid misses the pair whenever both fall inside one 0.25-wide interval
  // (offsets 0–4 here). Swept across 25 offsets so the pass cannot rest on
  // one lucky alignment. computeGex uses the default step count.
  it('resolves two crossings 0.2% of spot apart at every offset against the grid', () => {
    for (let k = 0; k < 25; k++) {
      const a = 100.003 + k * 0.01
      const b = a + 0.2
      const roots = zeroCrossings((x) => (x - a) * (x - b), 85, 115)
      expect(roots, `offset ${k}`).toHaveLength(2)
      expect(Math.abs(roots[0] - a), `offset ${k}`).toBeLessThan(1e-4)
      expect(Math.abs(roots[1] - b), `offset ${k}`).toBeLessThan(1e-4)
    }
  })

  it('an exact zero ON a grid point is reported once, not twice', () => {
    // 85 + k·(30/240) hits 100 exactly at k = 120.
    expect(zeroCrossings((x) => x - 100, 85, 115)).toEqual([100])
  })

  it('a tangent zero (no sign change) is not a crossing', () => {
    expect(zeroCrossings((x) => (x - 100) ** 2, 85, 115)).toEqual([])
  })

  it('an identically-zero function has no crossing', () => {
    expect(zeroCrossings(() => 0, 85, 115)).toEqual([])
  })

  it('finds every crossing, ascending', () => {
    const roots = zeroCrossings((x) => (x - 90) * (x - 110), 85, 115)
    expect(roots).toHaveLength(2)
    expect(roots[0]).toBeCloseTo(90, 4)
    expect(roots[1]).toBeCloseTo(110, 4)
  })

  it('a zero exactly AT a range end is not reported (nothing beyond it was evaluated)', () => {
    expect(zeroCrossings((x) => x - 85, 85, 115)).toEqual([])
    expect(zeroCrossings((x) => x - 115, 85, 115)).toEqual([])
    // …but a root one grid step inside the end is.
    expect(zeroCrossings((x) => x - 85.125, 85, 115)).toEqual([85.125])
  })

  it('a non-finite value breaks the bracket instead of being bridged', () => {
    // −1 below 99.9, NaN on [99.9, 100.1], +1 above: the sign change is
    // across a hole and is not reported as a root.
    expect(zeroCrossings((x) => (x < 99.9 ? -1 : x <= 100.1 ? NaN : 1), 85, 115)).toEqual([])
  })
})
