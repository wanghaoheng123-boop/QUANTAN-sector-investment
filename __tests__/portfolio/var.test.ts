import { describe, it, expect } from 'vitest'
import {
  computeVaR,
  computePortfolioVaR,
  backtestVaR,
  kupiecPOFTest,
  kupiecRejectionProbability,
  christoffersenIndependenceTest,
  minObservationsForVaR,
} from '@/lib/portfolio/var'

/**
 * Tests for lib/portfolio/var.ts — Value-at-Risk + Expected Shortfall.
 *
 * Phase 13 S2 audit findings under test:
 *
 *   Q1 (Quant): multi-day parametric VaR previously scaled the mean term
 *   by √T instead of T (Hull §22.5 eq 22.11). Fixed; this suite pins the
 *   corrected scaling.
 *
 *   F2 / A (AI + Full-stack): backtestVaR documented a TODO for the
 *   Kupiec POF test (Kupiec 1995, Jorion 2007 ch. 6) — now implemented.
 *   This suite covers the test's accept/reject decisions across
 *   well-calibrated, too-conservative, and too-aggressive models.
 */

// Synthetic Gaussian-ish daily returns: mean = 0.0005, sigma = 0.01.
function gaussLike(n: number, mean = 0.0005, sigma = 0.01, seed = 7): number[] {
  // Deterministic pseudo-random (linear congruential) — vitest must be reproducible.
  let s = seed
  const next = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 0x100000000 }
  // Box-Muller: U1, U2 → Z = sqrt(-2 ln U1) cos(2π U2)
  const out: number[] = []
  while (out.length < n) {
    const u1 = next(), u2 = next()
    if (u1 <= 0) continue
    const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2)
    out.push(mean + sigma * z)
  }
  return out
}

describe('computeVaR', () => {
  const returns = gaussLike(500, 0, 0.01)

  it('returns null for insufficient data (< 30 obs)', () => {
    expect(computeVaR([0.01, -0.02, 0.005], 0.95, 1)).toBeNull()
  })

  it('returns finite VaR for 500 sigma-1% returns', () => {
    const r = computeVaR(returns, 0.95, 1)
    expect(r).not.toBeNull()
    expect(r!.historicalVaR).toBeGreaterThan(0)
    expect(r!.parametricVaR).toBeGreaterThan(0)
    // 5%-VaR for σ=1% should be roughly 1.645×0.01 ≈ 1.65% (give or take sampling).
    expect(r!.parametricVaR).toBeGreaterThan(0.012)
    expect(r!.parametricVaR).toBeLessThan(0.025)
  })

  it('VaR_99 > VaR_95 (higher confidence → larger tail)', () => {
    const r95 = computeVaR(returns, 0.95, 1)!
    const r99 = computeVaR(returns, 0.99, 1)!
    expect(r99.historicalVaR).toBeGreaterThan(r95.historicalVaR)
    expect(r99.parametricVaR).toBeGreaterThan(r95.parametricVaR)
  })

  it('CVaR >= VaR for the same confidence (tail-mean ≥ tail-threshold)', () => {
    const r = computeVaR(returns, 0.95, 1)!
    expect(r.historicalCVaR).toBeGreaterThanOrEqual(r.historicalVaR)
  })

  /**
   * Q1 regression: multi-day parametric VaR scales σ by √T and μ by T.
   * Construct a series with a noticeable positive drift, then verify that
   * the 10-day VaR is LESS than 10× the 1-day VaR (because drift
   * accumulates linearly, partially offsetting the sigma×√10 growth).
   */
  it('multi-day parametric VaR scales mean linearly, vol by √T', () => {
    const drifty = gaussLike(500, 0.002, 0.01) // 0.2%/day drift
    const v1 = computeVaR(drifty, 0.95, 1)!
    const v10 = computeVaR(drifty, 0.95, 10)!
    // Vol contribution scales by √10 ≈ 3.162. Mean contribution scales by 10.
    // With positive drift, the linear mean term offsets some of the vol risk,
    // so 10-day VaR < 10 × 1-day VaR. Without the fix (mean scaling by √T),
    // this inequality could fail.
    expect(v10.parametricVaR).toBeLessThan(v1.parametricVaR * 10)
    // But still > 1-day (sigma grows with sqrt of horizon).
    expect(v10.parametricVaR).toBeGreaterThan(v1.parametricVaR)
  })

  it('zero-drift parametric VaR scales exactly by √T', () => {
    const flat = gaussLike(500, 0, 0.01)
    const v1 = computeVaR(flat, 0.95, 1)!
    const v10 = computeVaR(flat, 0.95, 10)!
    // With μ ≈ 0, VaR ≈ z·σ·√T. Ratio ≈ √10.
    const ratio = v10.parametricVaR / v1.parametricVaR
    expect(ratio).toBeGreaterThan(Math.sqrt(10) * 0.9)
    expect(ratio).toBeLessThan(Math.sqrt(10) * 1.1)
  })
})

