/**
 * Q-175 — debt/equity arrives in PERCENT and the rubric reads a RATIO.
 *
 * yahoo-finance2 `financialData.debtToEquity` is total debt / total equity x 100.
 * Production values for four large issuers ranged from about 38 to 457 (backlog
 * Q-175 `notes_2026_11_29`, measured by the Q-162 red-team; the records live on
 * PR #258). The quality rubric's thresholds are ratios (`de < 0.5` low leverage,
 * `de > 2` high), so the raw value put almost every company with any debt over 2
 * and took the -15 penalty.
 *
 * Fixed at the payload boundary, once, by a named constant, and CHECKED there
 * against the balance sheet when the inputs exist (red-team R1): a vendor that
 * ever sends a ratio would otherwise be divided again and score every name as
 * low leverage. A negative value (negative book equity) is not a leverage
 * measurement, and ROE on a negative denominator is not a return (R2).
 */
import { describe, expect, it } from 'vitest'
import {
  DE_UNIT_AGREEMENT_MAX_FACTOR,
  YAHOO_DEBT_TO_EQUITY_PERCENT_SCALE,
  buildFundamentalsPayload,
  debtToEquityRatioFromYahoo,
  reconcileDebtToEquity,
} from '@/lib/quant/buildFundamentalsPayload'
import { computeResearchScore, type ResearchScoreInput } from '@/lib/quant/researchScore'

const NULLS: ResearchScoreInput = {
  trailingPE: null, forwardPE: null, debtToEquity: null, returnOnEquity: null,
  profitMargin: null, rsi14: null, trendScore: null, pctB: null,
  excessVsSpy60d: null, bandPosition: null,
}
const Q = { wacc: 0.09, terminalGrowth: 0.025, gBear: 0.02, gBase: 0.06, gBull: 0.1 }
const quality = (i: Partial<ResearchScoreInput>) => computeResearchScore({ ...NULLS, ...i }).pillars[1]

describe('the payload boundary converts Yahoo percent to a ratio, once', () => {
  it('the scale is 100 and the converter divides by it', () => {
    expect(YAHOO_DEBT_TO_EQUITY_PERCENT_SCALE).toBe(100)
    expect(debtToEquityRatioFromYahoo(84.5)).toBeCloseTo(0.845, 10)
    expect(debtToEquityRatioFromYahoo(0)).toBe(0)
    expect(debtToEquityRatioFromYahoo(null)).toBeNull()
    expect(debtToEquityRatioFromYahoo(undefined)).toBeNull()
    expect(debtToEquityRatioFromYahoo('84.5')).toBeNull()
    expect(debtToEquityRatioFromYahoo(Number.NaN)).toBeNull()
  })

  it('health.debtToEquity is a ratio, and it is the value the score reads', () => {
    const p = buildFundamentalsPayload(
      'X', { financialData: { debtToEquity: 38.5, returnOnEquity: 0.1, profitMargins: 0.1 } },
      [], [], [], [], [], 50, Q,
    )
    expect(p.health.debtToEquity).toBeCloseTo(0.385, 10)
    expect(p.researchScore.pillars[1].detail).toMatch(/low leverage/)
    expect(p.researchScore.pillars[1].detail).not.toMatch(/high debt\/equity/)
  })
})

