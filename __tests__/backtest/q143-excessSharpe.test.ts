/**
 * Q-143 (Q-167 stage 2) — the backtest Sharpe/Sortino construction, on the
 * production paths, and the comparator that must ship with it.
 *
 * The engines scored a ~97%-cash ledger against the full risk-free rate:
 * (mean(r) − rf)/sd(r), with idle cash earning 0. That measures the cash, not
 * the positions — the portfolio read −5.41 on the committed fixtures. Sharpe
 * (1994) defines the ratio on the DIFFERENTIAL return D_t = R_p,t − R_f,t,
 * where R_f is the financing the position displaced; with idle cash at 0 that
 * is D_t = r_t − w_{t−1}·rf (w = position value / equity at the previous mark).
 *
 * The corrected figure is ~8 Sharpe units higher, which is exactly the move
 * CLAUDE.md I5 warns about, so the owner's decision (2026-11-19) is that it is
 * never shown alone: it always carries buy-and-hold of the same names on the
 * same construction, the difference with its standard error, and the average
 * capital actually invested. The structural tests at the bottom enforce that
 * on every producer, and check that they visited every producer.
 *
 * Deliberately imports nothing from lib/quant/excessSharpe: every expectation
 * here is recomputed inline, so on the pre-Q-143 tree these fail on their
 * ASSERTIONS rather than on a missing module.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { aggregatePortfolio, backtestInstrument } from '@/lib/backtest/engine'
import type { BacktestResult } from '@/lib/backtest/engine'
import { runPortfolioBacktest } from '@/lib/backtest/portfolioBacktest'
import { loadStockHistory, availableTickers } from '@/lib/backtest/dataLoader'
import { BACKTEST_RFR_ANNUAL } from '@/lib/quant/constants'
import { SECTORS } from '@/lib/sectors'

vi.mock('@/lib/api/rateLimit', () => ({ applyRateLimit: () => null }))
vi.mock('@/lib/api/csrf', () => ({ validateCsrf: () => true }))

beforeAll(() => vi.stubEnv('QUANTAN_USE_ENHANCED_SIGNAL', '0'))
afterAll(() => vi.unstubAllEnvs())

// ─── seeded fixtures ─────────────────────────────────────────────────────────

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
const mean = (x: readonly number[]) => x.reduce((a, b) => a + b, 0) / x.length
const sd = (x: readonly number[]) => {
  const m = mean(x)
  return Math.sqrt(x.reduce((s, v) => s + (v - m) ** 2, 0) / (x.length - 1))
}

const END = '2026-11-27'
function weekdaysEnding(n: number, end = END): string[] {
  const out: string[] = []
  let t = Date.parse(`${end}T00:00:00Z`)
  while (out.length < n) {
    const d = new Date(t).getUTCDay()
    if (d !== 0 && d !== 6) out.unshift(new Date(t).toISOString().slice(0, 10))
    t -= 86_400_000
  }
  return out
}
/** Observed return intervals per elapsed year — the engine's portfolio periodicity. */
function periodsPerYear(dates: string[]): number {
  const years = (Date.parse(`${dates[dates.length - 1]}T00:00:00Z`) - Date.parse(`${dates[0]}T00:00:00Z`)) / 86_400_000 / 365.25
  return (dates.length - 1) / years
}

function member(ticker: string, E: number[], P: number[], B: number[]): BacktestResult {
  const dates = weekdaysEnding(E.length)
  return {
    ticker, sector: 'Technology', initialPrice: 100, finalPrice: 100,
    totalReturn: E[E.length - 1] / E[0] - 1, annualizedReturn: 0,
    sharpeRatio: null, sortinoRatio: null, maxDrawdown: 0, winRate: null,
    profitFactor: 0, avgTradeReturn: 0, totalTrades: 1, closedTrades: [], openTrade: null,
    dailyReturns: [], equityCurve: E, equityDates: dates, positionValueCurve: P,
    lastBarDate: dates[dates.length - 1], bnhCurve: B,
    days: E.length + 200, confidenceAvg: 0, bnhReturn: B[B.length - 1] / B[1] - 1,
    excessReturn: 0, unaffordableEntries: 0,
  } as unknown as BacktestResult
}