describe('computePortfolioVaR', () => {
  it('returns 4 metrics (95/99 × 1d/10d) + summary table', () => {
    const returns = gaussLike(500, 0, 0.01)
    const p = computePortfolioVaR(returns)
    expect(p.var95_1d).not.toBeNull()
    expect(p.var99_1d).not.toBeNull()
    expect(p.var95_10d).not.toBeNull()
    expect(p.var99_10d).not.toBeNull()
    expect(p.summary).toHaveLength(4)
    expect(p.summary[0].label).toMatch(/95% \(1-day\)/)
  })
})

describe('kupiecPOFTest', () => {
  /**
   * Test the formal statistical decision rule with known cases.
   * For c = 0.99, expected breach rate p = 0.01.
   * χ²₁ critical at α=0.05 is 3.8415.
   */
  it('does NOT reject a well-calibrated model (observed = expected)', () => {
    // 1000 observations, exactly 10 breaches (1% rate, matching p=1%).
    const result = kupiecPOFTest(10, 1000, 0.99)
    expect(result.observedRate).toBeCloseTo(0.01, 4)
    expect(result.expectedRate).toBeCloseTo(0.01, 10)
    expect(result.lr).toBeCloseTo(0, 4) // LR = 0 when p̂ = p
    expect(result.reject).toBe(false)
  })

  it('REJECTS a too-aggressive model (way too many breaches)', () => {
    // 1000 obs, 50 breaches (5% rate vs 1% expected).
    const result = kupiecPOFTest(50, 1000, 0.99)
    expect(result.observedRate).toBe(0.05)
    expect(result.lr).toBeGreaterThan(3.8415)
    expect(result.reject).toBe(true)
  })

  it('REJECTS a too-conservative model (way too few breaches)', () => {
    // 1000 obs, 1 breach (0.1% rate vs 1% expected).
    const result = kupiecPOFTest(1, 1000, 0.99)
    expect(result.observedRate).toBeCloseTo(0.001, 5)
    expect(result.lr).toBeGreaterThan(3.8415)
    expect(result.reject).toBe(true)
  })

  /**
   * Q-163 rewrite (was: "returns LR=0 / no reject when breaches=0 or
   * breaches=N (degenerate)", which pinned lr 0 / reject false for both).
   * x = 0 and x = N are not degenerate: the alternative likelihood is 1
   * under the 0·ln0 = 0 convention (Kupiec 1995; Jorion 2007 ch. 6), so
   * LR = −2N·ln(1−p) at x = 0 and −2N·ln(p) at x = N. Both reject at N=1000.
   */
  it('x = 0 and x = N are testable and REJECT at N = 1000 (0·ln0 = 0 convention)', () => {
    const zero = kupiecPOFTest(0, 1000, 0.99)
    expect(zero.lr).toBeCloseTo(-2 * 1000 * Math.log(0.99), 9) // 20.1007
    expect(zero.reject).toBe(true)
    const all = kupiecPOFTest(1000, 1000, 0.99)
    expect(all.lr).toBeCloseTo(-2 * 1000 * Math.log(0.01), 6) // 9210.34
    expect(all.reject).toBe(true)
  })

  it('respects alpha parameter for critical value', () => {
    expect(kupiecPOFTest(0, 0, 0.99, 0.10).chiSqCrit).toBeCloseTo(2.7055, 3)
    expect(kupiecPOFTest(0, 0, 0.99, 0.05).chiSqCrit).toBeCloseTo(3.8415, 3)
    expect(kupiecPOFTest(0, 0, 0.99, 0.01).chiSqCrit).toBeCloseTo(6.6349, 3)
  })

  /**
   * Q-163 rewrite (was: "uses default 0.05 critical for unknown alpha",
   * which pinned chiSqCrit 3.8415 for a requested level of 0.123 — a
   * silent substitution of a different test for the one asked for, I2).
   * An unknown level now has no critical value and no verdict.
   */
  it('refuses an unknown significance level instead of substituting 0.05', () => {
    const r = kupiecPOFTest(5, 250, 0.99, 0.123)
    expect(r.chiSqCrit).toBeNull()
    expect(r.reject).toBeNull()
    expect(r.testable).toBe(false)
    expect(r.reason).toMatch(/0\.123/)
  })
})

