/**
 * Q-075 wave 2 (2026-07-17) — golden tests for engine.aggregatePortfolio.
 *
 * The 2026-07-17 Stryker run left engine.ts at 35.32 (150 survived + 2
 * no-coverage) — the aggregator had NO direct tests. It is a pure function
 * over BacktestResult[], so every branch is pinnable with hand-crafted
 * inputs: end-aligned combine, F-4 net-win boundary, sector averaging,
 * stub exclusion, aligned-B&H alpha (F-2) and its fallback, crypto
 * annualization, and the Sharpe/Sortino window gates.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { netCashPnl } from '@/lib/backtest/core'
import {
  aggregatePortfolio,
  TX_COST_PCT_PER_SIDE,
  backtestInstrument,
  computeBuyAndHoldReturn,
  BACKTEST_WARMUP_BARS,
} from '@/lib/backtest/engine'
import type { BacktestResult, Trade, OhlcvRow } from '@/lib/backtest/engine'

function mkTrade(pnlPct: number): Trade {
  return {
    date: '2026-01-05', ticker: 'T', sector: 'S', action: 'BUY',
    entryPrice: 100, exitPrice: 100 * (1 + pnlPct), shares: 10,
    value: 1000, regime: 'FIRST_DIP', dipSignal: 'STRONG_DIP',
    confidence: 90, pnlPct, reason: 'test', exitReason: 'time_exit', exitDate: '2026-03-05', netPnl: null,
  }
}

/**
 * Q-167: the combine is by DATE, so every hand-built curve carries dates —
 * consecutive weekdays ending on one shared day, which reproduces the
 * calendar the old end-aligned goldens assumed.
 */
const GOLDEN_END = '2026-11-27'
function weekdaysEnding(n: number, end = GOLDEN_END): string[] {
  const out: string[] = []
  let t = Date.parse(`${end}T00:00:00Z`)
  while (out.length < n) {
    const d = new Date(t).getUTCDay()
    if (d !== 0 && d !== 6) out.unshift(new Date(t).toISOString().slice(0, 10))
    t -= 86_400_000
  }
  return out
}
const elapsedYears = (dates: string[]) =>
  (Date.parse(`${dates[dates.length - 1]}T00:00:00Z`) - Date.parse(`${dates[0]}T00:00:00Z`)) / 86_400_000 / 365.25

function mkResult(over: Partial<BacktestResult> & { ticker: string }): BacktestResult {
  const curve = over.equityCurve ?? []
  const dates = over.equityDates ?? weekdaysEnding(curve.length)
  return {
    equityDates: dates,
    positionValueCurve: curve.map(() => 0),
    lastBarDate: dates.length > 0 ? dates[dates.length - 1] : null,
    sector: 'Technology',
    initialPrice: 100, finalPrice: 110,
    totalReturn: 0.1, annualizedReturn: 0.05,
    sharpeRatio: 1, sortinoRatio: 1,
    // Q-143: the comparator fields every result carries.
    comparatorSharpe: 1, comparatorSortino: 1, sharpeDiff: 0, sharpeDiffSE: 0.3, sharpeDiffZ: 0, avgGrossExposure: 0, sharpeBasis: null, periodSplit: [],
    maxDrawdown: 0.05, winRate: 0.5, profitFactor: 1.5, avgTradeReturn: 0.01,
    totalTrades: 0, closedTrades: [], openTrade: null,
    dailyReturns: [], equityCurve: [], bnhCurve: undefined,
    days: 300, confidenceAvg: 90, unaffordableEntries: 0,
    bnhReturn: 0.2, excessReturn: -0.1,
    ...over,
  }
}

/**
 * r1 (len 40): 100k ×10, 110k ×10, one-bar 99k dip, 121k ×19.
 * r2 (len 50): flat 200k — its first 10 points fall outside the common
 * window (offset = 10), pinning the end-alignment.
 * Combined (minLen 40): 300k ×10 → 310k ×10 → 299k → 321k ×19.
 */