/** E_t = E_{t−1}(1 + w_{t−1}·R_t), P_t = w_t·E_t — a sleeve at weight w, cash at 0. */
function fromWeights(w: readonly number[], R: readonly number[], e0 = 100_000): { E: number[]; P: number[] } {
  const E = [e0]
  const P = [w[0] * e0]
  for (let t = 1; t < w.length; t++) {
    E.push(E[t - 1] * (1 + w[t - 1] * R[t]))
    P.push(w[t] * E[t])
  }
  return { E, P }
}
const cumulative = (R: readonly number[], b0 = 100) => R.reduce<number[]>((acc, r, t) => (t === 0 ? [b0] : [...acc, acc[t - 1] * (1 + r)]), [])

type Paired = {
  sharpeRatio?: number | null
  comparatorSharpe?: number | null
  sharpeDiff?: number | null
  sharpeDiffSE?: number | null
  sharpeDiffZ?: number | null
  avgGrossExposure?: number | null
}
/** The four things the owner's decision pairs with every corrected Sharpe. */
function expectPaired(x: Paired, where: string): void {
  for (const k of ['comparatorSharpe', 'sharpeDiff', 'sharpeDiffSE', 'sharpeDiffZ', 'avgGrossExposure'] as const) {
    const v = x[k]
    expect(typeof v === 'number' && Number.isFinite(v), `${where}: ${k} = ${String(v)}`).toBe(true)
  }
}

// ─── portfolio aggregate (engine.ts) ─────────────────────────────────────────

describe('ACCEPTANCE (engine.ts) — 99% cash at 0% + 1% compounding at exactly rf: excess Sharpe ≈ 0', () => {
  const N = 700
  const dates = weekdaysEnding(N)
  const rfD = BACKTEST_RFR_ANNUAL / periodsPerYear(dates)
  // Sleeve noise of 0.2%/period. The only thing that can move the excess
  // Sharpe off 0 here is the sample covariance of the drifting weight w_{t−1}
  // with the next period's noise (the noise itself is demeaned exactly); at
  // 1%/period the sleeve wanders ±30% and that residue reached 0.12, at 0.2%
  // it is −0.044 on this 700-mark fixture. The hurdle it replaces scores the
  // same series −134.
  const eps = noise(N, 0.002, 143)
  const P = [1_000]
  for (let t = 1; t < N; t++) P.push(P[t - 1] * (1 + rfD + eps[t]))
  const E = P.map((p) => 99_000 + p)
  const B = cumulative(noise(N, 0.012, 9).map((x) => x + 0.0004))
  const s = aggregatePortfolio([member('AAA', E, P, B)])

  it('the portfolio Sharpe is ~0, not the large negative the idle-cash hurdle gave', () => {
    expect(s.sharpeRatio).not.toBeNull()
    expect(Math.abs(s.sharpeRatio!)).toBeLessThan(0.1)
  })

  it('and it ships with the comparator, the difference and its SE, and the exposure', () => {
    expectPaired(s as unknown as Paired, 'portfolio')
  })
})

describe('ACCEPTANCE (engine.ts) — leverage invariance, k ∈ {0.5, 2}, to 1e-9', () => {
  const N = 700
  const R = noise(N, 0.012, 7).map((x) => x + 0.0006)
  const u = rng(11)
  const w = Array.from({ length: N }, (_, t) => (Math.floor(t / 60) % 3 === 0 ? 0.15 + 0.02 * u() : 0))
  const B = cumulative(R)
  const base = fromWeights(w, R)
  const s1 = aggregatePortfolio([member('AAA', base.E, base.P, B)])
  for (const k of [0.5, 2]) {
    it(`k = ${k}`, () => {
      const lev = fromWeights(w.map((x) => k * x), R)
      const sk = aggregatePortfolio([member('AAA', lev.E, lev.P, B)])
      expect(s1.sharpeRatio).not.toBeNull()
      expect(sk.sharpeRatio!).toBeCloseTo(s1.sharpeRatio!, 9)
      expect(sk.sortinoRatio!).toBeCloseTo(s1.sortinoRatio!, 9)
      // The comparator does not depend on the strategy's sizing at all.
      expect(sk.comparatorSharpe).toBe(s1.comparatorSharpe)
    })
  }
})

