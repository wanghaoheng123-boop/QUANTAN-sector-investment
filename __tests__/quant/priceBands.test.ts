import { describe, it, expect } from 'vitest'
import { computeAdaptiveBands } from '@/lib/quant/priceBands'

/** Named estimates. The band maths below is tested on two equal ones, because one is refused (Q-146). */
const est = (...values: (number | null | undefined)[]) => values.map((value, k) => ({ label: `estimate ${k + 1}`, value }))

describe('Adaptive Price Bands', () => {
  // MIGRATION NOTE (Q-146): was "computes valid bands for single anchor", a band around 120.
  it('refuses a single anchor, and names it', () => {
    const result = computeAdaptiveBands({
      currentPrice: 100,
      anchors: est(120),
      annualizedVol: 0.25,
    })
    expect(result).toEqual({
      fairValueMid: null, buyZoneHigh: null, sellZoneLow: null, oppositeSides: null,
      methodology: 'No band: a composite fair value needs at least 2 anchors, and 1 is available (estimate 1).',
    })
  })

  it('uses median of multiple anchors', () => {
    const result = computeAdaptiveBands({
      currentPrice: 100,
      anchors: est(100, 120, 200),
      annualizedVol: 0.20,
    })
    expect(result.fairValueMid).toBe(120) // median of [100, 120, 200]
  })

  it('handles even number of anchors (average of middle two)', () => {
    const result = computeAdaptiveBands({
      currentPrice: 100,
      anchors: est(100, 110, 120, 130),
      annualizedVol: 0.20,
    })
    expect(result.fairValueMid).toBeCloseTo(115, 5) // avg of 110, 120
  })

  it('buy zone < fair value < sell zone always', () => {
    const vols = [0.05, 0.10, 0.20, 0.40, 0.80]
    for (const vol of vols) {
      const result = computeAdaptiveBands({
        currentPrice: 100,
        anchors: est(100, 120, 110),
        annualizedVol: vol,
      })
      expect(result.buyZoneHigh!).toBeLessThan(result.fairValueMid!)
      expect(result.sellZoneLow!).toBeGreaterThan(result.fairValueMid!)
    }
  })

  it('higher vol widens the bands', () => {
    const lowVol = computeAdaptiveBands({
      currentPrice: 100,
      anchors: est(120, 120),
      annualizedVol: 0.10,
    })
    const highVol = computeAdaptiveBands({
      currentPrice: 100,
      anchors: est(120, 120),
      annualizedVol: 0.40,
    })
    // Higher vol should push buy zone lower and sell zone higher
    expect(highVol.buyZoneHigh!).toBeLessThan(lowVol.buyZoneHigh!)
    expect(highVol.sellZoneLow!).toBeGreaterThan(lowVol.sellZoneLow!)
  })

  it('returns nulls for empty anchors', () => {
    const result = computeAdaptiveBands({
      currentPrice: 100,
      anchors: [],
      annualizedVol: 0.20,
    })
    expect(result.fairValueMid).toBeNull()
    expect(result.buyZoneHigh).toBeNull()
    expect(result.sellZoneLow).toBeNull()
  })

  it('filters out null/undefined/invalid anchors', () => {
    const result = computeAdaptiveBands({
      currentPrice: 100,
      anchors: est(null, undefined, -5, 0, 120, 120),
      annualizedVol: 0.20,
    })
    expect(result.fairValueMid).toBe(120)
  })

  it('returns nulls for invalid price', () => {
    const result = computeAdaptiveBands({
      currentPrice: 0,
      anchors: est(120, 120),
      annualizedVol: 0.20,
    })
    expect(result.fairValueMid).toBeNull()
  })

  it('clamps vol to [0.05, 0.80]', () => {
    // Even with extreme vol, bands should be reasonable
    const result = computeAdaptiveBands({
      currentPrice: 100,
      anchors: est(120, 120),
      annualizedVol: 5.0, // will be clamped to 0.80
    })
    expect(result.fairValueMid).toBe(120)
    expect(result.buyZoneHigh!).toBeGreaterThan(0)
    expect(result.sellZoneLow!).toBeLessThan(500)
  })

  /**
   * Methodology string accurately describes the actual margins it produced.
   * Previously the string used `m` and `m + 0.12` as the buy-zone bounds,
   * but the +0.12 was already inside `m` via Math.min(0.12, vol*0.6) —
   * effectively double-counting and giving users an inflated display.
   */
  describe('methodology string honesty (regression)', () => {
    it('reports the actual buy-zone margin used', () => {
      // baseMargin=0.08, vol=0.10 → m = 0.08 + min(0.12, 0.10*0.6) = 0.14
      const r = computeAdaptiveBands({
        currentPrice: 100,
        anchors: est(120, 120),
        annualizedVol: 0.10,
      })
      // Buy zone is 14% below mid: 120 * (1 - 0.14) = 103.2
      expect(r.buyZoneHigh).toBeCloseTo(103.2, 5)
      // Methodology string should mention the 14% buy-zone margin
      expect(r.methodology).toMatch(/14\.0% below fair value/)
    })

    it('reports the dynamic margin range as 8%–20%, not the always-shifted +0.12', () => {
      const r = computeAdaptiveBands({
        currentPrice: 100,
        anchors: est(120, 120),
        annualizedVol: 0.30,
      })
      // The dynamic range mentioned should be the global range (8% min,
      // 20% max), not "today's-margin to today's-margin+12".
      expect(r.methodology).toMatch(/8%–20% range/)
    })
  })
})