describe('backtestVaR', () => {
  it('includes both heuristic verdict and kupiec test result', () => {
    const returns = gaussLike(500, 0, 0.01)
    const r = backtestVaR(returns, 0.99, 252)
    expect(r.total).toBeGreaterThan(0)
    expect(r).toHaveProperty('heuristicPass')
    expect(r).toHaveProperty('kupiec')
    expect(r.kupiec).toHaveProperty('lr')
    expect(r.kupiec).toHaveProperty('reject')
  })

  /**
   * Q-163 rewrite (was: "returns 0 breaches + non-reject for too-short
   * series", which pinned heuristicPass true and kupiec.reject false on a
   * back-test that evaluated zero days). A test that never ran is not a pass.
   */
  it('too-short series is UNTESTABLE, not a pass', () => {
    const r = backtestVaR(gaussLike(100, 0, 0.01), 0.99, 252)
    expect(r.total).toBe(0)
    expect(r.breaches).toBe(0)
    expect(r.testable).toBe(false)
    expect(r.evaluatedDays).toBe(0)
    expect(r.heuristicPass).toBeNull()
    expect(r.breachRate).toBeNull()
    expect(r.kupiec.testable).toBe(false)
    expect(r.kupiec.reject).toBeNull()
    expect(r.reason).toMatch(/100/)
  })
})

// ─── Q-163 WP-B acceptance ───────────────────────────────────────────────────
//
// Fixtures reuse the Q-161 diagnosis demo's generator
// (reviews/optimisation-program-2026-11-19/evidence/risk-demo.ts on
// chore/q161-optimisation-records): mulberry32 seeded at 42 + Box–Muller.
// Each TEST below failed on origin/main 91285d9 before the fix (not every
// assertion inside it: e.g. `total === 0` already held for the 100-obs case).

