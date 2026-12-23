import { describe, it, expect } from 'vitest'
import {
  computeResearchScore, bandPosition, rsiScoreDelta, MIN_OBSERVED_WEIGHT,
} from '@/lib/quant/researchScore'
import type { ResearchScoreInput } from '@/lib/quant/researchScore'

const neutralInput: ResearchScoreInput = {
  trailingPE: null,
  forwardPE: null,
  debtToEquity: null,
  returnOnEquity: null,
  profitMargin: null,
  rsi14: null,
  trendScore: null,
  pctB: null,
  excessVsSpy60d: null,
  bandPosition: null,
}

/**
 * A pillar score asserted PRESENT (Q-162: scores are `number | null`). The
 * ordering comparisons below are only meaningful between observed pillars, so
 * a null now fails here instead of being compared.
 */
function scored(score: number | null): number {
  expect(score).not.toBeNull()
  return score as number
}

/** Every pillar observed, every input in a mid range. */
const fullInput: ResearchScoreInput = {
  trailingPE: 22,
  forwardPE: 20,
  debtToEquity: 1.0,
  returnOnEquity: 0.1,
  profitMargin: 0.1,
  rsi14: 50,
  trendScore: 0,
  pctB: 0.5,
  excessVsSpy60d: 0,
  bandPosition: 0.5,
}

describe('Research Score', () => {
  // MIGRATION NOTE (Q-162, 2026-11-19): this test fed the ALL-NULL input and
  // asserted a total in [0, 100] — i.e. it required a number to exist where no
  // input did. All-null now has no total (see the Q-162 suite). The range
  // property is kept, on an input where a total exists.
  it('returns total between 0 and 100 when every pillar has data', () => {
    const result = computeResearchScore(fullInput)
    expect(result.total).not.toBeNull()
    expect(result.total).toBeGreaterThanOrEqual(0)
    expect(result.total).toBeLessThanOrEqual(100)
  })

  // MIGRATION NOTE (Q-162): was 'all neutral inputs produce score near 50',
  // asserting 40 < total < 60 for the ALL-NULL input — the imputation itself.
  // Absent inputs are not "neutral"; they produce no total.
  it('all-null inputs produce NO total, not a neutral 50', () => {
    const result = computeResearchScore(neutralInput)
    expect(result.total).toBeNull()
    expect(result.observedPillars).toBe(0)
    expect(result.observedWeight).toBe(0)
  })

  it('returns exactly 5 pillars', () => {
    const result = computeResearchScore(neutralInput)
    expect(result.pillars).toHaveLength(5)
  })

  // MIGRATION NOTE (Q-162): the first input was ALL-NULL and the loop asserted
  // every pillar score was in [0, 100] — a number for every pillar with no data.
  // The range check now applies to observed pillars, and the all-null input is
  // asserted to score every pillar null.
  it('each observed pillar score is between 0 and 100; an all-null input scores every pillar null', () => {
    const inputs: ResearchScoreInput[] = [
      { ...neutralInput, forwardPE: 5, returnOnEquity: 0.30, rsi14: 20, excessVsSpy60d: 0.15, bandPosition: 0.1 },
      { ...neutralInput, forwardPE: 50, returnOnEquity: -0.1, rsi14: 85, excessVsSpy60d: -0.20, bandPosition: 0.9 },
    ]
    for (const input of inputs) {
      const result = computeResearchScore(input)
      for (const p of result.pillars) {
        expect(p.score).not.toBeNull()
        expect(p.score).toBeGreaterThanOrEqual(0)
        expect(p.score).toBeLessThanOrEqual(100)
      }
    }
    expect(computeResearchScore(neutralInput).pillars.map((p) => p.score)).toEqual([null, null, null, null, null])
  })

  it('weights description is provided', () => {
    const result = computeResearchScore(neutralInput)
    expect(result.weights).toContain('20%')
    expect(result.weights).toContain('25%')
    expect(result.weights).toContain('15%')
  })

  it('low PE gives higher value score', () => {
    const lowPE = computeResearchScore({ ...neutralInput, forwardPE: 8 })
    const highPE = computeResearchScore({ ...neutralInput, forwardPE: 35 })
    const valueLow = lowPE.pillars[0].score
    const valueHigh = highPE.pillars[0].score
    expect(scored(valueLow)).toBeGreaterThan(scored(valueHigh))
  })

  it('strong ROE and low leverage boost quality', () => {
    const strong = computeResearchScore({
      ...neutralInput,
      returnOnEquity: 0.25,
      debtToEquity: 0.3,
      profitMargin: 0.25,
    })
    const weak = computeResearchScore({
      ...neutralInput,
      returnOnEquity: -0.05,
      debtToEquity: 3.0,
      profitMargin: 0.05,
    })
    expect(scored(strong.pillars[1].score)).toBeGreaterThan(scored(weak.pillars[1].score))
  })

  it('oversold RSI boosts momentum', () => {
    const oversold = computeResearchScore({ ...neutralInput, rsi14: 25 })
    const overbought = computeResearchScore({ ...neutralInput, rsi14: 75 })
    expect(scored(oversold.pillars[2].score)).toBeGreaterThan(scored(overbought.pillars[2].score))
  })

  it('positive relative strength boosts RS pillar', () => {
    const outperform = computeResearchScore({ ...neutralInput, excessVsSpy60d: 0.10 })
    const underperform = computeResearchScore({ ...neutralInput, excessVsSpy60d: -0.10 })
    expect(scored(outperform.pillars[3].score)).toBeGreaterThan(scored(underperform.pillars[3].score))
  })

  it('bullish composite gives high total score', () => {
    const bullish = computeResearchScore({
      trailingPE: 10,
      forwardPE: 8,
      debtToEquity: 0.3,
      returnOnEquity: 0.25,
      profitMargin: 0.25,
      rsi14: 28,
      trendScore: 1,
      pctB: 0.10,
      excessVsSpy60d: 0.12,
      bandPosition: 0.15,
    })
    expect(bullish.total).toBeGreaterThan(70)
  })

  it('bearish composite gives low total score', () => {
    const bearish = computeResearchScore({
      trailingPE: 45,
      forwardPE: 40,
      debtToEquity: 3.0,
      returnOnEquity: -0.05,
      profitMargin: 0.02,
      rsi14: 78,
      trendScore: -1,
      pctB: 0.90,
      excessVsSpy60d: -0.15,
      bandPosition: 0.90,
    })
    expect(bearish.total).toBeLessThan(35)
  })
})