function curves() {
  const c1: number[] = [
    ...Array(10).fill(100_000), ...Array(10).fill(110_000),
    99_000, ...Array(19).fill(121_000),
  ]
  const c2: number[] = Array(50).fill(200_000)
  return { c1, c2 }
}

describe('aggregatePortfolio — end-aligned combine goldens', () => {
  const { c1, c2 } = curves()
  // bnh over the common window: r1 uses curve[0]→end (len 40 = minLen);
  // r2's window starts at index 10 (50−40).
  const bnh1 = [...Array(20).fill(100), ...Array(20).fill(121)] // +21%
  const bnh2 = [...Array(10).fill(50), ...Array(30).fill(80), ...Array(10).fill(88)] // 80→88 = +10%
  const trades = [mkTrade(0.05), mkTrade(0.001), mkTrade(-0.02)]

  // Q-143: r1 holds a position over marks 5..30, so W_{t−1} = ΣP/ΣE is
  // non-zero on part of the window and the rf charge is exercised.
  const p1 = c1.map((_, k) => (k >= 5 && k <= 30 ? 50_000 : 0))
  const r1 = mkResult({
    ticker: 'AAA', sector: 'Technology', equityCurve: c1, bnhCurve: bnh1, positionValueCurve: p1,
    closedTrades: trades, totalReturn: 0.21, annualizedReturn: 0.11,
  })
  const r2 = mkResult({
    ticker: 'BBB', sector: 'Energy', equityCurve: c2, bnhCurve: bnh2,
    closedTrades: [], totalReturn: 0, annualizedReturn: 0,
  })
  let s: ReturnType<typeof aggregatePortfolio>
  beforeEach(() => { s = aggregatePortfolio([r1, r2]) })

  it('combines end-aligned curves: return, annualization, drawdown', () => {
    expect(s.initialCapital).toBe(300_000)
    expect(s.finalCapital).toBe(321_000)
    expect(s.totalReturn).toBeCloseTo(21_000 / 300_000, 12)
    // Q-167 MIGRATION: was years = 39/252 (a bar count whose divisor flipped
    // to 365 with any crypto member). Now elapsed calendar days / 365.25 over
    // the dated common window — the last 40 of the shared weekday calendar.
    const years = elapsedYears(weekdaysEnding(40))
    expect(s.annualizedReturn).toBeCloseTo(Math.pow(1.07, 1 / years) - 1, 10)
    // peak 310k, trough 299k on the dip bar
    expect(s.maxDrawdown).toBeCloseTo(11_000 / 310_000, 12)
    expect(s.totalInstruments).toBe(2)
    expect(s.excludedTickers).toEqual([])
  })

  // MIGRATION NOTE — Q-143 (2026-12-05). This test recomputed
  // ((mean(r) − rf_d)/sd(r))·√q on the combined curve: the idle-cash hurdle.
  // The oracle is now the excess return on invested capital, recomputed here
  // from the fixture's own curves (not by calling lib/quant/excessSharpe):
  //   D_t = r_t − W_{t−1}·rf_d,  W = ΣP/ΣE,  t from the comparator start + 1,
  // and the basket comparator on the same intervals with W = 1.
  it('Sharpe matches an independent recomputation of the excess return on invested capital', () => {
    const combined = c1.map((v, k) => v + c2[k + 10])
    const q = 39 / elapsedYears(weekdaysEnding(40))
    const rfD = 0.045 / q // cold-cache constant / observed periodicity
    const S = 1 // first common date that is no member's seed
    const mean = (x: number[]) => x.reduce((a, b) => a + b, 0) / x.length
    const sd = (x: number[]) => { const m = mean(x); return Math.sqrt(x.reduce((a, v) => a + (v - m) ** 2, 0) / (x.length - 1)) }
    const D: number[] = []
    for (let t = S + 1; t < combined.length; t++) {
      D.push(combined[t] / combined[t - 1] - 1 - (p1[t - 1] / combined[t - 1]) * rfD)
    }
    const iid = (mean(D) / sd(D)) * Math.sqrt(q)
    expect(s.sharpeRatio).not.toBeNull()
    expect(s.sharpeBasis?.strategyIid).toBeCloseTo(iid, 10)
    expect(s.sharpeRatio!).toBeLessThanOrEqual(iid + 1e-12)
    const V = bnh1.map((v, k) => v / bnh1[S] + bnh2[k + 10] / bnh2[S + 10])
    const DB: number[] = []
    for (let t = S + 1; t < V.length; t++) DB.push(V[t] / V[t - 1] - 1 - rfD)
    expect(s.sharpeBasis?.comparatorIid).toBeCloseTo((mean(DB) / sd(DB)) * Math.sqrt(q), 10)
    expect(s.sharpeDiff).toBeCloseTo(s.sharpeBasis!.strategyIid - s.sharpeBasis!.comparatorIid, 12)
  })

  it('F-4/Q-123/Q-124: win and profit factor are exact NET CASH', () => {
    // trades: +5% (win), +0.1% (gross gain, net loss), −2% (loss).
    //
    // This test previously asserted `profitFactor === 0.05 / 0.02` with the
    // comment "grossProfit counts WINNING trades only; grossLoss counts pnl<0
    // only". That comment DESCRIBED THE DEFECT: the +0.1% trade was excluded
    // from both sums here while core.ts put it in grossLoss, so the same
    // trades gave a different profit factor depending on which one you asked.
    // The audit that found it asked for the accounting ORACLE to change, not
    // just the expected constant — so the expectation below is recomputed from
    // the fixture's own shares and prices rather than restated.
    const c = TX_COST_PCT_PER_SIDE
    expect(c).toBeCloseTo(0.0011, 12)
    // Independent oracle: 10 shares, entry 100, exit 100*(1+r), costs charged
    // on each side's actual notional.
    const cash = (r: number) => 10 * (100 * (1 + r) * (1 - c) - 100 * (1 + c))
    const cashes = [cash(0.05), cash(0.001), cash(-0.02)]
    // The +0.1% trade is a NET LOSS: 0.1% gross cannot clear 22 bps of costs.
    expect(cashes[1]).toBeLessThan(0)
    const wins = cashes.filter(v => v > 0)
    const losses = cashes.filter(v => v < 0)

    expect(s.totalTrades).toBe(3)
    expect(s.winRate).toBeCloseTo(wins.length / 3, 12)
    expect(s.profitFactor).toBeCloseTo(
      wins.reduce((a, b) => a + b, 0) / Math.abs(losses.reduce((a, b) => a + b, 0)), 10)
    // avgTradeReturn is unchanged: it is the raw price move, by design.
    expect(s.avgTradeReturn).toBeCloseTo((0.05 + 0.001 - 0.02) / 3, 12)
  })

  it('Q-124: aggregating ONE result reproduces that result\'s own profit factor', () => {
    // The divergence this ticket names: core.ts and engine.ts computed the
    // metric differently, so a single result and its own aggregation disagreed.
    const single = aggregatePortfolio([r1])
    const cashOf = (t: Trade) => netCashPnl(t)
    const cs = r1.closedTrades.map(cashOf)
    const gp = cs.reduce((a, v) => (v > 0 ? a + v : a), 0)
    const gl = Math.abs(cs.reduce((a, v) => (v < 0 ? a + v : a), 0))
    expect(single.profitFactor).toBeCloseTo(gp / gl, 10)
    expect(Number.isFinite(single.profitFactor)).toBe(true)
  })

  it('F-2: alpha uses the ALIGNED common-window B&H average', () => {
    expect(s.bnhAvg).toBeCloseTo((0.21 + 0.1) / 2, 12)
    expect(s.alpha).toBeCloseTo(21_000 / 300_000 - 0.155, 12)
  })

  it('sector table averages the per-result FIELDS per sector', () => {
    expect(s.sectorReturns.Technology).toEqual({
      totalReturn: 0.21, annReturn: 0.11, tickers: ['AAA'],
    })
    expect(s.sectorReturns.Energy).toEqual({
      totalReturn: 0, annReturn: 0, tickers: ['BBB'],
    })
  })

  // Q-167 MIGRATION: this test was "any crypto constituent flips the portfolio
  // calendar to 365d" and asserted Math.pow(1.07, 365 / 39) - 1 — it pinned
  // EX-6, the defect. A crypto label no longer changes anything.
  it('a crypto constituent does NOT change the portfolio calendar', () => {
    const r2c = mkResult({ ...r2, ticker: 'BTC', sector: 'Crypto', equityCurve: c2, bnhCurve: bnh2 })
    const sc = aggregatePortfolio([r1, r2c])
    expect(sc.annualizedReturn).toBe(s.annualizedReturn)
    expect(sc.sharpeRatio).toBe(s.sharpeRatio)
    expect(sc.totalReturn).toBeCloseTo(s.totalReturn!, 12)
  })
})

