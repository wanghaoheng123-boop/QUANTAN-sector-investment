import { describe, it, expect } from 'vitest'
import {
  correlationMatrix,
  herfindahlIndex,
  sectorExposure,
  diversificationRatio,
} from '@/lib/portfolio/diversification'

/**
 * Phase 13 S2 audit regressions for lib/portfolio/diversification.ts.
 *
 * Q (Quant) findings under test:
 *   - pearsonCorr now adapts the SSOT primitive; backward-compat for
 *     the existing `return 0` convention on degenerate inputs.
 *   - diversificationRatio no longer fail-OPENs on missing data
 *     (Math.min(...lengths)=0 used to silently return ratio=1).
 *     New contract returns { ratio, observations, warnings }.
 *
 * Citation: Choueifaty & Coignard (2008) — diversification ratio.
 */

function ones(n: number): number[] {
  return Array.from({ length: n }, () => 0.01)
}

function alternating(n: number, base = 0.01): number[] {
  return Array.from({ length: n }, (_, i) => (i % 2 === 0 ? base : -base))
}

describe('correlationMatrix', () => {
  /**
   * Q-163 rewrite (was: "returns identity matrix for single-asset (n=1)
   * safely", which pinned matrix [[0]] and avgPairwiseCorr 0). A
   * correlation matrix's diagonal is 1, never 0; a constant series has no
   * correlation at all (null); and with no pairs there is no average.
   */
  it('single asset: diagonal 1 when measurable, null when constant; no pairwise average', () => {
    const constant = correlationMatrix({ AAPL: ones(30) }, 30)
    expect(constant.tickers).toEqual(['AAPL'])
    expect(constant.matrix).toEqual([[null]])
    expect(constant.avgPairwiseCorr).toBeNull()
    const measurable = correlationMatrix({ AAPL: alternating(30) }, 30)
    expect(measurable.matrix).toEqual([[1]])
    expect(measurable.avgPairwiseCorr).toBeNull()
    expect(measurable.maxCorr).toBeNull()
  })

  it('full-correlation matrix has all diagonals = 1', () => {
    const r1 = Array.from({ length: 60 }, (_, i) => i * 0.001)
    const r2 = r1.slice()  // perfectly correlated
    const m = correlationMatrix({ AAPL: r1, MSFT: r2 }, 60)
    expect(m.matrix[0][0]).toBe(1)
    expect(m.matrix[1][1]).toBe(1)
    expect(m.matrix[0][1]).toBeCloseTo(1, 5)
    expect(m.matrix[1][0]).toBeCloseTo(1, 5)
    expect(m.avgPairwiseCorr).toBeCloseTo(1, 5)
  })

  it('finds max and min correlations correctly across triplet', () => {
    const a = Array.from({ length: 60 }, (_, i) => i * 0.001)
    const b = a.slice() // corr(a,b)=1
    const c = a.map(x => -x) // corr(a,c)=-1
    const m = correlationMatrix({ A: a, B: b, C: c }, 60)
    expect(m.maxCorr!.corr).toBeCloseTo(1, 5)
    expect(m.minCorr!.corr).toBeCloseTo(-1, 5)
  })
})

describe('herfindahlIndex', () => {
  it('returns concentrated for single 100% weight (HHI=1)', () => {
    const r = herfindahlIndex({ AAPL: 1.0 })
    expect(r.hhi).toBe(1)
    expect(r.interpretation).toBe('concentrated')
    expect(r.effectiveN).toBe(1)
  })

  it('returns diversified for 5 equal weights (HHI=0.2, normalized=0)', () => {
    const r = herfindahlIndex({ A: 0.2, B: 0.2, C: 0.2, D: 0.2, E: 0.2 })
    expect(r.hhi).toBeCloseTo(0.2, 6)
    expect(r.normalizedHHI).toBeCloseTo(0, 6)
    expect(r.effectiveN).toBeCloseTo(5, 6)
    expect(r.interpretation).toBe('diversified')
  })

  it('returns moderate at concentrated-but-not-extreme weights', () => {
    // 40/30/20/10 → HHI = 0.30, normalized ≈ 0.067 — diversified band
    const r = herfindahlIndex({ A: 0.4, B: 0.3, C: 0.2, D: 0.1 })
    expect(r.hhi).toBeCloseTo(0.30, 4)
  })

  it('filters zero weights from the count', () => {
    const r = herfindahlIndex({ A: 0.5, B: 0.5, ZERO: 0 })
    expect(r.effectiveN).toBeCloseTo(2, 6)
  })
})

