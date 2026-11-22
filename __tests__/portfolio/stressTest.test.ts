import { describe, it, expect } from 'vitest'
import {
  runStressTest,
  runAllStressTests,
  STRESS_SCENARIOS,
  type StressScenario,
} from '@/lib/portfolio/stressTest'

/**
 * Phase 13 S2 audit regressions for lib/portfolio/stressTest.ts.
 *
 * Q (Quant) found two fail-open bugs:
 *   1. Weights summing to ≠ 1 silently mis-scale the portfolio return.
 *   2. `Math.min(...lengths)` truncated to the shortest ticker series,
 *      so a single missing ticker zeroed the entire stress result.
 *
 * Fixes verified here:
 *   - Weight sum drift > 1e-6 emits a warning.
 *   - Missing-data tickers emit a warning with their names; result is
 *     marked partial but still useful (other tickers contribute).
 *   - Window length is now the MAX across non-empty tickers, not the min.
 */

// Build a synthetic daily-return series spanning a scenario window.
function syntheticReturns(startDate: string, endDate: string, dailyReturn: number) {
  const out: { date: string; return: number }[] = []
  const cur = new Date(startDate)
  const end = new Date(endDate)
  while (cur <= end) {
    const dow = cur.getUTCDay()
    if (dow !== 0 && dow !== 6) {
      out.push({
        date: cur.toISOString().slice(0, 10),
        return: dailyReturn,
      })
    }
    cur.setUTCDate(cur.getUTCDate() + 1)
  }
  return out
}

const SCENARIO: StressScenario = STRESS_SCENARIOS.find(s => s.id === 'covid2020')!

describe('runStressTest — fail-closed under bad inputs', () => {
  it('emits warning when weights do not sum to 1 (sum drift > 1e-6)', () => {
    const weights = { AAPL: 0.5, MSFT: 0.4 } // sums to 0.9
    const returns = {
      AAPL: syntheticReturns(SCENARIO.startDate, SCENARIO.endDate, -0.02),
      MSFT: syntheticReturns(SCENARIO.startDate, SCENARIO.endDate, -0.01),
    }
    const r = runStressTest(weights, returns, 100_000, SCENARIO)
    expect(r.warnings.length).toBeGreaterThan(0)
    expect(r.warnings[0]).toMatch(/sum to 0\.9000/)
  })

  it('no warning when weights sum to 1 (within tolerance)', () => {
    const weights = { AAPL: 0.5, MSFT: 0.5 }
    const returns = {
      AAPL: syntheticReturns(SCENARIO.startDate, SCENARIO.endDate, -0.02),
      MSFT: syntheticReturns(SCENARIO.startDate, SCENARIO.endDate, -0.01),
    }
    const r = runStressTest(weights, returns, 100_000, SCENARIO)
    expect(r.warnings.filter(w => w.includes('sum to'))).toHaveLength(0)
  })

  /**
   * Q-163 rewrite (was: "warns when a ticker has no data in the window and
   * continues with the rest" — 50% of the book unobserved, asserting a
   * warning naming MISSING, the word 'partial', and portfolioReturn < 0).
   * That return held MISSING at 0% while the warning said "excluded"; with
   * half the book unobserved it is not a stress result. Below the named
   * weight-coverage threshold the run is now refused, and the refusal names
   * the ticker and the coverage. The above-threshold "continue" path is
   * pinned separately below, with warning text that says what happened.
   */
  it('refuses when a ticker holding 50% of gross weight has no data in the window', () => {
    const weights = { AAPL: 0.5, MISSING: 0.5 }
    const returns = {
      AAPL: syntheticReturns(SCENARIO.startDate, SCENARIO.endDate, -0.02),
      MISSING: [], // empty series
    }
    const r = runStressTest(weights, returns, 100_000, SCENARIO)
    expect(r.portfolioReturn).toBeNull()
    expect(r.status).toBe('NOT_COMPUTABLE')
    expect(r.reason).toMatch(/MISSING/)
    expect(r.reason).toMatch(/50\.00%/)
    expect(r.warnings.some(w => w.includes('MISSING'))).toBe(true)
  })

  it('returns 0 with no warnings when ALL tickers have data and weights normalize', () => {
    const weights = { AAPL: 1.0 }
    const returns = {
      AAPL: syntheticReturns(SCENARIO.startDate, SCENARIO.endDate, 0),
    }
    const r = runStressTest(weights, returns, 100_000, SCENARIO)
    expect(r.status).toBe('COMPUTED')
    expect(r.portfolioReturn).toBeCloseTo(0, 6)
    expect(r.warnings).toEqual([])
  })

  /**
   * Q-163 rewrite (was: "handles total data absence — all tickers missing →
   * result is 0 but flagged", which pinned portfolioReturn 0 and
   * maxDrawdown 0). A 0.00% loss computed from no data is a number that
   * asserts the book was flat through the crisis. It is now refused: status
   * NOT_COMPUTABLE, and every loss figure is null rather than 0.
   */
  it('total data absence → NOT_COMPUTABLE with null return, drawdown and loss (not 0)', () => {
    const weights = { AAPL: 0.5, MSFT: 0.5 }
    const returns: Record<string, { date: string; return: number }[]> = {
      AAPL: [], MSFT: [],
    }
    const r = runStressTest(weights, returns, 100_000, SCENARIO)
    expect(r.portfolioReturn).toBeNull()
    expect(r.maxDrawdown).toBeNull()
    expect(r.status).toBe('NOT_COMPUTABLE')
    expect(r.estimatedLoss).toBeNull()
    expect(r.worstTicker).toBeNull()
    expect(r.reason).toMatch(/AAPL/)
    expect(r.warnings.length).toBeGreaterThan(0)
  })
})