describe('Band Position', () => {
  it('returns 0.15 when price <= buyHigh', () => {
    expect(bandPosition(90, 100, 150, 125)).toBe(0.15)
  })

  it('returns 0.85 when price >= sellLow', () => {
    expect(bandPosition(160, 100, 150, 125)).toBe(0.85)
  })

  it('returns value between 0 and 1 for mid-range price', () => {
    const pos = bandPosition(125, 100, 150, 125)!
    expect(pos).toBeGreaterThan(0)
    expect(pos).toBeLessThan(1)
  })

  it('returns null for invalid inputs', () => {
    expect(bandPosition(100, null, 150, 125)).toBeNull()
    expect(bandPosition(0, 100, 150, 125)).toBeNull()
  })

  // Phase 14 wave 14: interior interpolation is now CONTINUOUS with the
  // [0.15, 0.85] clamps. At the midpoint of the band the position is still
  // 0.5 (by symmetry of the linear map 0.15 + frac × 0.70 at frac = 0.5),
  // but interior points scale relative to the clamped endpoints, not 0/1.
  //
  // Old (buggy) interior: [buyHigh, sellLow] → [0, 1]
  // New interior:         [buyHigh, sellLow] → [0.15, 0.85]
  // Without the fix, price = buyHigh + ε returned ~0 (deeper-than-deep-buy),
  // creating a discontinuous downward jump at the band's lower boundary.
  it('mid-band linear interpolation: at midpoint of band, position = 0.5', () => {
    // buyHigh=100, sellLow=200 → midpoint=150 → 0.15 + 0.5 × 0.70 = 0.5
    expect(bandPosition(150, 100, 200, 175)).toBe(0.5)
  })

  it('mid-band linear interpolation: 25% into the band (continuous semantics)', () => {
    // buyHigh=100, sellLow=200 → 25% in = 125 → 0.15 + 0.25 × 0.70 = 0.325
    expect(bandPosition(125, 100, 200, 150)).toBeCloseTo(0.325, 10)
  })

  it('mid-band linear interpolation: continuous with the lower clamp', () => {
    // A price just above buyHigh should return just above 0.15, NOT just above 0.
    // Catches the prior discontinuity bug.
    const justAbove = bandPosition(100.01, 100, 200, 150)!
    expect(justAbove).toBeGreaterThan(0.15)
    expect(justAbove).toBeLessThan(0.16)
  })

  it('mid-band linear interpolation: continuous with the upper clamp', () => {
    // A price just below sellLow should return just below 0.85, NOT just below 1.
    const justBelow = bandPosition(199.99, 100, 200, 150)!
    expect(justBelow).toBeGreaterThan(0.84)
    expect(justBelow).toBeLessThan(0.85)
  })

  it('returns null for inverted band (buyHigh > sellLow malformed input)', () => {
    // Previously: silently returned a negative-denominator result via the
    // dead `sellLow === buyHigh` branch. Now correctly refused.
    expect(bandPosition(140, 150, 100, 125)).toBeNull()
  })

  it('handles edge case price === buyHigh (clamps to 0.15)', () => {
    expect(bandPosition(100, 100, 200, 150)).toBe(0.15)
  })

  it('handles edge case price === sellLow (clamps to 0.85)', () => {
    expect(bandPosition(200, 100, 200, 150)).toBe(0.85)
  })
})