describe('ACCEPTANCE (engine.ts) — zero trades: no Sharpe', () => {
  it('a member that never held a position has a null portfolio Sharpe and Sortino', () => {
    const N = 300
    const s = aggregatePortfolio([member('AAA', Array(N).fill(100_000), Array(N).fill(0), cumulative(noise(N, 0.01, 3)))])
    expect(s.sharpeRatio).toBeNull()
    expect(s.sortinoRatio).toBeNull()
  })
})

describe('engine.ts — the comparator is the equal-weight basket of the same members, same window, w = 1', () => {
  const N = 500
  const Ra = noise(N, 0.011, 51).map((x) => x + 0.0005)
  const Rb = noise(N, 0.015, 52).map((x) => x + 0.0003)
  const wa = Array.from({ length: N }, (_, t) => (t % 90 < 60 ? 0.15 : 0))
  const wb = Array.from({ length: N }, (_, t) => ((t + 40) % 120 < 50 ? 0.15 : 0))
  const a = fromWeights(wa, Ra)
  const b = fromWeights(wb, Rb)
  const Ba = cumulative(Ra)
  const Bb = cumulative(Rb, 37)
  const s = aggregatePortfolio([member('AAA', a.E, a.P, Ba), member('BBB', b.E, b.P, Bb)])
  const dates = weekdaysEnding(N)
  const q = periodsPerYear(dates)
  const rfD = BACKTEST_RFR_ANNUAL / q
  // The comparator window starts at the first signal-bar close (Q-167 R7):
  // here mark 1, so returns are measured from mark 1 → 2 onward, for BOTH sides.
  const S = 1
  const E = a.E.map((v, k) => v + b.E[k])
  const P = a.P.map((v, k) => v + b.P[k])
  // Equal initial dollars in each member at the comparator start, then held.
  const V = Ba.map((v, k) => v / Ba[S] + Bb[k] / Bb[S])

  it('strategy iid Sharpe = mean/sd of D_t = r_t − W_{t−1}·rf, W = ΣP/ΣE', () => {
    const D: number[] = []
    for (let t = S + 1; t < N; t++) D.push(E[t] / E[t - 1] - 1 - (P[t - 1] / E[t - 1]) * rfD)
    const iid = (mean(D) / sd(D)) * Math.sqrt(q)
    const basis = (s as unknown as { sharpeBasis?: { strategyIid: number } }).sharpeBasis
    expect(basis?.strategyIid).toBeCloseTo(iid, 9)
    expect(s.sharpeRatio!).toBeLessThanOrEqual(iid + 1e-12)
  })

  it('comparator iid Sharpe = mean/sd of R^basket_t − rf (w = 1); its total is bnhAvg', () => {
    const DB: number[] = []
    for (let t = S + 1; t < N; t++) DB.push(V[t] / V[t - 1] - 1 - rfD)
    const iid = (mean(DB) / sd(DB)) * Math.sqrt(q)
    const basis = (s as unknown as { sharpeBasis?: { comparatorIid: number } }).sharpeBasis
    expect(basis?.comparatorIid).toBeCloseTo(iid, 9)
    expect((s as unknown as Paired).comparatorSharpe!).toBeLessThanOrEqual(iid + 1e-12)
    expect(V[N - 1] / V[S] - 1).toBeCloseTo(s.bnhAvg!, 12)
  })

  it('timing-matched return: the basket held at the strategy\'s own exposure, Π(1 + W_{t−1}·R^B_t) − 1', () => {
    let g = 1
    for (let t = S + 1; t < N; t++) g *= 1 + (P[t - 1] / E[t - 1]) * (V[t] / V[t - 1] - 1)
    expect((s as unknown as { timingMatchedReturn?: number }).timingMatchedReturn).toBeCloseTo(g - 1, 12)
  })
})

