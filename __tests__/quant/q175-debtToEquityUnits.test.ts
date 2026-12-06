/**
 * Q-175 — debt/equity arrives in PERCENT and the rubric reads a RATIO.
 *
 * yahoo-finance2 `financialData.debtToEquity` is total debt / total equity x 100
 * (measured on production by the Q-162 red-team, ledger Q162-R1:
 * AAPL 84.286, INTC 38.108, RIVN 94.981, LCID 456.695). The quality rubric's
 * thresholds are ratios (`de < 0.5` low leverage, `de > 2` high), so the raw
 * value put almost every company with any debt over 2 and took the -15
 * penalty: an INTC-like 38.108 (0.38x) scored as high leverage.
 *
 * Fixed at the payload boundary, once, by a named constant. A negative value
 * (negative book equity) is not a leverage measurement and must never read as
 * "low leverage".
 */
import { describe, expect, it } from 'vitest'
import {
  YAHOO_DEBT_TO_EQUITY_PERCENT_SCALE,
  buildFundamentalsPayload,
  debtToEquityRatioFromYahoo,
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
    expect(debtToEquityRatioFromYahoo(84.286)).toBeCloseTo(0.84286, 10)
    expect(debtToEquityRatioFromYahoo(0)).toBe(0)
    expect(debtToEquityRatioFromYahoo(null)).toBeNull()
    expect(debtToEquityRatioFromYahoo(undefined)).toBeNull()
    expect(debtToEquityRatioFromYahoo('84.3')).toBeNull()
    expect(debtToEquityRatioFromYahoo(Number.NaN)).toBeNull()
  })

  it('health.debtToEquity is a ratio, and it is the value the score reads', () => {
    const p = buildFundamentalsPayload(
      'X', { financialData: { debtToEquity: 38.108, returnOnEquity: 0.1, profitMargins: 0.1 } },
      [], [], [], [], [], 50, Q,
    )
    expect(p.health.debtToEquity).toBeCloseTo(0.38108, 10)
    expect(p.researchScore.pillars[1].detail).toMatch(/low leverage/)
    expect(p.researchScore.pillars[1].detail).not.toMatch(/high debt\/equity/)
  })
})

describe('the rubric reads ratios (INTC-like 0.38x is low leverage, LCID-like 4.57x is high)', () => {
  it('0.38x is low leverage (+10), 4.57x is high (-15), 1.0x takes no adjustment', () => {
    expect(quality({ debtToEquity: 0.38108 }).score).toBe(60)
    expect(quality({ debtToEquity: 4.56695 }).score).toBe(35)
    expect(quality({ debtToEquity: 1 }).score).toBe(50)
  })
})

describe('negative debt/equity (negative book equity) is not meaningful, never low leverage', () => {
  it('it takes no leverage adjustment and says why', () => {
    const q = quality({ debtToEquity: -1.2, returnOnEquity: 0.2, profitMargin: 0.1 })
    expect(q.detail).not.toMatch(/low leverage/)
    expect(q.detail).toMatch(/negative book equity/)
    // 50 + 20 (ROE > 15%), no margin or leverage adjustment
    expect(q.score).toBe(70)
  })

  it('a negative D/E alone does not make the pillar observed: no imputed 50', () => {
    const q = quality({ debtToEquity: -0.4 })
    expect(q.score).toBeNull()
    expect(q.state).toBe('missing')
    expect(q.detail).toMatch(/negative book equity/)
  })

  it('zero debt is low leverage, not "not meaningful"', () => {
    const q = quality({ debtToEquity: 0 })
    expect(q.score).toBe(60)
    expect(q.detail).toMatch(/low leverage/)
  })
})