function mulberry32(seed: number): () => number {
  return () => {
    seed |= 0; seed = (seed + 0x6D2B79F5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
function seeded(n: number, seed = 42, sigma = 0.01): number[] {
  const r = mulberry32(seed)
  const gauss = () => {
    const u = Math.max(1e-12, r()), v = r()
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v)
  }
  return Array.from({ length: n }, () => sigma * gauss())
}
// The demo draws every fixture from ONE mulberry32(42) stream, in order:
// §2 VaR sizes 30,60,99,100,252 (541 draws, σ 1.2%), §3 backtest series of
// 100 then 300 (σ 1%), §4 the 200-day DR base (σ 1%). Replaying that order
// reproduces the diagnosis' numbers exactly (e.g. DR 2.110036151546706).
const DEMO = (() => {
  const r = mulberry32(42)
  const gauss = () => {
    const u = Math.max(1e-12, r()), v = r()
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v)
  }
  const d = Array.from({ length: 1141 }, () => gauss())
  return {
    seeded60: d.slice(30, 90).map(z => 0.012 * z),
    seeded100: d.slice(541, 641).map(z => 0.01 * z),
    seeded300: d.slice(641, 941).map(z => 0.01 * z),
    base200: d.slice(941, 1141).map(z => 0.01 * z),
  }
})()

describe('Q-163 WP-B — kupiecPOFTest degenerate cases (Kupiec 1995; Jorion 2007 ch. 6)', () => {
  it('x = N = 1000 rejects (today: lr 0, reject false)', () => {
    const r = kupiecPOFTest(1000, 1000, 0.99)
    expect(r.reject).toBe(true)
    expect(r.lr).toBeCloseTo(9210.340, 3)
  })

  it('x = 0, N = 250 gives LR ≈ 5.025 and rejects as TOO FEW breaches (today: lr 0, reject false)', () => {
    const r = kupiecPOFTest(0, 250, 0.99)
    expect(r.lr).toBeCloseTo(5.025, 3)
    expect(r.reject).toBe(true)
    expect(r.direction).toBe('too-few-breaches')
  })

  it('x = 0, N = 0 is untestable: no LR, no verdict (today: lr 0, reject false)', () => {
    const r = kupiecPOFTest(0, 0, 0.99)
    expect(r.testable).toBe(false)
    expect(r.lr).toBeNull()
    expect(r.reject).toBeNull()
    expect(r.reason).toMatch(/no evaluated/i)
  })
})

describe('Q-163 WP-B — backtestVaR counts only evaluated days', () => {
  it('lookback 20 (< every VaR gate): 0 evaluated days, untestable (today: total 280, pass)', () => {
    const r = backtestVaR(DEMO.seeded300, 0.99, 20)
    expect(r.total).toBe(0)
    expect(r.evaluatedDays).toBe(0)
    expect(r.testable).toBe(false)
    expect(r.heuristicPass).toBeNull()
    expect(r.kupiec.reject).toBeNull()
  })

  it('100 obs < lookback 252 is not a pass (today: heuristicPass true)', () => {
    const r = backtestVaR(DEMO.seeded100, 0.99, 252)
    expect(r.heuristicPass).not.toBe(true)
    expect(r.heuristicPass).toBeNull()
    expect(r.testable).toBe(false)
  })
})

describe('Q-163 WP-B — computeVaR sample gates (F1.20: 100 @ 95%, 250 @ 99%)', () => {
  it('seeded 60 obs at 99% → null (today: VaR = the single worst day, CVaR == VaR)', () => {
    expect(computeVaR(DEMO.seeded60, 0.99)).toBeNull()
  })

  it('99% needs 250 observations: 249 → null, 250 → a result with 3 tail observations', () => {
    expect(computeVaR(seeded(249), 0.99)).toBeNull()
    const r = computeVaR(seeded(250), 0.99)
    expect(r).not.toBeNull()
    expect(r!.tailObservations).toBe(3)
  })

  it('95% needs 100 observations: 99 → null, 100 → a result', () => {
    expect(computeVaR(seeded(99), 0.95)).toBeNull()
    expect(computeVaR(seeded(100), 0.95)).not.toBeNull()
  })

  it('a horizon > 1 discloses its √T-iid scaling; horizon 1 discloses none', () => {
    const ten = computeVaR(seeded(300), 0.99, 10)
    expect(ten!.horizonScaling).toBe('sqrt-time-iid')
    const one = computeVaR(seeded(300), 0.99, 1)
    expect(one!.horizonScaling).toBe('none')
  })
})

// New exports (Q-163). These did not exist on origin/main, so their failures
// before the fix are "not a function" — kept apart from the acceptance
// blocks above so the before-run shows those failing on the DEFECT values.
describe('Q-163 — Kupiec non-rejection region and power are reported with the verdict', () => {
  it('N = 250 at 99%: non-rejection region is {1..6} (x = 0 rejects)', () => {
    const r = kupiecPOFTest(3, 250, 0.99)
    expect(r.reject).toBe(false)
    expect(r.nonRejectionRegion).toEqual({ min: 1, max: 6 })
    expect(kupiecPOFTest(0, 250, 0.99).reject).toBe(true)
    expect(kupiecPOFTest(6, 250, 0.99).reject).toBe(false)
    expect(kupiecPOFTest(7, 250, 0.99).reject).toBe(true)
  })

  it('direction names which side rejected', () => {
    expect(kupiecPOFTest(7, 250, 0.99).direction).toBe('too-many-breaches')
    expect(kupiecPOFTest(0, 250, 0.99).direction).toBe('too-few-breaches')
    expect(kupiecPOFTest(3, 250, 0.99).direction).toBeNull()
  })

  it('exact binomial rejection probability: size at nominal and power at 2× the rate', () => {
    // P(reject) = 1 − Σ_{x=1..6} Binom(x; 250, p). Values from the exact pmf.
    const size = kupiecRejectionProbability(250, 0.99, 0.01)!
    const power2 = kupiecRejectionProbability(250, 0.99, 0.02)!
    expect(size).toBeGreaterThan(0.09)   // ≈ 0.095: oversized vs the nominal 5%
    expect(size).toBeLessThan(0.10)
    expect(power2).toBeGreaterThan(0.23) // ≈ 0.24: a one-year test cannot
    expect(power2).toBeLessThan(0.25)    //  tell a 1% model from a 2% model
  })

  it('backtestVaR reports the region and the power alongside the verdict', () => {
    const r = backtestVaR(seeded(500), 0.99, 252)
    expect(r.testable).toBe(true)
    expect(r.evaluatedDays).toBe(248)
    expect(r.total).toBe(248)
    expect(r.kupiec.nonRejectionRegion).not.toBeNull()
    expect(r.power).not.toBeNull()
    expect(r.power!.trueBreachRate).toBeCloseTo(0.02, 12)
  })

  it('invalid counts are untestable, not a verdict', () => {
    expect(kupiecPOFTest(11, 10, 0.99).testable).toBe(false)
    expect(kupiecPOFTest(-1, 10, 0.99).testable).toBe(false)
    expect(kupiecPOFTest(1.5, 10, 0.99).testable).toBe(false)
    expect(kupiecPOFTest(1, 10, 1).testable).toBe(false)
  })
})

describe('Q-163 — Christoffersen (1998) independence test', () => {
  const flags = (n: number, on: (i: number) => boolean) => Array.from({ length: n }, (_, i) => on(i))

  it('ten consecutive breaches in 500 days reject independence', () => {
    const r = christoffersenIndependenceTest(flags(500, i => i >= 100 && i < 110))
    expect(r.testable).toBe(true)
    expect(r.reject).toBe(true)
  })

  it('ten evenly spaced breaches do not reject independence', () => {
    const r = christoffersenIndependenceTest(flags(500, i => i % 50 === 25))
    expect(r.testable).toBe(true)
    expect(r.lr!).toBeLessThan(1)
    expect(r.reject).toBe(false)
  })

  it('no breaches, or every day a breach, is untestable (no transitions to compare)', () => {
    expect(christoffersenIndependenceTest(flags(500, () => false)).testable).toBe(false)
    expect(christoffersenIndependenceTest(flags(500, () => true)).testable).toBe(false)
    expect(christoffersenIndependenceTest([true]).testable).toBe(false)
  })
})

describe('Q-163 — named VaR sample gates', () => {
  it('95% → 100, 99% → 250 (F1.20); a level stricter than 99% has no gate on record', () => {
    expect(minObservationsForVaR(0.95)).toBe(100)
    expect(minObservationsForVaR(0.99)).toBe(250)
    expect(minObservationsForVaR(0.975)).toBe(250)
    expect(minObservationsForVaR(0.999)).toBeNull()
    expect(computeVaR(seeded(5000), 0.999)).toBeNull()
  })
})

describe('Q-163 red-team — confidence levels below the lowest gate are refused', () => {
  // Rewrites this package's own earlier pin `minObservationsForVaR(0.90) === 100`:
  // F1.20 gates 95% and 99% only; a 90% (or 1%) level has no gate on record.
  it('0.90 and 0.01 have no gate; computeVaR refuses them (was: 0.01 → 0.00% on a 298-obs "tail")', () => {
    expect(computeVaR(seeded(300), 0.01)).toBeNull()
    expect(computeVaR(seeded(500), 0.90)).toBeNull()
    expect(minObservationsForVaR(0.90)).toBeNull()
    expect(minObservationsForVaR(0.5)).toBeNull()
  })
})

describe('Q-163 M4 — Christoffersen conditional coverage LR_cc = LR_POF + LR_ind, χ²₂', () => {
  // 250-day base window: 247 × +0.1% then −3%, −2.5%, −2% (99% VaR = 2%).
  // 200 test days at +0.1% except −5% on test days 40, 41 and 80. Each −5%
  // exceeds the rolling VaR (2%, 2.5%, 3%) and no +0.1% day does, so the
  // breach flags are known exactly: x = 3, N = 200, transitions
  // n00 = 194, n01 = 2, n10 = 2, n11 = 1.
  const series = [
    ...Array.from({ length: 247 }, () => 0.001), -0.03, -0.025, -0.02,
    ...Array.from({ length: 200 }, (_, k) => (k === 40 || k === 41 || k === 80 ? -0.05 : 0.001)),
  ]
  // Hand-computed (Python, 0·ln0 = 0):
  //   LR_POF = −2[(197 ln .99 + 3 ln .01) − (197 ln .985 + 3 ln .015)]           = 0.4378496777695666
  //   LR_ind = −2[(196 ln(196/199) + 3 ln(3/199))
  //              − (194 ln(194/196) + 2 ln(2/196) + 2 ln(2/3) + 1 ln(1/3))]      = 4.984223100656006
  //   LR_cc  = 5.422072778425573 — between χ²₁ 3.8415 and χ²₂ 5.9915.
  const r = backtestVaR(series, 0.99, 250)

  it('the breach sequence is the constructed one', () => {
    expect(r.evaluatedDays).toBe(200)
    expect(r.breaches).toBe(3)
    expect(r.christoffersen.transitions).toEqual({ n00: 194, n01: 2, n10: 2, n11: 1 })
  })

  it('pins LR_POF, LR_ind and LR_cc to the hand-computed values', () => {
    expect(r.kupiec.lr!).toBeCloseTo(0.4378496777695666, 10)
    expect(r.christoffersen.lr!).toBeCloseTo(4.984223100656006, 10)
    expect(r.conditionalCoverage.lr!).toBeCloseTo(5.422072778425573, 10)
  })

  it('uses the df = 2 critical value 5.9915: independence rejects alone, conditional coverage does not', () => {
    expect(r.christoffersen.reject).toBe(true)
    expect(r.conditionalCoverage.chiSqCrit).toBe(5.9915)
    expect(r.conditionalCoverage.testable).toBe(true)
    expect(r.conditionalCoverage.reject).toBe(false)
  })
})