// ─── per instrument (core.ts) and period split ──────────────────────────────

describe('ACCEPTANCE (core.ts) — per-instrument Sharpe is the excess construction, beside its own B&H', () => {
  const rows = loadStockHistory('AAPL')
  const r = backtestInstrument('AAPL', 'Technology', rows)
  const q = 252
  const rfD = BACKTEST_RFR_ANNUAL / q

  it('strategy iid = mean/sd of D on its own marks, from the first signal-bar mark', () => {
    expect(r.totalTrades).toBeGreaterThan(0)
    const E = r.equityCurve, P = r.positionValueCurve
    const D: number[] = []
    for (let t = 2; t < E.length; t++) D.push(E[t] / E[t - 1] - 1 - (P[t - 1] / E[t - 1]) * rfD)
    const iid = (mean(D) / sd(D)) * Math.sqrt(q)
    const basis = (r as unknown as { sharpeBasis?: { strategyIid: number } }).sharpeBasis
    expect(basis?.strategyIid).toBeCloseTo(iid, 9)
    expect(r.sharpeRatio!).toBeLessThanOrEqual(iid + 1e-12)
  })

  it('comparator = its own buy-and-hold (dividends reinvested), w = 1, same intervals', () => {
    const B = r.bnhCurve!
    const DB: number[] = []
    for (let t = 2; t < B.length; t++) DB.push(B[t] / B[t - 1] - 1 - rfD)
    const iid = (mean(DB) / sd(DB)) * Math.sqrt(q)
    const basis = (r as unknown as { sharpeBasis?: { comparatorIid: number } }).sharpeBasis
    expect(basis?.comparatorIid).toBeCloseTo(iid, 9)
    expectPaired(r as unknown as Paired, 'AAPL')
  })

  it('average invested = mean over marks of position value / equity', () => {
    const g = r.positionValueCurve.map((p, k) => p / r.equityCurve[k])
    expect((r as unknown as Paired).avgGrossExposure).toBeCloseTo(mean(g), 12)
  })

  it('period split: four periods, each Sharpe paired with B&H over the same period', () => {
    const ps = (r as unknown as { periodSplit?: (Paired & { sharpe: number | null })[] }).periodSplit
    expect(ps).toHaveLength(4)
    const withSharpe = ps!.filter((p) => p.sharpe != null)
    expect(withSharpe.length).toBeGreaterThan(0)
    for (const p of withSharpe) expectPaired(p, 'AAPL period')
  })
})

// ─── committed fixtures, through the real route ─────────────────────────────

type Payload = {
  results: (Paired & { ticker: string; periodSplit?: (Paired & { sharpe: number | null })[] })[]
  portfolio: Paired & { sortinoRatio: number | null }
}