describe('rsiScoreDelta (F1.11 piecewise-linear)', () => {
  it('returns 0 in the neutral 30..70 band', () => {
    expect(rsiScoreDelta(30).delta).toBe(0)
    expect(rsiScoreDelta(50).delta).toBe(0)
    expect(rsiScoreDelta(70).delta).toBe(0)
  })

  it('caps positive delta at +15 when RSI = 0 (extreme oversold)', () => {
    expect(rsiScoreDelta(0).delta).toBeCloseTo(15, 6)
  })

  it('caps negative delta at -10 when RSI = 100 (extreme overbought)', () => {
    expect(rsiScoreDelta(100).delta).toBeCloseTo(-10, 6)
  })

  it('linearly interpolates in the oversold band: RSI=15 → +7.5', () => {
    expect(rsiScoreDelta(15).delta).toBeCloseTo(7.5, 6)
  })

  it('linearly interpolates in the overbought band: RSI=85 → -5', () => {
    expect(rsiScoreDelta(85).delta).toBeCloseTo(-5, 6)
  })

  it('is continuous at thresholds (no step at RSI=30)', () => {
    const d29 = rsiScoreDelta(29).delta
    const d30 = rsiScoreDelta(30).delta
    const d31 = rsiScoreDelta(31).delta
    // Old step: d30 = +15, d31 = 0 (15-pt jump). New: smooth across boundary.
    expect(Math.abs(d30 - d31)).toBeLessThan(1)
    expect(Math.abs(d29 - d30)).toBeLessThan(1)
  })

  it('is continuous at thresholds (no step at RSI=70)', () => {
    const d69 = rsiScoreDelta(69).delta
    const d70 = rsiScoreDelta(70).delta
    const d71 = rsiScoreDelta(71).delta
    expect(Math.abs(d70 - d71)).toBeLessThan(1)
    expect(Math.abs(d69 - d70)).toBeLessThan(1)
  })

  it('is monotonically non-increasing in RSI', () => {
    let prev = rsiScoreDelta(0).delta
    for (let r = 1; r <= 100; r++) {
      const cur = rsiScoreDelta(r).delta
      expect(cur).toBeLessThanOrEqual(prev + 1e-9)
      prev = cur
    }
  })

  it('clamps RSI inputs out of [0,100] range', () => {
    expect(rsiScoreDelta(-5).delta).toBeCloseTo(15, 6)
    expect(rsiScoreDelta(150).delta).toBeCloseTo(-10, 6)
  })

  it('non-finite RSI yields no contribution', () => {
    expect(rsiScoreDelta(NaN).delta).toBe(0)
    expect(rsiScoreDelta(Infinity).delta).toBe(0)
  })

  it('label reflects band: oversold / overbought / neutral', () => {
    expect(rsiScoreDelta(20).label).toBe('RSI oversold')
    expect(rsiScoreDelta(80).label).toBe('RSI overbought')
    expect(rsiScoreDelta(50).label).toMatch(/^RSI \d+$/)
  })
})