describe('sectorExposure', () => {
  it('aggregates weights by sector', () => {
    const w = { AAPL: 0.3, MSFT: 0.2, XOM: 0.5 }
    const s = { AAPL: 'Tech', MSFT: 'Tech', XOM: 'Energy' }
    const exp = sectorExposure(w, s)
    const tech = exp.find(e => e.sector === 'Tech')!
    const energy = exp.find(e => e.sector === 'Energy')!
    expect(tech.weight).toBeCloseTo(0.5, 6)
    expect(energy.weight).toBeCloseTo(0.5, 6)
    expect(tech.tickers.sort()).toEqual(['AAPL', 'MSFT'])
  })

  it('sorts by weight descending', () => {
    const w = { AAPL: 0.2, XOM: 0.6, JPM: 0.2 }
    const s = { AAPL: 'Tech', XOM: 'Energy', JPM: 'Financials' }
    const exp = sectorExposure(w, s)
    expect(exp[0].sector).toBe('Energy')
    expect(exp[0].weight).toBeCloseTo(0.6, 6)
  })

  it('groups unknown sectors as "Unknown"', () => {
    const exp = sectorExposure({ FOO: 1.0 }, {})
    expect(exp[0].sector).toBe('Unknown')
  })
})

describe('diversificationRatio — Phase 13 S2 fail-closed contract', () => {
  // Q-163 rewrite (was: "empty portfolio → ratio=1, warning,
  // observations=0", which pinned ratio 1). DR of an empty book is
  // undefined, not 1 — a 1 reads as "measured: no diversification".
  it('empty portfolio → ratio null with a reason, observations=0', () => {
    const r = diversificationRatio({}, {})
    expect(r.ratio).toBeNull()
    expect(r.observations).toBe(0)
    expect(r.reason).toMatch(/Empty portfolio/)
    expect(r.warnings[0]).toMatch(/Empty portfolio/)
  })

  // Q-163 rewrite (was: "single-asset portfolio → ratio=1,
  // definitionally-1 warning" on a CONSTANT series, ratio toBe(1)). DR = 1
  // for one asset only when that asset has a volatility; a constant series
  // has none, so its DR is 0/0. Both halves are now pinned.
  it('single-asset portfolio → ratio 1 when its vol is measurable, null when constant', () => {
    const r = diversificationRatio({ A: alternating(60) }, { A: 1.0 })
    expect(r.ratio).not.toBeNull()
    expect(Math.abs(r.ratio! - 1)).toBeLessThan(1e-12)
    expect(r.warnings[0]).toMatch(/Single-asset/)
    const flat = diversificationRatio({ A: ones(60) }, { A: 1.0 })
    expect(flat.ratio).toBeNull()
    expect(flat.reason).toMatch(/volatility/i)
  })

  it('two perfectly-correlated assets → ratio ≈ 1', () => {
    const series = Array.from({ length: 60 }, (_, i) => i * 0.0001)
    const r = diversificationRatio({ A: series, B: series.slice() }, { A: 0.5, B: 0.5 })
    expect(r.ratio).toBeCloseTo(1, 1)
    expect(r.warnings).toEqual([])
  })

  it('two imperfectly anti-correlated assets → ratio > 1 (diversification benefit)', () => {
    // Perfect anti-correlation with equal weights makes portfolio variance
    // exactly 0 (perfect hedge), so DR is undefined (∞). Use an imperfect
    // hedge so portfolio vol > 0 and the diversification benefit is finite.
    const up = Array.from({ length: 60 }, (_, i) => Math.sin(i * 0.3) * 0.02)
    const partialDown = up.map((x, i) => -x + Math.cos(i * 0.5) * 0.003)
    const r = diversificationRatio({ A: up, B: partialDown }, { A: 0.5, B: 0.5 })
    expect(r.ratio).toBeGreaterThan(1)
    expect(r.warnings).toEqual([])
  })

  // Q-163 rewrite (was: "two perfectly anti-correlated assets → ratio=1
  // (portfolio vol degenerate)", ratio toBe(1)). A perfect hedge has zero
  // portfolio vol, so DR → ∞; reporting 1 ("no diversification") is the
  // opposite of the truth. Undefined is reported as undefined.
  it('two perfectly anti-correlated assets → ratio null (portfolio vol is zero; DR unbounded)', () => {
    const up = Array.from({ length: 60 }, (_, i) => 0.01 + Math.sin(i) * 0.005)
    const down = up.map(x => -x)
    const r = diversificationRatio({ A: up, B: down }, { A: 0.5, B: 0.5 })
    expect(r.ratio).toBeNull()
    expect(r.reason).toMatch(/portfolio variance/i)
  })

  /**
   * Regression: prior implementation used Math.min(...lengths). If even
   * one ticker had zero history in the lookback, min=0 → return 1 with
   * no signal that the computation was degraded.
   */
  // Q-163 rewrite (was: "one missing-data ticker → warning + computed
  // result", asserting only that a warning named B). Portfolio vol cannot
  // be computed without B's returns, and dropping B silently re-weights the
  // book; the ratio is now refused and the refusal names B.
  it('one missing-data ticker → ratio null, and the reason names it', () => {
    const series = alternating(60)
    const r = diversificationRatio(
      { A: series, B: [] },
      { A: 0.5, B: 0.5 },
    )
    expect(r.ratio).toBeNull()
    expect(r.reason).toMatch(/\bB\b/)
    expect(r.warnings.some(w => /\bB\b/.test(w))).toBe(true)
  })

  // Q-163 rewrite (was: "all tickers short on data → warning + ratio=1",
  // ratio toBe(1)). Two and one observations measure nothing.
  it('all tickers short on data → ratio null with a reason', () => {
    const r = diversificationRatio(
      { A: [0.01, 0.02], B: [0.01] },
      { A: 0.5, B: 0.5 },
    )
    expect(r.warnings.length).toBeGreaterThan(0)
    expect(r.ratio).toBeNull()
    expect(r.reason).toMatch(/observations/)
  })
})

