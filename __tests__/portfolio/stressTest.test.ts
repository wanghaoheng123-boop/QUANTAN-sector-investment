import { describe, it, expect } from 'vitest'
import {
  runStressTest,
  runAllStressTests,
  formatStressResults,
  STRESS_SCENARIOS,
  type StressScenario,
} from '@/lib/portfolio/stressTest'

/**
 * Regressions for lib/portfolio/stressTest.ts.
 *
 * Phase 13 S2 found two fail-open bugs (weights not summing to 1 went
 * unreported; `Math.min(...lengths)` let one missing ticker zero the result).
 * Q-163 replaced that design: positions are joined on DATE, a replay below
 * the weight- or window-coverage gate is NOT_COMPUTABLE with null figures,
 * a small unobserved position is held at 0% and flagged PARTIAL, and an
 * account that reaches zero equity is reported as RUIN, never compounded
 * through. The tests below pin that contract.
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

// ─── Q-163 red-team fixes (M1–M3 and should-fix items) ───────────────────────
//
// Each test below failed on 950fc13 (the first Q-163 implementation), where
// every one of these inputs returned COMPUTED (or a NaN) with no warning.

describe('Q-163 M1 — dates must be ISO YYYY-MM-DD calendar dates', () => {
  const base = syntheticReturns(SCENARIO.startDate, SCENARIO.endDate, -0.01)

  it('a last day written 2020-03-23T00:00:00Z is refused, not silently dropped (was COMPUTED, 23 of 24 days)', () => {
    const rows = base.map((d, i) => i === base.length - 1 ? { ...d, date: `${d.date}T00:00:00Z` } : d)
    const r = runStressTest({ A: 1 }, { A: rows }, 1e5, SCENARIO)
    expect(r.portfolioReturn).toBeNull()
    expect(r.status).toBe('NOT_COMPUTABLE')
    expect(r.reason).toContain('2020-03-23T00:00:00Z')
  })

  it('a format-variant duplicate cannot bypass the duplicate check and compound (was COMPUTED, −60%)', () => {
    const rows = [...base, { date: `${base[3].date}T00:00:00Z`, return: -0.5 }]
    const r = runStressTest({ A: 1 }, { A: rows }, 1e5, SCENARIO)
    expect(r.portfolioReturn).toBeNull()
    expect(r.status).toBe('NOT_COMPUTABLE')
  })

  it('a non-existent calendar date is refused', () => {
    const rows = [...base, { date: '2020-02-30', return: -0.01 }]
    const r = runStressTest({ A: 1 }, { A: rows }, 1e5, SCENARIO)
    expect(r.status).toBe('NOT_COMPUTABLE')
    expect(r.reason).toContain('2020-02-30')
  })
})

describe('Q-163 M2 — window coverage counts weekdays on both sides', () => {
  function everyDay(start: string, end: string, ret: number) {
    const out: { date: string; return: number }[] = []
    for (const c = new Date(start); c <= new Date(end); c.setUTCDate(c.getUTCDate() + 1)) {
      out.push({ date: c.toISOString().slice(0, 10), return: ret })
    }
    return out
  }

  it('weekend rows cannot fill a hole in the weekdays (was windowCoverage 1.0417, COMPUTED)', () => {
    let k = 0
    const rows = everyDay(SCENARIO.startDate, SCENARIO.endDate, -0.001).filter(d => {
      const dow = new Date(d.date).getUTCDay()
      return dow === 0 || dow === 6 || (k++ % 3) !== 0 // drop every third weekday
    })
    const r = runStressTest({ A: 1 }, { A: rows }, 1e5, SCENARIO)
    expect(r.coverage.windowCoverage!).toBeLessThanOrEqual(1)
    expect(r.status).toBe('NOT_COMPUTABLE')
  })

  it('a full 7-day series has weekday coverage exactly 1 and says weekend rows were included', () => {
    const r = runStressTest({ A: 1 }, { A: everyDay(SCENARIO.startDate, SCENARIO.endDate, -0.001) }, 1e5, SCENARIO)
    expect(r.coverage.windowCoverage).toBe(1)
    expect(r.warnings.some(w => /weekend/.test(w))).toBe(true)
  })
})

describe('Q-163 M3 — ruin stops the replay; impossible returns are refused', () => {
  const dates = syntheticReturns(SCENARIO.startDate, SCENARIO.endDate, 0).map(d => d.date)

  // Red-team re-gate (Q163-R10): RUIN used to report −100% / the whole value /
  // drawdown 1 for every book, understating a leveraged or short book whose
  // loss through the ruin date is computable — and this test pinned the floor.
  it('a 2× short through a +60% day is RUIN on that date with its computable −120% loss, not a −100% floor', () => {
    const rows = dates.map((date, i) => ({ date, return: i === 0 ? 0.6 : 0.01 }))
    const r = runStressTest({ A: -2 }, { A: rows }, 100_000, SCENARIO)
    expect(r.status).toBe('RUIN')
    expect(r.ruinDate).toBe(dates[0])
    // equity 1 × (1 − 2 × 0.6) = −0.2 on the ruin date
    expect(r.portfolioReturn!).toBeCloseTo(-1.2, 12)
    expect(r.estimatedLoss!).toBeCloseTo(120_000, 6)
    expect(r.maxDrawdown!).toBeCloseTo(1.2, 12)
    expect(r.reason).toContain(dates[0])
    expect(r.reason).toMatch(/more than its capital/)
  })

  it('a 3× long through a −50% day is RUIN with its computable −150% loss', () => {
    const rows = dates.map((date, i) => ({ date, return: i === 2 ? -0.5 : 0 }))
    const r = runStressTest({ A: 3 }, { A: rows }, 100_000, SCENARIO)
    expect(r.status).toBe('RUIN')
    expect(r.ruinDate).toBe(dates[2])
    // equity 1 × (1 + 3 × −0.5) = −0.5
    expect(r.portfolioReturn!).toBeCloseTo(-1.5, 12)
    expect(r.estimatedLoss!).toBeCloseTo(150_000, 6)
    expect(r.maxDrawdown!).toBeCloseTo(1.5, 12)
  })

  it('a RUIN row in the formatted table never shows a bare −100% floor for a −120% loss', () => {
    const rows = dates.map((date, i) => ({ date, return: i === 0 ? 0.6 : 0.01 }))
    const line = formatStressResults([runStressTest({ A: -2 }, { A: rows }, 100_000, SCENARIO)]).split('\n')[2]
    expect(line).toContain('-120.0%')
    expect(line).toContain('[RUIN]')
    expect(line).not.toContain('-100.0%')
  })

  it('a long position whose price goes to zero is RUIN on that date, and nothing compounds after it', () => {
    const rows = dates.map((date, i) => ({ date, return: i === 4 ? -1 : 0.05 }))
    const r = runStressTest({ A: 1 }, { A: rows }, 100_000, SCENARIO)
    expect(r.status).toBe('RUIN')
    expect(r.ruinDate).toBe(dates[4])
    expect(r.portfolioReturn).toBe(-1)
    expect(r.maxDrawdown).toBe(1)
  })

  it('a simple return below −100% is refused as impossible (was COMPUTED, −163%)', () => {
    const rows = dates.map((date, i) => ({ date, return: i === 2 ? -1.5 : 0 }))
    const r = runStressTest({ A: 1 }, { A: rows }, 100_000, SCENARIO)
    expect(r.portfolioReturn).toBeNull()
    expect(r.status).toBe('NOT_COMPUTABLE')
    expect(r.reason).toContain(dates[2])
  })
})

describe('Q-163 should-fix — position contribution, exposure wording, portfolio value', () => {
  it('a losing short is the WORST position, not the "best" (ranked by wᵢ·Rᵢ, not the underlying return)', () => {
    const flat = syntheticReturns(SCENARIO.startDate, SCENARIO.endDate, 0)
    const rally = syntheticReturns(SCENARIO.startDate, SCENARIO.endDate, 0.012) // ≈ +33% over 24 days
    const r = runStressTest({ LONG: 1, SHORT: -0.5 }, { LONG: flat, SHORT: rally }, 1e5, SCENARIO)
    expect(r.bestTicker!.ticker).toBe('LONG')
    expect(r.worstTicker!.ticker).toBe('SHORT')
    expect(r.worstTicker!.contribution).toBeCloseTo(-0.5 * (1.012 ** 24 - 1), 12)
  })

  it('a net-zero book reports gross and net exposure, not "scaled by 0.0000"', () => {
    const a = syntheticReturns(SCENARIO.startDate, SCENARIO.endDate, -0.01)
    const b = syntheticReturns(SCENARIO.startDate, SCENARIO.endDate, 0.01)
    const r = runStressTest({ A: 0.5, B: -0.5 }, { A: a, B: b }, 1e5, SCENARIO)
    const msg = r.warnings.find(w => /gross/.test(w))!
    expect(msg).toBeDefined()
    expect(msg).toMatch(/gross exposure 1\.0000/)
    expect(msg).not.toMatch(/scaled by/)
  })

  it('a non-finite or non-positive portfolio value is refused (was estimatedLoss NaN in a COMPUTED result)', () => {
    const a = syntheticReturns(SCENARIO.startDate, SCENARIO.endDate, -0.01)
    for (const v of [Number.NaN, 0, -1e5, Number.POSITIVE_INFINITY]) {
      const r = runStressTest({ A: 1 }, { A: a }, v, SCENARIO)
      expect(r.status).toBe('NOT_COMPUTABLE')
      expect(r.reason).toMatch(/portfolio value/i)
    }
  })
})