describe('Quality pillar — negative-margin penalty', () => {
  const base: ResearchScoreInput = {
    trailingPE: null,
    forwardPE: null,
    debtToEquity: null,
    returnOnEquity: null,
    profitMargin: null,
    rsi14: null,
    trendScore: null,
    pctB: null,
    excessVsSpy60d: null,
    bandPosition: null,
  }

  it('negative profit margin produces lower quality score than 0% margin', () => {
    const lossy = computeResearchScore({ ...base, profitMargin: -0.30 })
    const breakeven = computeResearchScore({ ...base, profitMargin: 0 })
    // Quality pillar is index 1
    expect(scored(lossy.pillars[1].score)).toBeLessThan(scored(breakeven.pillars[1].score))
  })

  it('healthy margin (>20%) still produces higher quality score than break-even', () => {
    const healthy = computeResearchScore({ ...base, profitMargin: 0.25 })
    const breakeven = computeResearchScore({ ...base, profitMargin: 0 })
    expect(scored(healthy.pillars[1].score)).toBeGreaterThan(scored(breakeven.pillars[1].score))
  })

  it('negative margin detail string mentions the penalty', () => {
    const lossy = computeResearchScore({ ...base, profitMargin: -0.30 })
    expect(lossy.pillars[1].detail).toMatch(/negative margins/i)
  })
})

// ─── Q-162 — fail closed: no imputed pillar, no total on too little data ─────
//
// Before Q-162 every missing input was scored "neutral 50" and a 0–100 total
// was always rendered: all ten inputs null gave 50, an ETF (no P/E, no quality
// fields, no band — normal for Yahoo ETF summaries) gave 54.5 with three of five
// pillars imputed, and a loss-maker's negative P/E was labelled "unavailable"
// and scored 50. I2: missing data displays as MISSING.

/** One input set per pillar, each in a range where that pillar has a definite score. */
const PILLAR_INPUTS = {
  value: { forwardPE: 15 } as Partial<ResearchScoreInput>, // 70 (12 ≤ P/E < 18)
  quality: { returnOnEquity: 0.1 } as Partial<ResearchScoreInput>, // 50 + 10 = 60
  momentum: { rsi14: 50 } as Partial<ResearchScoreInput>, // 50 (RSI inside 30..70)
  rs: { excessVsSpy60d: 0.01 } as Partial<ResearchScoreInput>, // 50 + 1.2 = 51.2
  band: { bandPosition: 0.5 } as Partial<ResearchScoreInput>, // 100 − 50 = 50
}
type PillarKey = keyof typeof PILLAR_INPUTS
const PILLAR_KEYS: PillarKey[] = ['value', 'quality', 'momentum', 'rs', 'band']
/** The declared weights in percent, restated here independently of the implementation. */
const DECLARED_PCT: Record<PillarKey, number> = { value: 20, quality: 25, momentum: 20, rs: 20, band: 15 }
const PILLAR_SCORE: Record<PillarKey, number> = { value: 70, quality: 60, momentum: 50, rs: 51.2, band: 50 }

function observing(keys: PillarKey[]): ResearchScoreInput {
  return keys.reduce<ResearchScoreInput>((acc, k) => ({ ...acc, ...PILLAR_INPUTS[k] }), { ...neutralInput })
}