// ─── Q-163 WP-C acceptance ───────────────────────────────────────────────────
//
// Fixtures reuse the Q-161 diagnosis demo's generator (mulberry32 seeded at
// 42 + Box–Muller). Each TEST below failed on origin/main 91285d9 except the
// 'DR ≥ 1 for every long-only book' property, a guard that also held before.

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

describe('Q-163 WP-C — diversificationRatio uses ONE window and ONE Σ (Choueifaty & Coignard 2008)', () => {
  const base = DEMO.base200
  const B = base.slice(-60).map(v => v * 2)

  it('B = 2·A over the same last 60 days → DR = 1 within 1e-9 (today 2.110036, no warning)', () => {
    const r = diversificationRatio({ A: base, B }, { A: 0.5, B: 0.5 }, 60)
    expect(r.ratio).not.toBeNull()
    expect(Math.abs(r.ratio! - 1)).toBeLessThan(1e-9)
    expect(r.observations).toBe(60)
  })

  it('lookback longer than B (100 vs 60) shrinks the common window to 60 and says so', () => {
    const r = diversificationRatio({ A: base, B }, { A: 0.5, B: 0.5 }, 100)
    expect(Math.abs(r.ratio! - 1)).toBeLessThan(1e-9)
    expect(r.observations).toBe(60)
    expect(r.warnings.some(w => /tail-aligned/.test(w))).toBe(true)
  })

  it('DR ≥ 1 for every long-only book (σ_p ≤ Σ wᵢσᵢ, triangle inequality)', () => {
    const w = mulberry32(7)
    for (let k = 0; k < 50; k++) {
      const series = { X: seeded(80, 100 + k), Y: seeded(80, 200 + k), Z: seeded(80, 300 + k) }
      const weights = { X: w() + 0.01, Y: w() + 0.01, Z: w() + 0.01 }
      const r = diversificationRatio(series, weights, 80)
      expect(r.ratio).not.toBeNull()
      expect(r.ratio!).toBeGreaterThanOrEqual(1 - 1e-12)
    }
  })

  it('a short position is refused, not silently dropped (today: filtered out)', () => {
    const r = diversificationRatio({ A: seeded(60, 1), B: seeded(60, 2) }, { A: 0.7, B: -0.3 }, 60)
    expect(r.ratio).toBeNull()
    expect(r.reason).toMatch(/short/i)
  })
})