describe('ACCEPTANCE — committed fixtures through /api/backtest (regime-only path)', () => {
  let body: Payload
  beforeAll(async () => {
    const { GET } = await import('@/app/api/backtest/route')
    const res = await GET(new Request('http://localhost/api/backtest'))
    body = (await res.json()) as Payload
  }, 120_000)

  it('portfolio Sharpe in [0.8, 1.3] and the basket in [0.8, 1.2] (ranges survive the weekly refresh)', () => {
    expect(body.portfolio.sharpeRatio!).toBeGreaterThanOrEqual(0.8)
    expect(body.portfolio.sharpeRatio!).toBeLessThanOrEqual(1.3)
    expect(body.portfolio.comparatorSharpe!).toBeGreaterThanOrEqual(0.8)
    expect(body.portfolio.comparatorSharpe!).toBeLessThanOrEqual(1.2)
  })

  it('STRUCTURAL: the portfolio, every result, and every period carry the pair whenever a Sharpe is non-null', () => {
    if (body.portfolio.sharpeRatio != null) expectPaired(body.portfolio, 'payload.portfolio')
    let instruments = 0
    let periods = 0
    for (const r of body.results) {
      if (r.sharpeRatio != null) { instruments++; expectPaired(r, `payload.results[${r.ticker}]`) }
      for (const p of r.periodSplit ?? []) {
        if (p.sharpe != null) { periods++; expectPaired(p, `payload.results[${r.ticker}].periodSplit`) }
      }
    }
    // Reachability: the loops above must have visited real producers. A
    // payload with no Sharpes anywhere would pass the pairing vacuously.
    expect(body.portfolio.sharpeRatio).not.toBeNull()
    expect(instruments).toBeGreaterThan(30)
    expect(periods).toBeGreaterThan(50)
    expect(body.results.map((r) => r.ticker)).toContain('AAPL')
  })
}, 120_000)

describe('STRUCTURAL — the portfolio engine (portfolioBacktest.ts) on the committed fixtures', () => {
  it('a non-null Sharpe carries the comparator pair, and is the excess construction on its own curves', () => {
    const data: Record<string, ReturnType<typeof loadStockHistory>> = {}
    const sectorMap: Record<string, string> = {}
    const have = new Set(availableTickers().map((t) => t.toUpperCase()))
    for (const s of SECTORS) for (const t of s.topHoldings) {
      if (!have.has(t.toUpperCase())) continue
      const rows = loadStockHistory(t)
      if (rows.length >= 252) { data[t] = rows; sectorMap[t] = s.name }
    }
    const res = runPortfolioBacktest(data, sectorMap)
    expect(res.totalTrades).toBeGreaterThan(30)
    expect(res.sharpeRatio).not.toBeNull()
    expectPaired(res as unknown as Paired, 'PortfolioBacktestResult')
    const E = res.equityCurve
    const P = (res as unknown as { positionValueCurve?: number[] }).positionValueCurve
    expect(P).toHaveLength(E.length)
  }, 60_000)
})

describe('STRUCTURAL — every lib/backtest type with a Sharpe field also declares the comparator', () => {
  // A new result type with a Sharpe and no comparator must fail here until it
  // is covered. Research-only Sharpes outside these files are named in the
  // migration note (walkForward isSharpe/osSharpe, gridSearch) and are not
  // fields called `sharpe`/`sharpeRatio`.
  const dir = join(__dirname, '../../lib/backtest')
  const files = readdirSync(dir).filter((f) => f.endsWith('.ts'))
  const FIELD = /^\s*(sharpe|sharpeRatio)\??\s*:\s*number\s*\|\s*null/m
  const declaring = files.filter((f) => FIELD.test(readFileSync(join(dir, f), 'utf8')))

  // sharpeReport.ts is the shared builder the three engines spread from; it
  // declares the fields too, so it is a member of the set.
  const EXPECTED = ['core.ts', 'engine.ts', 'periodSplit.ts', 'portfolioBacktest.ts', 'sharpeReport.ts']
  it('visits the files that declare one (reachability)', () => {
    expect(declaring.sort()).toEqual(EXPECTED)
  })
  for (const f of EXPECTED) {
    it(`${f} declares comparatorSharpe, sharpeDiffZ and avgGrossExposure`, () => {
      const src = readFileSync(join(dir, f), 'utf8')
      for (const k of ['comparatorSharpe', 'sharpeDiff', 'sharpeDiffSE', 'sharpeDiffZ', 'avgGrossExposure']) {
        expect(new RegExp(`^\\s*${k}\\??\\s*:`, 'm').test(src), `${f} lacks ${k}`).toBe(true)
      }
    })
  }
})