describe('Q-162 acceptance — the Research Score fails closed', () => {
  it('A1: all ten inputs null → total null, with a reason naming every pillar (was 50)', () => {
    const r = computeResearchScore(neutralInput)
    expect(r.total).toBeNull()
    expect(r.observedPillars).toBe(0)
    expect(r.observedWeight).toBe(0)
    expect(r.totalUnavailableReason).not.toBeNull()
    for (const p of r.pillars) {
      expect(p.score).toBeNull()
      expect(p.state).toBe('missing')
      expect(r.totalUnavailableReason).toContain(p.name)
    }
  })

  it('A2: ETF-like input (no fundamentals, no band) → observedWeight 0.40 and no total (was 54.48)', () => {
    const etf: ResearchScoreInput = { ...neutralInput, rsi14: 55, trendScore: 1, pctB: 0.6, excessVsSpy60d: 0.02 }
    const r = computeResearchScore(etf)
    expect(r.observedPillars).toBe(2)
    expect(r.observedWeight).toBe(0.4)
    expect(r.total).toBeNull()
    // Accountant gate (iii): "have a score", not "have data" — a not-meaningful pillar has data and no score.
    expect(r.totalUnavailableReason).toMatch(/2 of 5 pillars have a score, carrying 40% of the declared weight; a total needs at least 60%/)
    expect(r.totalUnavailableReason).toContain('Value (multiples heuristic): no data')
    expect(r.totalUnavailableReason).toContain('Quality / balance sheet: no data')
    expect(r.totalUnavailableReason).toContain('Valuation band fit: no data')
    // The observed pillars are still scored and shown; only the blend is refused.
    expect(r.pillars[2].score).toBe(70) // momentum 50 + 0 (RSI 55) + 20 (trend 1); %B 0.6 no adjustment
    expect(r.pillars[3].score).toBeCloseTo(52.4, 10) // 50 + 0.02 × 120
  })

  it('A3: forward P/E −8 → negative-earnings state, score null, never "unavailable" (was 50, "P/E unavailable")', () => {
    const r = computeResearchScore({ ...fullInput, forwardPE: -8, trailingPE: -5 })
    const v = r.pillars[0]
    expect(v.score).toBeNull()
    expect(v.state).toBe('not_meaningful')
    // Accountant gate (i): a negative FORWARD P/E is a consensus estimate, not reported earnings.
    expect(v.detail).toMatch(/Negative forward EPS estimate — P\/E not meaningful/)
    const everyString = [r.totalUnavailableReason ?? '', r.weights, r.benchmarkNote, ...r.rubricLines, ...r.pillars.map((p) => p.detail)]
    expect(everyString.join('\n')).not.toMatch(/unavailable/i)
    // Excluded from the total, not scored 50 into it: the total is the other four, rescaled.
    expect(r.observedPillars).toBe(4)
    expect(r.observedWeight).toBe(0.8)
    const [, q, m, rs, b] = r.pillars
    expect(r.total).toBeCloseTo((q.score! * 25 + m.score! * 20 + rs.score! * 20 + b.score! * 15) / 80, 10)
  })

  it('A3b: a negative forward P/E is not replaced by a positive trailing one, and the detail says so', () => {
    const v = computeResearchScore({ ...neutralInput, forwardPE: -8, trailingPE: 15 }).pillars[0]
    expect(v.score).toBeNull()
    expect(v.state).toBe('not_meaningful')
    expect(v.detail).not.toMatch(/-8/) // Q-177: no negative multiple is printed
    expect(v.detail).toMatch(/trailing P\/E \(15\.0\) is not substituted/)
  })

  it('A3c: a negative trailing P/E with no forward one is the same negative-earnings state', () => {
    const v = computeResearchScore({ ...neutralInput, forwardPE: null, trailingPE: -5 }).pillars[0]
    expect(v.score).toBeNull()
    expect(v.state).toBe('not_meaningful')
    expect(v.detail).toBe('Negative trailing earnings — P/E not meaningful; value pillar not scored.')
  })

  it('A3d: a MISSING P/E is a different state from a negative one', () => {
    const v = computeResearchScore(neutralInput).pillars[0]
    expect(v.state).toBe('missing')
    expect(v.detail).not.toMatch(/not meaningful|negative/i)
  })

  it('A4: all-null momentum says "No momentum inputs", never "Neutral"', () => {
    const m = computeResearchScore({ ...fullInput, rsi14: null, trendScore: null, pctB: null }).pillars[2]
    expect(m.score).toBeNull()
    expect(m.state).toBe('missing')
    expect(m.detail).toMatch(/No momentum inputs/)
    expect(m.detail).not.toMatch(/neutral/i)
  })

  it('A4b: an OBSERVED input that moves no rule is still scored — null is decided by presence, not by a rule firing', () => {
    // %B 0.5, ROE 5%, margin 10% and D/E 1.0 each adjust nothing, yet they were observed.
    const m = computeResearchScore({ ...neutralInput, pctB: 0.5 }).pillars[2]
    expect(m.score).toBe(50)
    expect(m.state).toBe('observed')
    expect(m.detail).not.toMatch(/No momentum inputs|neutral/i)
    const q = computeResearchScore({ ...neutralInput, returnOnEquity: 0.05, profitMargin: 0.1, debtToEquity: 1 }).pillars[1]
    expect(q.score).toBe(50)
    expect(q.state).toBe('observed')
    expect(q.detail).not.toMatch(/No quality inputs/)
  })

  it('A4c: a partly observed pillar names the inputs it did not have', () => {
    const q = computeResearchScore({ ...neutralInput, returnOnEquity: 0.2 }).pillars[1]
    expect(q.score).toBe(70)
    expect(q.detail).toBe('strong ROE · not reported: profit margin, debt/equity')
    const m = computeResearchScore({ ...neutralInput, rsi14: 50 }).pillars[2]
    expect(m.detail).toBe('RSI 50 · not reported: trend, %B')
  })

  it('A4d: non-finite inputs count as absent', () => {
    const r = computeResearchScore({ ...neutralInput, rsi14: NaN, trendScore: Infinity, pctB: NaN, excessVsSpy60d: NaN, forwardPE: NaN })
    expect(r.pillars[0].score).toBeNull()
    expect(r.pillars[2].score).toBeNull()
    expect(r.pillars[3].score).toBeNull()
    expect(r.total).toBeNull()
  })

  it('A5: the weights text says the weights are heuristic and not backtested', () => {
    const r = computeResearchScore(fullInput)
    expect(r.weights).toMatch(/heuristic/)
    expect(r.weights).toMatch(/not backtested/)
    expect(r.weights).toContain('20% value · 25% quality · 20% momentum · 20% vs SPY · 15% band position')
  })

  it('A5b: the "Above ~65" reading guide does not apply when there is no total', () => {
    const none = computeResearchScore(neutralInput)
    expect(none.rubricLines.join('\n')).not.toMatch(/~65|~40|~50/)
    // It is the owner's line to keep or drop; it is left in place when a total exists.
    expect(computeResearchScore(fullInput).rubricLines.join('\n')).toMatch(/Above ~65/)
  })

  it('A5c: a rescaled total says how many pillars it is based on; a full one does not', () => {
    const partial = computeResearchScore({ ...fullInput, bandPosition: null })
    expect(partial.total).not.toBeNull()
    expect(partial.observedPillars).toBe(4)
    expect(partial.observedWeight).toBe(0.85)
    expect(partial.rubricLines.join('\n')).toMatch(/4 of 5 pillars \(85% of the declared weight\)/)
    expect(computeResearchScore(fullInput).rubricLines.join('\n')).not.toMatch(/of 5 pillars/)
  })

  it('the floor is 60% of the declared weight', () => {
    expect(MIN_OBSERVED_WEIGHT).toBe(0.6)
    expect(computeResearchScore(neutralInput).minObservedWeight).toBe(0.6)
  })

  it('enumerates all 32 observed-pillar subsets: a total exists iff the observed weight is ≥ 60%, rescaled over it', () => {
    let withTotal = 0
    for (let mask = 0; mask < 32; mask++) {
      const on = PILLAR_KEYS.filter((_, k) => (mask & (1 << k)) !== 0)
      const pct = on.reduce((s, k) => s + DECLARED_PCT[k], 0)
      const r = computeResearchScore(observing(on))
      expect(r.observedPillars).toBe(on.length)
      expect(r.observedWeight).toBeCloseTo(pct / 100, 12)
      PILLAR_KEYS.forEach((k, idx) => {
        if (on.includes(k)) expect(r.pillars[idx].score).toBeCloseTo(PILLAR_SCORE[k], 10)
        else expect(r.pillars[idx].score).toBeNull()
      })
      if (pct >= 60) {
        withTotal++
        const expected = on.reduce((s, k) => s + PILLAR_SCORE[k] * DECLARED_PCT[k], 0) / pct
        expect(r.total).toBeCloseTo(expected, 10)
        expect(r.totalUnavailableReason).toBeNull()
      } else {
        expect(r.total).toBeNull()
        expect(r.totalUnavailableReason).toContain(`carrying ${pct}% of the declared weight`)
      }
    }
    // 1 full set + 5 four-pillar sets + 7 of the 10 three-pillar sets; no pair reaches 60%.
    expect(withTotal).toBe(13)
  })

  it('names the boundary members: exactly 60% passes and is REPORTED as exactly 0.6; 55% does not', () => {
    // A float sum would report 0.2 + 0.2 + 0.2 = 0.6000000000000001 here. (For
    // the >= DECISION alone a float sum is currently equivalent — measured: no
    // 60% subset of these weights rounds below 0.6 in any order — so this pins
    // the reported value, not a flipped decision.)
    const vmr = computeResearchScore(observing(['value', 'momentum', 'rs']))
    expect(vmr.observedWeight).toBe(0.6)
    expect(vmr.total).toBeCloseTo((70 * 20 + 50 * 20 + 51.2 * 20) / 60, 10)
    const qrb = computeResearchScore(observing(['quality', 'rs', 'band']))
    expect(qrb.observedWeight).toBe(0.6)
    expect(qrb.total).toBeCloseTo((60 * 25 + 51.2 * 20 + 50 * 15) / 60, 10)
    const vmb = computeResearchScore(observing(['value', 'momentum', 'band']))
    expect(vmb.observedWeight).toBe(0.55)
    expect(vmb.total).toBeNull()
    const pair = computeResearchScore(observing(['quality', 'value']))
    expect(pair.observedWeight).toBe(0.45)
    expect(pair.total).toBeNull()
  })
})