describe('runAllStressTests', () => {
  it('runs all 5 documented scenarios', () => {
    const weights = { AAPL: 1.0 }
    const returns = { AAPL: [] } // no data, but the test still produces 5 results with warnings
    const all = runAllStressTests(weights, returns, 100_000)
    expect(all).toHaveLength(STRESS_SCENARIOS.length)
    // Every result should have a warnings field (Phase 13 S2 contract).
    for (const r of all) {
      expect(r).toHaveProperty('warnings')
      expect(Array.isArray(r.warnings)).toBe(true)
      expect(r.portfolioReturn).toBeNull()
      expect(r.status).toBe('NOT_COMPUTABLE')
    }
  })
})

// ─── Q-163 WP-C acceptance ───────────────────────────────────────────────────
//
// Seeded (mulberry32) VARYING returns: a constant-return fixture cannot show a
// positional misalignment, because shifting a constant series changes nothing.

function mulberry32(seed: number): () => number {
  return () => {
    seed |= 0; seed = (seed + 0x6D2B79F5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
function seededDated(startDate: string, endDate: string, seed: number, sigma = 0.02) {
  const r = mulberry32(seed)
  return syntheticReturns(startDate, endDate, 0).map(d => {
    const u = Math.max(1e-12, r()), v = r()
    return { date: d.date, return: sigma * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v) }
  })
}

const RATE_SHOCK: StressScenario = STRESS_SCENARIOS.find(s => s.id === 'rateShock2022')!

describe('Q-163 WP-C — runStressTest joins positions by DATE', () => {
  const AAPL = seededDated(RATE_SHOCK.startDate, RATE_SHOCK.endDate, 11)
  const XOM = seededDated(RATE_SHOCK.startDate, RATE_SHOCK.endDate, 12)
  const DROP = '2022-03-08'
  const w = { AAPL: 0.5, XOM: 0.5 }

  it('full data: COMPUTED, no warnings', () => {
    const r = runStressTest(w, { AAPL, XOM }, 1e6, RATE_SHOCK)
    expect(r.status).toBe('COMPUTED')
    expect(r.warnings).toEqual([])
  })

  it('one day missing from one ticker is NOT silent: PARTIAL + a warning naming the date and ticker (today: maxDD moves, 0 warnings)', () => {
    const r = runStressTest(w, { AAPL, XOM: XOM.filter(d => d.date !== DROP) }, 1e6, RATE_SHOCK)
    expect(r.warnings.some(x => x.includes(DROP) && x.includes('XOM'))).toBe(true)
    expect(r.status).toBe('PARTIAL')
  })

  it('the date-joined result equals the run with that date removed from EVERY ticker', () => {
    const gap = runStressTest(w, { AAPL, XOM: XOM.filter(d => d.date !== DROP) }, 1e6, RATE_SHOCK)
    const both = runStressTest(
      w,
      { AAPL: AAPL.filter(d => d.date !== DROP), XOM: XOM.filter(d => d.date !== DROP) },
      1e6,
      RATE_SHOCK,
    )
    expect(gap.maxDrawdown).toBe(both.maxDrawdown)
    expect(gap.portfolioReturn).toBe(both.portfolioReturn)
  })

  it('row order does not matter (today: positional join)', () => {
    const sorted = runStressTest(w, { AAPL, XOM }, 1e6, RATE_SHOCK)
    const shuffled = runStressTest(w, { AAPL, XOM: [...XOM].reverse() }, 1e6, RATE_SHOCK)
    expect(shuffled.maxDrawdown).toBe(sorted.maxDrawdown)
    expect(shuffled.portfolioReturn).toBe(sorted.portfolioReturn)
  })
})

describe('Q-163 WP-C — runStressTest coverage gates', () => {
  it('a window only partly covered by data is NOT_COMPUTABLE (today: computed on the covered tail)', () => {
    const half = syntheticReturns('2020-03-09', SCENARIO.endDate, -0.02)
    const r = runStressTest({ AAPL: 1 }, { AAPL: half }, 1e5, SCENARIO)
    expect(r.portfolioReturn).toBeNull()
    expect(r.status).toBe('NOT_COMPUTABLE')
    expect(r.reason).toMatch(/window/i)
  })

  it('a small unobserved position: PARTIAL, and the warning says it was held at 0% — not "excluded"', () => {
    const weights = { AAPL: 0.98, TINY: 0.02 }
    const returns = {
      AAPL: syntheticReturns(SCENARIO.startDate, SCENARIO.endDate, -0.02),
      TINY: [],
    }
    const r = runStressTest(weights, returns, 100_000, SCENARIO)
    const msg = r.warnings.find(x => x.includes('TINY'))!
    expect(msg).not.toMatch(/excluded/)
    expect(msg).toMatch(/0% return/)
    expect(r.status).toBe('PARTIAL')
    expect(r.portfolioReturn).not.toBeNull()
    expect(r.portfolioReturn!).toBeLessThan(0)
    expect(r.tickerReturns.TINY).toBeNull()
    expect(r.bestTicker?.ticker).toBe('AAPL')
  })

  it('a short position contributes w·r instead of being silently dropped', () => {
    const series = seededDated(SCENARIO.startDate, SCENARIO.endDate, 21)
    const longOnly = runStressTest({ AAPL: 0.5 }, { AAPL: series }, 1e5, SCENARIO)
    const hedged = runStressTest({ AAPL: 1, HEDGE: -0.5 }, { AAPL: series, HEDGE: series }, 1e5, SCENARIO)
    expect(hedged.status).not.toBe('NOT_COMPUTABLE')
    expect(hedged.portfolioReturn!).toBeCloseTo(longOnly.portfolioReturn!, 12)
  })
})
