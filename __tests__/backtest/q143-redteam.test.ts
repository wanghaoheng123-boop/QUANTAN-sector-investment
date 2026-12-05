/**
 * Q-143 red-team round (2026-12-05) — R1(b), R2, R4, R5, R6 on the library
 * and script side. The UI half of R1 and R6 is in
 * __tests__/components/backtest/q143-sharpeComparator.test.tsx.
 *
 *  R1(b) A backtest Sharpe took rf from `describeRiskFreeRateSync()`, i.e. the
 *        live FRED DGS1 value whenever an instance had prewarmed it — today's
 *        yield applied to every day of 2022–2026, and the 1-hour route cache
 *        keeping whichever rate came first. The buy-and-hold comparator bears
 *        all of rf (w = 1), so z moves with it (0% → 0.064, 4.5% → 0.272).
 *        Backtests now use the static constant and say so.
 *  R2    "An upward Lo factor never becomes the headline; a downward one
 *        always does" is false for negative Sharpes. The rule is: the headline
 *        is the numerically LOWER of iid and Lo. Pinned for a negative mean.
 *  R4    The avgGrossExposure clause in pairedSharpeFields survived mutation.
 *  R5    scripts/portfolio-backtest.ts printed PASS at z ≥ 2 for a config
 *        selected from an 8-config grid.
 *  R6    One threshold for words and colour: CLAIM_Z (3). The 2-SE constant
 *        cited a "~2 SE band" in CLAUDE.md I5 that does not exist.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { aggregatePortfolio, backtestInstrument } from '@/lib/backtest/engine'
import type { BacktestResult } from '@/lib/backtest/engine'
import { runPortfolioBacktest } from '@/lib/backtest/portfolioBacktest'
import { loadStockHistory } from '@/lib/backtest/dataLoader'
import { BACKTEST_RFR_ANNUAL } from '@/lib/quant/constants'
import { getRiskFreeRate, _resetRiskFreeRateCache, getRiskFreeRateSync } from '@/lib/quant/riskFreeRate'
import * as excessSharpeModule from '@/lib/quant/excessSharpe'
import { excessSharpe } from '@/lib/quant/excessSharpe'
import { pairedSharpeFields, NO_SHARPE } from '@/lib/backtest/sharpeReport'
import { sharpeDiffTitle } from '@/lib/backtest/formatMetrics'
import { getMetric } from '@/lib/metricGlossary'

const ROOT = join(__dirname, '../..')

function rng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
function noise(n: number, sigma: number, seed: number): number[] {
  const u = rng(seed)
  const raw = Array.from({ length: n }, () => (u() + u() + u() + u() - 2) * sigma * Math.sqrt(3))
  const m = raw.reduce((a, b) => a + b, 0) / n
  return raw.map((x) => x - m)
}
function ar1(n: number, rho: number, drift: number, seed: number): number[] {
  const e = noise(n, 0.01, seed)
  const x = [e[0]]
  for (let t = 1; t < n; t++) x.push(rho * x[t - 1] + e[t])
  return x.map((v) => v + drift)
}

// ─── R1(b) ───────────────────────────────────────────────────────────────────

describe('R1(b) — backtests use the static rf constant, not a warm FRED value', () => {
  beforeEach(async () => {
    vi.stubEnv('QUANTAN_USE_ENHANCED_SIGNAL', '0')
    _resetRiskFreeRateCache()
    // A warm instance: DGS1 fetched at 3.10%, unlike the 4.5% constant.
    vi.stubGlobal('fetch', async () => new Response('DATE,DGS1\n2026-12-01,3.10\n', { status: 200 }))
    await getRiskFreeRate(365)
    expect(getRiskFreeRateSync(365)).toBeCloseTo(0.031, 12) // the cache really is warm
  })
  afterEach(() => {
    _resetRiskFreeRateCache()
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
  })

  it('per instrument (core.ts)', () => {
    const r = backtestInstrument('AAPL', 'Technology', loadStockHistory('AAPL'))
    expect(r.sharpeBasis).not.toBeNull()
    expect(r.sharpeBasis!.rfAnnual).toBe(BACKTEST_RFR_ANNUAL)
    expect(r.sharpeBasis!.rfSource).toBe('static-constant')
  })

  it('portfolio combine (engine.ts)', () => {
    const rs: BacktestResult[] = ['AAPL', 'XOM', 'JPM'].map((t) => backtestInstrument(t, 'X', loadStockHistory(t)))
    const s = aggregatePortfolio(rs)
    expect(s.sharpeBasis).not.toBeNull()
    expect(s.sharpeBasis!.rfAnnual).toBe(BACKTEST_RFR_ANNUAL)
    expect(s.sharpeBasis!.rfSource).toBe('static-constant')
  })

  it('portfolio simulator (portfolioBacktest.ts)', () => {
    const data: Record<string, ReturnType<typeof loadStockHistory>> = {}
    const sectors: Record<string, string> = {}
    for (const t of ['AAPL', 'MSFT', 'XOM', 'JPM', 'JNJ', 'PG', 'NEE', 'CAT']) { data[t] = loadStockHistory(t); sectors[t] = 'X' }
    const res = runPortfolioBacktest(data, sectors)
    expect(res.sharpeBasis).not.toBeNull()
    expect(res.sharpeBasis!.rfAnnual).toBe(BACKTEST_RFR_ANNUAL)
    expect(res.sharpeBasis!.rfSource).toBe('static-constant')
  }, 30_000)
})

// ─── R2 ──────────────────────────────────────────────────────────────────────

describe('R2 — the headline is the numerically lower of iid and Lo, also for negative Sharpes', () => {
  it('negative mean, negative autocorrelation: Lo is MORE negative, so Lo is the headline', () => {
    const s = excessSharpe(ar1(1500, -0.4, -0.001, 61), 252)!
    expect(s.iid).toBeLessThan(0)
    expect(s.lo!).toBeLessThan(s.iid)
    expect(s.headline).toBe(s.lo)
    expect(s.basis).toBe('lo')
  })
  it('negative mean, positive autocorrelation: Lo is less negative, so iid is the headline', () => {
    const s = excessSharpe(ar1(1500, 0.4, -0.001, 62), 252)!
    expect(s.lo!).toBeGreaterThan(s.iid)
    expect(s.headline).toBe(s.iid)
    expect(s.basis).toBe('iid')
  })
})

// ─── R4 ──────────────────────────────────────────────────────────────────────

describe('R4 — no average invested share, no Sharpe', () => {
  const D = ar1(600, 0.05, 0.0004, 71)
  const DB = ar1(600, 0.02, 0.0005, 72)
  const ctx = {
    periodsPerYear: 252, rfAnnual: 0.045, rfSource: 'static-constant' as const,
    comparator: 'test', windowStartDate: null,
  }
  it('control: the same series with an exposure ships the full pair', () => {
    const f = pairedSharpeFields(D, DB, { ...ctx, avgGrossExposure: 0.03 })
    expect(f.sharpeRatio).not.toBeNull()
    expect(f.comparatorSharpe).not.toBeNull()
  })
  it('avgGrossExposure null: every field is null', () => {
    expect(pairedSharpeFields(D, DB, { ...ctx, avgGrossExposure: null })).toEqual(NO_SHARPE)
  })
  it('avgGrossExposure non-finite: every field is null', () => {
    expect(pairedSharpeFields(D, DB, { ...ctx, avgGrossExposure: Number.NaN })).toEqual(NO_SHARPE)
  })
})

// ─── R5 ──────────────────────────────────────────────────────────────────────

describe('R5 — the grid script\'s Sharpe target uses the claim bar, not 2 SE', () => {
  const src = readFileSync(join(ROOT, 'scripts/portfolio-backtest.ts'), 'utf8')
  it('passes only at z ≥ CLAIM_Z', () => {
    expect(src).toMatch(/pass: \(br\.sharpeDiffZ \?\? -Infinity\) >= CLAIM_Z/)
    expect(src).not.toMatch(/INDISTINGUISHABLE_Z/)
  })
})

// ─── R6 ──────────────────────────────────────────────────────────────────────

describe('R6 — one threshold for words and colour: within 3 standard errors is indistinguishable', () => {
  it('there is no separate 2-SE constant to drift from the claim bar', () => {
    expect('INDISTINGUISHABLE_Z' in excessSharpeModule).toBe(false)
    expect(excessSharpeModule.CLAIM_Z).toBe(3)
  })
  it('the source no longer cites a 2-SE band in CLAUDE.md I5', () => {
    const src = readFileSync(join(ROOT, 'lib/quant/excessSharpe.ts'), 'utf8')
    expect(src).not.toMatch(/2 SE" band of the permitted wording/)
  })
  it('the difference tooltip calls z = 2.56 indistinguishable, and z = 3.1 not', () => {
    const base = { ticker: 'NVDA', sharpeRatio: -0.18, comparatorSharpe: 1.05, sharpeDiff: -1.19, sharpeDiffSE: 0.465 }
    expect(sharpeDiffTitle({ ...base, sharpeDiffZ: -2.56 })).toMatch(/Within 3 standard errors: indistinguishable from holding the same name/)
    expect(sharpeDiffTitle({ ...base, sharpeDiffZ: -3.1 })).not.toMatch(/indistinguishable/)
  })
  it('the glossary says 3 standard errors, not two', () => {
    const m = getMetric('sharpe')!
    expect(m.howToUse).toMatch(/within 3 standard errors/i)
    expect(`${m.definition} ${m.howToUse}`).not.toMatch(/two standard errors/i)
  })
})