// ─── Q-162 accountant gate — label refinements (i)–(iii) ─────────────────────
describe('Q-162 accountant gate: the value pillar names its basis; a P/E of 0 is invalid, not "zero earnings"', () => {
  it('(i) a scored P/E names its basis, forward or trailing', () => {
    expect(computeResearchScore({ ...neutralInput, forwardPE: 15 }).pillars[0].detail).toBe('Moderate multiple (forward P/E 15.0).')
    expect(computeResearchScore({ ...neutralInput, trailingPE: 10 }).pillars[0].detail)
      .toBe('Low multiple vs. broad market heuristic (trailing P/E 10.0).')
  })

  it('(i) a positive forward P/E over negative trailing earnings says what it scored on', () => {
    const v = computeResearchScore({ ...neutralInput, forwardPE: 15, trailingPE: -5 }).pillars[0]
    expect(v.score).toBe(70)
    expect(v.state).toBe('observed')
    expect(v.detail).toBe('Moderate multiple (forward P/E 15.0). Trailing earnings negative; scored on the forward estimate.')
  })

  it('(i) a negative forward P/E is a negative EPS ESTIMATE, a negative trailing one is negative earnings', () => {
    expect(computeResearchScore({ ...neutralInput, forwardPE: -8 }).pillars[0].detail)
      .toBe('Negative forward EPS estimate — P/E not meaningful; value pillar not scored.')
    expect(computeResearchScore({ ...neutralInput, trailingPE: -5 }).pillars[0].detail)
      .toBe('Negative trailing earnings — P/E not meaningful; value pillar not scored.')
  })

  it('(ii) a P/E of exactly 0 is an invalid vendor value — treated as missing, not as "zero earnings"', () => {
    const fwd0 = computeResearchScore({ ...neutralInput, forwardPE: 0 }).pillars[0]
    expect(fwd0.score).toBeNull()
    expect(fwd0.state).toBe('missing')
    expect(fwd0.detail).toBe('No usable P/E: a forward P/E of 0 is not a valid multiple (zero earnings leave P/E undefined) — value pillar not scored.')
    expect(computeResearchScore({ ...neutralInput, forwardPE: 0, trailingPE: 0 }).pillars[0].detail)
      .toBe('No usable P/E: a forward and trailing P/E of 0 is not a valid multiple (zero earnings leave P/E undefined) — value pillar not scored.')
    // Missing means the trailing P/E is used, exactly as when the forward one is absent.
    const fallback = computeResearchScore({ ...neutralInput, forwardPE: 0, trailingPE: 15 }).pillars[0]
    expect(fallback.score).toBe(70)
    expect(fallback.state).toBe('observed')
    expect(fallback.detail).toBe('Moderate multiple (trailing P/E 15.0). The forward P/E of 0 is not a valid multiple and is ignored.')
  })

  it('(iii) the rubric describes a pillar with no score as either no data or a value the rubric cannot score', () => {
    const withTotal = computeResearchScore({ ...fullInput, forwardPE: -8 })
    expect(withTotal.total).not.toBeNull()
    expect(withTotal.rubricLines[0]).toMatch(/A pillar with no score — no data, or a value the rubric cannot score such as a negative P\/E — is left out/)
    expect(withTotal.rubricLines.join('\n')).not.toMatch(/without data/)
    const none = computeResearchScore(neutralInput)
    expect(none.rubricLines[0]).toMatch(/A pillar with no score \(no data, or a value the rubric cannot score\) is never filled in with 50/)
    expect(none.rubricLines.join('\n')).not.toMatch(/without data/)
  })
})