describe('red-team R1: the percent convention is checked against the balance sheet', () => {
  // total debt 30, book equity 2 x 25 = 50 -> implied 0.6x
  const debt = 30
  const bvps = 2
  const shares = 25

  it('the agreement bound is the geometric midpoint between agreement (1x) and a unit error (100x)', () => {
    expect(DE_UNIT_AGREEMENT_MAX_FACTOR).toBe(10)
  })

  it('a percent that agrees with total debt / book equity is accepted as a ratio', () => {
    expect(reconcileDebtToEquity(60, debt, bvps, shares)).toEqual({ ratio: 0.6, reason: null })
    // book equity from bookValue x shares can differ from the vendor's equity (share-count
    // timing, preferred stock); 4x apart still agrees
    expect(reconcileDebtToEquity(240, debt, bvps, shares).ratio).toBeCloseTo(2.4, 10)
  })

  it('a vendor that sends a RATIO (0.6) is not divided again: null, with the reason', () => {
    const r = reconcileDebtToEquity(0.6, debt, bvps, shares)
    expect(r.ratio).toBeNull()
    expect(r.reason).toMatch(/unit check failed/)
  })

  it('a figure 100x too LARGE also fails (both directions of the bound are live)', () => {
    // 6000 / 100 = 60x against an implied 0.6x: a scale error the other way
    expect(reconcileDebtToEquity(6000, debt, bvps, shares).ratio).toBeNull()
    // 11x too large fails, 9x passes: the bound is 10x, not merely "100x"
    expect(reconcileDebtToEquity(660, debt, bvps, shares).ratio).toBeNull()
    expect(reconcileDebtToEquity(540, debt, bvps, shares).ratio).toBeCloseTo(5.4, 10)
  })

  it('a sign disagreement fails the check (negative book equity against a positive figure)', () => {
    expect(reconcileDebtToEquity(60, debt, -bvps, shares).ratio).toBeNull()
  })

  it('negative D/E that agrees with negative book equity is kept (negative), for the rubric to refuse', () => {
    expect(reconcileDebtToEquity(-60, debt, -bvps, shares).ratio).toBeCloseTo(-0.6, 10)
  })

  it('zero debt agrees with a zero figure; a non-zero figure against zero debt does not', () => {
    expect(reconcileDebtToEquity(0, 0, bvps, shares)).toEqual({ ratio: 0, reason: null })
    expect(reconcileDebtToEquity(60, 0, bvps, shares).ratio).toBeNull()
  })

  it('without the balance-sheet inputs the documented convention applies, unchecked', () => {
    expect(reconcileDebtToEquity(60, null, bvps, shares)).toEqual({ ratio: 0.6, reason: null })
    expect(reconcileDebtToEquity(60, debt, null, shares)).toEqual({ ratio: 0.6, reason: null })
    expect(reconcileDebtToEquity(60, debt, bvps, null)).toEqual({ ratio: 0.6, reason: null })
    expect(reconcileDebtToEquity(null, debt, bvps, shares)).toEqual({ ratio: null, reason: null })
  })

  it('the payload carries the reason, and the score does not call a rejected figure "not reported"', () => {
    const p = buildFundamentalsPayload(
      'X', {
        financialData: { debtToEquity: 0.6, totalDebt: 30e9, returnOnEquity: 0.1, profitMargins: 0.1 },
        defaultKeyStatistics: { bookValue: 2, sharesOutstanding: 25e9 },
      },
      [], [], [], [], [], 50, Q,
    )
    expect(p.health.debtToEquity).toBeNull()
    expect(p.debtToEquityUnavailableReason).toMatch(/unit check failed/)
    expect(p.researchScore.pillars[1].detail).toMatch(/debt\/equity failed the unit check/)
    expect(p.researchScore.pillars[1].detail).not.toMatch(/low leverage/)
  })
})

describe('the rubric reads ratios (0.38x is low leverage, 4.5x is high)', () => {
  it('0.38x is low leverage (+10), 4.5x is high (-15), 1.0x takes no adjustment', () => {
    expect(quality({ debtToEquity: 0.385 }).score).toBe(60)
    expect(quality({ debtToEquity: 4.5 }).score).toBe(35)
    expect(quality({ debtToEquity: 1 }).score).toBe(50)
  })
})

describe('negative book equity: D/E and ROE are not meaningful (red-team R2, R6)', () => {
  it('a loss-maker no longer outranks a profitable buyback company on ROE sign inversion', () => {
    // Loss-maker: net loss / negative equity = positive "ROE".
    const lossMaker = quality({ debtToEquity: -2.5, returnOnEquity: 0.9, profitMargin: -0.2 })
    // Profitable buyback company: net income / negative equity = negative "ROE".
    const buyback = quality({ debtToEquity: -2.5, returnOnEquity: -1.3, profitMargin: 0.32 })
    expect(lossMaker.score).toBe(40) // 50 - 10 (negative margin); no ROE, no leverage adjustment
    expect(buyback.score).toBe(60) // 50 + 10 (healthy margin); no ROE, no leverage adjustment
    expect(buyback.score!).toBeGreaterThan(lossMaker.score!)
    for (const q of [lossMaker, buyback]) {
      expect(q.detail).toMatch(/debt\/equity not meaningful \(negative book equity\)/)
      expect(q.detail).toMatch(/ROE not meaningful \(negative book equity\)/)
      expect(q.detail).not.toMatch(/strong ROE|negative ROE|low leverage/)
    }
  })

  it('negative D/E alone is not_meaningful, not missing, and has no score (no imputed 50)', () => {
    const q = quality({ debtToEquity: -0.4 })
    expect(q.score).toBeNull()
    expect(q.state).toBe('not_meaningful')
    expect(q.detail).toMatch(/negative book equity/)
  })

  it('negative D/E with only ROE beside it is not_meaningful too', () => {
    const q = quality({ debtToEquity: -0.4, returnOnEquity: 0.5 })
    expect(q.score).toBeNull()
    expect(q.state).toBe('not_meaningful')
  })

  it('the no-total reason says "not meaningful", not "no data"', () => {
    const r = computeResearchScore({ ...NULLS, debtToEquity: -0.4 })
    expect(r.total).toBeNull()
    expect(JSON.stringify(r)).toMatch(/Quality \/ balance sheet: not meaningful/)
  })

  it('zero debt is low leverage, not "not meaningful"', () => {
    const q = quality({ debtToEquity: 0 })
    expect(q.score).toBe(60)
    expect(q.detail).toMatch(/low leverage/)
  })
})