// ─── Q-162 accountant gate F1 — no default volatility ────────────────────────
//
// A non-finite `annualizedVol` used to become 0.20 ("missing vol → 0.20
// default") and a band was drawn on it. After Q-162 the only caller never
// passes one, so the default was dead code — and a default left in place
// invites reuse. It is now a refusal: no band, with the reason.
describe('Q-162 F1: a non-finite volatility is refused, never defaulted', () => {
  it.each([NaN, Infinity, -Infinity])('annualizedVol %s → null band with a reason (was a band on a 0.20 default)', (annualizedVol) => {
    const r = computeAdaptiveBands({ currentPrice: 100, anchors: est(120, 120), annualizedVol })
    expect(r.fairValueMid).toBeNull()
    expect(r.buyZoneHigh).toBeNull()
    expect(r.sellZoneLow).toBeNull()
    expect(r.methodology).toBe('No band: the volatility input is not a finite number, and a band is not sized on a default.')
  })

  it('a finite volatility still draws the band exactly as before', () => {
    // m = 0.08 + min(0.12, 0.6 × 0.10) = 0.14 → 120 × 0.86
    expect(computeAdaptiveBands({ currentPrice: 100, anchors: est(120, 120), annualizedVol: 0.1 }).buyZoneHigh).toBeCloseTo(103.2, 10)
  })
})

// ─── Q-176 — estimates on opposite sides of the price are not averaged ───────
describe('Q-176: no composite when one estimate is above the price and another is below it', () => {
  const run = (...values: (number | null)[]) => computeAdaptiveBands({ currentPrice: 100, anchors: est(...values), annualizedVol: 0.2 })
  const REFUSED = { fairValueMid: null, buyZoneHigh: null, sellZoneLow: null }

  it('names which estimate is above and which is below, whichever order they come in', () => {
    const a = run(60, 115)
    expect(a).toMatchObject(REFUSED)
    expect(a.oppositeSides).toBe('the estimates fall on different sides of the price (above: estimate 2; below: estimate 1)')
    expect(a.methodology).toBe('No composite fair value: the estimates fall on different sides of the price (above: estimate 2; below: estimate 1), so they are not averaged.')
    expect(run(115, 60).oppositeSides).toBe('the estimates fall on different sides of the price (above: estimate 1; below: estimate 2)')
    expect(run(60, 115, 130).oppositeSides).toMatch(/above the price: estimate 2, estimate 3; below the price: estimate 1/)
  })

  it('both above, or both below, is a composite with no disagreement', () => {
    expect(run(110, 130)).toMatchObject({ fairValueMid: 120, oppositeSides: null })
    expect(run(60, 90)).toMatchObject({ fairValueMid: 75, oppositeSides: null })
  })

  it('an estimate equal to the price is on neither side', () => {
    expect(run(100, 120)).toMatchObject({ fairValueMid: 110, oppositeSides: null })
    expect(run(80, 100)).toMatchObject({ fairValueMid: 90, oppositeSides: null })
    expect(run(100, 100)).toMatchObject({ fairValueMid: 100, oppositeSides: null })
    expect(run(80, 100, 120)).toMatchObject(REFUSED) // the other two still disagree
  })

  it('the rule is a hard switch: two estimates just either side of the price are refused too', () => {
    expect(run(99.99, 100.01)).toMatchObject(REFUSED)
    expect(run(100.01, 100.02).fairValueMid).toBeCloseTo(100.015, 10)
  })

  it('an unusable estimate takes no side: what is left is one anchor, not a disagreement', () => {
    expect(run(-5, 115)).toMatchObject({ ...REFUSED, oppositeSides: null })
    expect(run(null, 60)).toMatchObject({ ...REFUSED, oppositeSides: null })
  })
})