describe('aggregatePortfolio — stub exclusion and fallbacks', () => {
  const { c1 } = curves()

  it('drops ≤30-point curves, keeps 31-point ones (exact boundary)', () => {
    const real = mkResult({ ticker: 'REAL', equityCurve: c1, closedTrades: [mkTrade(0.05)] })
    const stub = mkResult({ ticker: 'STUB', equityCurve: [100_000] })
    const at30 = mkResult({ ticker: 'AT30', equityCurve: Array(30).fill(50_000) })
    const at31 = mkResult({ ticker: 'AT31', equityCurve: Array(31).fill(50_000) })
    const s = aggregatePortfolio([real, stub, at30, at31])
    expect(s.excludedTickers).toEqual(['STUB', 'AT30'])
    expect(s.totalInstruments).toBe(2)
    // minLen becomes 31 (> MIN_COMBINE_LEN) → combine still runs
    expect(s.initialCapital).toBeGreaterThan(0)
    // stub trades are NOT aggregated
    expect(s.totalTrades).toBe(1)
    // instruments echoes the RAW input list (disclosure), not the filtered one
    expect(s.instruments).toHaveLength(4)
  })

  // Q-167 F2 MIGRATION: this was "collapses to explicit zeros" and asserted
  // toBe(0) on every figure. A figure nobody could compute is MISSING, not 0 —
  // zeros render as "+0.00%" on any surface that forgets to check the count.
  it('all-stub input has NO portfolio figures (null, with a reason), not zeros and not NaN', () => {
    const s = aggregatePortfolio([mkResult({ ticker: 'S1', equityCurve: [1] })])
    expect(s.totalReturn).toBeNull()
    expect(s.annualizedReturn).toBeNull()
    expect(s.sharpeRatio).toBeNull()
    expect(s.sortinoRatio).toBeNull()
    expect(s.maxDrawdown).toBeNull()
    expect(s.finalCapital).toBeNull()
    expect(s.bnhAvg).toBeNull()
    expect(s.alpha).toBeNull()
    expect(s.portfolioUnavailableReason).toMatch(/no instrument/)
    expect(s.excludedTickers).toEqual(['S1'])
    // Q-167 MIGRATION (QV-2): was toBe(0) — no trades is not a 0% win rate.
    expect(s.winRate).toBeNull()
    expect(s.profitFactor).toBe(0)
  })

  it('empty input yields the same MISSING shape (Q-167 F2: was explicit zeros)', () => {
    const s = aggregatePortfolio([])
    expect(s.totalReturn).toBeNull()
    expect(s.totalInstruments).toBe(0)
    expect(s.excludedTickers).toEqual([])
  })

  it('missing/mismatched bnhCurve falls back to averaging the bnhReturn field', () => {
    // Renamed for Q110-Q1: the fallback averages the per-instrument `bnhReturn`
    // FIELD, which since 2026-09-05 spans the traded window, not full history.
    // The aggregator's behaviour is unchanged; the old name described the field
    // as it used to be computed and would mislead the next reader.
    const a = mkResult({ ticker: 'A', equityCurve: c1, bnhCurve: undefined, bnhReturn: 0.3 })
    const b = mkResult({ ticker: 'B', equityCurve: c1, bnhCurve: c1.slice(0, 20), bnhReturn: 0.1 })
    const s = aggregatePortfolio([a, b])
    expect(s.bnhAvg).toBeCloseTo(0.2, 12) // (0.3 + 0.1) / 2 — legacy path
  })

  it('corrupt aligned-B&H window (non-positive start) falls back too', () => {
    const good = mkResult({ ticker: 'G', equityCurve: c1, bnhCurve: Array(40).fill(100), bnhReturn: 0.4 })
    // Q-167 R7 MIGRATION: the comparator now starts at the first common date
    // that is no member's seed (index 1 here), so the corrupt value moved there.
    const bad = mkResult({ ticker: 'Z', equityCurve: c1, bnhCurve: [100, 0, ...Array(38).fill(100)], bnhReturn: 0.2 })
    const s = aggregatePortfolio([good, bad])
    // bad's window start is curve[1] = 0 → aligned path aborts → field average
    expect(s.bnhAvg).toBeCloseTo(0.3, 12)
  })

  it('profitFactor edges: Infinity with wins and no losses; 0 with neither', () => {
    const wins = mkResult({ ticker: 'W', equityCurve: c1, closedTrades: [mkTrade(0.05)] })
    expect(aggregatePortfolio([wins]).profitFactor).toBe(Infinity)
    const flat = mkResult({ ticker: 'F', equityCurve: c1, closedTrades: [mkTrade(0.001)] })
    // 0.1% is a gross win under the F-4 net rule: no NET wins, no losses
    const sf = aggregatePortfolio([flat])
    expect(sf.profitFactor).toBe(0)
    expect(sf.winRate).toBe(0)
  })
})