describe('Q-163 WP-C — herfindahlIndex normalises and does not drop shorts', () => {
  it('{a:.25, b:.25} → effectiveN === 2 on gross-normalised weights (today 8, "diversified")', () => {
    const r = herfindahlIndex({ a: 0.25, b: 0.25 })
    expect(r.effectiveN).toBe(2)
    expect(r.hhi).toBe(0.5)
    expect(r.grossExposure).toBe(0.5)
    expect(r.warnings.some(w => /gross exposure/.test(w))).toBe(true)
  })

  it('{} is not "concentrated" — concentration of nothing is undefined (today: "concentrated", effectiveN 1)', () => {
    const r = herfindahlIndex({})
    expect(r.interpretation).not.toBe('concentrated')
    expect(r.interpretation).toBeNull()
    expect(r.effectiveN).toBeNull()
    expect(r.hhi).toBeNull()
  })

  it('shorts are counted by magnitude and reported as gross / net (today: dropped, effectiveN 2)', () => {
    const r = herfindahlIndex({ a: 0.5, b: -0.5, c: 0.5 })
    expect(r.positions).toBe(3)
    expect(r.effectiveN).toBeCloseTo(3, 12)
    expect(r.grossExposure).toBeCloseTo(1.5, 12)
    expect(r.netExposure).toBeCloseTo(0.5, 12)
    expect(r.warnings.some(w => /short/.test(w) && /\bb\b/.test(w))).toBe(true)
  })

  it('a non-finite weight is refused', () => {
    const r = herfindahlIndex({ a: 0.5, b: Number.NaN })
    expect(r.hhi).toBeNull()
    expect(r.warnings.some(w => /\bb\b/.test(w))).toBe(true)
  })
})

describe('Q-163 WP-C — correlationMatrix: null cells, relative variance tolerance, minimum overlap', () => {
  const A = DEMO.base200

  it('a constant non-zero series gives a NULL cell (today −4.1e-17, i.e. "uncorrelated")', () => {
    const m = correlationMatrix({ A: A.slice(-60), C: Array(60).fill(0.001) }, 60)
    expect(m.matrix[0][1]).toBeNull()
    expect(m.matrix[1][0]).toBeNull()
    expect(m.matrix[1][1]).toBeNull()
    expect(m.matrix[0][0]).toBe(1)
    expect(m.avgPairwiseCorr).toBeNull()
    expect(m.warnings.some(w => /\bC\b/.test(w))).toBe(true)
  })

  it('an all-zero series gives a NULL cell (today 0)', () => {
    const m = correlationMatrix({ A: A.slice(-60), Z: Array(60).fill(0) }, 60)
    expect(m.matrix[0][1]).toBeNull()
  })

  it('below the named minimum overlap every cell is null (today: ρ on 10 points)', () => {
    const m = correlationMatrix({ A: seeded(10, 1), B: seeded(10, 2) }, 60)
    expect(m.matrix[0][1]).toBeNull()
    expect(m.warnings.some(w => /minimum/.test(w))).toBe(true)
  })

  it('all cells come from ONE common window, reported as observations', () => {
    const m = correlationMatrix({ A: seeded(200, 1), B: seeded(80, 2), C: seeded(200, 3) }, 120)
    expect(m.observations).toBe(80)
    expect(m.warnings.some(w => /tail-aligned/.test(w))).toBe(true)
  })
})

// ─── Q-163 red-team fixes ────────────────────────────────────────────────────
// Each test below failed on 950fc13.

describe('Q-163 red-team — non-finite and dead series do not read as measured', () => {
  it('a series containing NaN or ±Infinity has a null diagonal and null cells (was diagonal 1)', () => {
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      const poisoned = seeded(60, 3)
      poisoned[10] = bad
      const m = correlationMatrix({ A: seeded(60, 1), X: poisoned }, 60)
      expect(m.matrix[1][1]).toBeNull()
      expect(m.matrix[0][1]).toBeNull()
      expect(m.matrix[0][0]).toBe(1)
      expect(m.warnings.some(w => /\bX\b/.test(w) && /non-finite/.test(w))).toBe(true)
    }
  })

  it('a held position with zero variance (dead / forward-filled feed) refuses the DR and names it (was 1.0000000000000002, no warning)', () => {
    const r = diversificationRatio({ A: seeded(60, 1), DEAD: Array(60).fill(0.0004) }, { A: 0.5, DEAD: 0.5 }, 60)
    expect(r.ratio).toBeNull()
    expect(r.reason).toMatch(/\bDEAD\b/)
  })
})