// ─── core.ts dividend accrual (F1.5) — bnhShares/bnhCurve goldens ────────────
// The 2026-07-17 shard left an 11-mutant cluster on core.ts:261-278 (warmup
// dividend accrual + in-loop accrual + bnhCurve push): every earlier fixture
// was dividend-free, so those lines were only length-tested. This fixture
// pays a $2 dividend every 50 bars and pins the accrued curve exactly.

describe('backtestInstrument — dividend-reinvested B&H goldens (production path)', () => {
  beforeEach(() => vi.stubEnv('QUANTAN_USE_ENHANCED_SIGNAL', '0'))
  afterEach(() => vi.unstubAllEnvs())

  function divSeries(): OhlcvRow[] {
    const START_TIME = Date.UTC(2024, 0, 1) / 1000
    const closes: number[] = []
    let level = 100
    let g = 0.004
    for (let i = 0; i < 380; i++) {
      if (i > 0) level *= 1 + g
      if (i === 300) { level *= 0.64; g = 0.005 }
      closes.push(level)
    }
    return closes.map((close, i) => ({
      time: START_TIME + i * 86400,
      open: i === 0 ? close : closes[i - 1],
      high: Math.max(close, i === 0 ? close : closes[i - 1]) + 0.2,
      low: Math.min(close, i === 0 ? close : closes[i - 1]) - 0.2,
      close,
      volume: 1_000_000 + (i % 7) * 50_000,
      ...(i > 0 && i % 50 === 25 ? { dividend: 2 } : {}),
    }))
  }

  it('accrues warmup + in-loop dividends into bnhCurve at exact values', () => {
    const rows = divSeries()
    const res = backtestInstrument('AAPL', 'Technology', rows)
    // MIGRATION NOTE — Q110-Q1 (2026-09-05). This asserted
    // `res.bnhReturn === computeBuyAndHoldReturn(rows)` — an exact identity
    // against the FULL history, which is precisely the defect: `totalReturn` is
    // earned from bar 200 onward. The identity is kept, because delegating to
    // the canonical helper is the property worth pinning; only the window it is
    // applied over is corrected. Warmup dividends no longer reach the scalar's
    // share count either — the B&H investor buys at bar 200 and did not hold
    // through the warmup ex-dates.
    expect(res.bnhReturn).toBe(computeBuyAndHoldReturn(rows.slice(BACKTEST_WARMUP_BARS)))
    // MIGRATION — Q-126 (2026-09-21): 0.456647 -> 0.457114. Dividends now
    // compound across every share held; the old value reinvested each
    // distribution on ONE share. Recomputed from an independent ledger, not
    // read back out of the new implementation.
    expect(res.bnhReturn).toBeCloseTo(0.457114, 5) // was 0.456647 (no compounding)
    // Reachability: the corrected window really is a different number, so the
    // identity above is not accidentally equivalent to the old one.
    expect(res.bnhReturn).not.toBeCloseTo(computeBuyAndHoldReturn(rows), 3)
    // Q-167 F3 MIGRATION: 180 → 181. A member flat at the end is now marked at
    // the final bar too (its cash, and B&H at the final close).
    expect(res.bnhCurve).toHaveLength(181)
    // These three are DELIBERATELY unchanged by Q110-Q1. bnhCurve's contract is
    // index-alignment with equityCurve for charting and the engine.ts F-2
    // combine, so its endpoint should track the strategy's last mark; the
    // scalar's contract is a fixed comparison window. They are two different
    // measurements and differ by a mean 0.308pp across the 56 fixtures — the
    // residual is asserted in excessReturnWindow.regression.test.ts.
    // bnhCurve[0] = shares-after-200-bar-warmup × close[200]: four ex-dates
    // (25/75/125/175) accrued before the walk begins
    // Q-126 migration, all three independently recomputed with compounding.
    // Q-167 F7 MIGRATION: 234.673547 → 233.738593. bnhCurve[0] is DATED at the
    // last warm-up bar (rows[199]) and was PRICED at rows[200]; it is now
    // shares accrued through bar 199 × close[199]. Independently recomputed
    // (Python ledger of the same series: dividends at 25/75/125/175 compounded).
    expect(res.bnhCurve![0]).toBeCloseTo(233.738593, 5)   // was 234.673547 (Q-126: 234.423281)
    expect(res.bnhCurve![50]).toBeCloseTo(287.699760, 5)  // was 287.271853
    expect(res.bnhCurve![179]).toBeCloseTo(340.244837, 5) // was 339.263227
    expect(res.bnhCurve![180]).toBeCloseTo(341.946061, 5) // Q-167 F3: the final bar (rows[379])
    // Q-125 MIGRATION (2026-09-21): 0.052381 -> 0.053781.
    //
    // The comment that stood here said "dividends touch only the B&H side —
    // the strategy trade is unchanged". That was TRUE, and it was the defect:
    // the benchmark collected dividends and the strategy never did. It is now
    // false by design.
    //
    // Derived independently, not read out of the new implementation: the single
    // trade holds 70 shares and spans exactly ONE in-loop ex-date at $2.00, so
    // 70 x 2 = $140 of dividend cash on $100,000 of capital = +0.0014 exactly.
    expect(res.totalReturn).toBeCloseTo(0.053781, 5) // was 0.052381 (no strategy dividends)
    expect(res.totalTrades).toBe(1)
    expect(res.excessReturn).toBeCloseTo(res.totalReturn - res.bnhReturn, 10)
  })
})
