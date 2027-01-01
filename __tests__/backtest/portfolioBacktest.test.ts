import { describe, it, expect } from 'vitest'
import {
  runPortfolioBacktest,
  DEFAULT_PORTFOLIO_CONFIG,
} from '@/lib/backtest/portfolioBacktest'
import { DEFAULT_EXIT_CONFIG } from '@/lib/backtest/exitRules'
import { perSideCostPct } from '@/lib/backtest/executionModel'
import { REGIME_PATH_POSITION_FRACTION } from '@/lib/backtest/strategyConstants'
import type { OhlcvRow } from '@/lib/backtest/dataLoader'

// ─── Synthetic OHLCV fixture builders ───────────────────────────────────────

const SECONDS_PER_DAY = 86400
const START_TIME = Date.UTC(2024, 0, 1) / 1000  // 2024-01-01 UTC

/**
 * Build a synthetic 1-instrument OHLCV series with a price walk.
 * `priceFn(i)` returns the close at bar i; OHLC are derived with small spread.
 */
function makeOhlcv(
  bars: number,
  priceFn: (i: number) => number,
  range = 0.5,
): OhlcvRow[] {
  const out: OhlcvRow[] = []
  for (let i = 0; i < bars; i++) {
    const close = priceFn(i)
    const open = i === 0 ? close : priceFn(i - 1)
    out.push({
      time: START_TIME + i * SECONDS_PER_DAY,
      open,
      high: Math.max(open, close) + range,
      low: Math.min(open, close) - range,
      close,
      volume: 1_000_000,
    })
  }
  return out
}

/** Linear uptrend: 100 → 100 + bars × slope, with sinusoidal noise. */
function uptrendSeries(bars: number, slope = 0.05, amp = 1, phase = 0): OhlcvRow[] {
  return makeOhlcv(bars, (i) => 100 + i * slope + Math.sin(i * 0.1 + phase) * amp)
}

/**
 * A steady climb (0.4 % a bar), then a one-bar crash to ~7 % below the 200-day average: the production
 * signal buys there (FIRST_DIP). `slide` lets the price fall on after the crash, `wobble` adds a wave.
 */
function dipSeries(crashAt = 300, { slide = 0, wobble = 0 } = {}): OhlcvRow[] {
  const floor = 100 * 1.004 ** (crashAt - 1) * 0.64
  const trend = (i: number) => (i < crashAt ? 100 * 1.004 ** i : floor * (1 - slide * (i - crashAt)))
  return makeOhlcv(380, (i) => trend(i) * (1 + wobble * Math.sin(i * 1.7)), 0.2)
}

// ─── Edge cases ─────────────────────────────────────────────────────────────

describe('runPortfolioBacktest — edge cases', () => {
  it('returns emptyResult for no instruments', () => {
    const res = runPortfolioBacktest({}, {})
    expect(res.totalTrades).toBe(0)
    expect(res.equityCurve).toEqual([DEFAULT_PORTFOLIO_CONFIG.initialCapital])
    expect(res.sharpeRatio).toBeNull()
    expect(res.sortinoRatio).toBeNull()
    expect(res.maxDrawdown).toBe(0)
  })

  it('handles single instrument with too-short series gracefully', () => {
    const data = { ABC: makeOhlcv(50, (i) => 100 + i) }  // < 220 warmup
    const res = runPortfolioBacktest(data, { ABC: 'Test' })
    expect(res.totalTrades).toBe(0)
    // Equity curve should at least start at initial capital and not crash.
    expect(res.equityCurve[0]).toBe(DEFAULT_PORTFOLIO_CONFIG.initialCapital)
  })

  it('runs to completion on a 300-bar single instrument', () => {
    const data = { ABC: uptrendSeries(300) }
    const res = runPortfolioBacktest(data, { ABC: 'Test' })
    // We don't assert positive return — synthetic series may not trigger trades —
    // but the function must complete without throwing.
    expect(res).toBeTruthy()
    expect(res.equityCurve.length).toBeGreaterThan(0)
    expect(res.maxConcurrentPositions).toBeGreaterThanOrEqual(0)
    expect(res.maxConcurrentPositions).toBeLessThanOrEqual(DEFAULT_PORTFOLIO_CONFIG.maxPositions)
  })
})

// ─── F1.2 acceptance test ───────────────────────────────────────────────────

describe('runPortfolioBacktest — F1.2 (curve-based portfolio max DD)', () => {
  it('the maximum drawdown is the deepest fall of the portfolio value from its peak', () => {
    const data = { A: dipSeries(300, { wobble: 0.03 }), B: dipSeries(305, { wobble: 0.02 }) }
    const res = runPortfolioBacktest(data, { A: 'T1', B: 'T2' })
    expect(res.totalTrades).toBe(2)
    let peak = 0
    const falls = res.equityCurve.map((value) => 1 - value / (peak = Math.max(peak, value)))
    expect(res.maxDrawdown).toBeCloseTo(Math.max(...falls), 10)
    expect(falls.at(-1)).toBeLessThan(0.8 * res.maxDrawdown) // the deepest is not simply the last
    expect(falls.at(-1)).toBeGreaterThan(0)
  })
})

// ─── F1.7 acceptance test ───────────────────────────────────────────────────

describe('runPortfolioBacktest — F1.7 (correlation-adjusted Kelly)', () => {
  const bought = (data: Record<string, OhlcvRow[]>, correlationGate?: number) => {
    const { trades } = runPortfolioBacktest(data, { A: 'T1', B: 'T2' }, correlationGate === undefined ? {} : { correlationGate })
    return Object.fromEntries(trades.map((t) => [t.ticker, t.shares]))
  }

  it('an instrument that moves exactly like one in the portfolio is not bought, unless the limit is 1', () => {
    const twins = { A: dipSeries(), B: dipSeries() }
    for (const gate of [undefined, 0, 0.99]) expect(Object.keys(bought(twins, gate))).toEqual(['A'])
    expect(Object.keys(bought(twins, 1))).toEqual(['A', 'B']) // 1 switches the rule off
    expect(Object.keys(bought({ A: dipSeries(), B: dipSeries(305) }))).toEqual(['A', 'B'])
  })

  it('the higher the limit, the less a similar instrument is cut', () => {
    const similar = { A: dipSeries(), B: dipSeries(300, { wobble: 0.02 }) }
    const [strict, normal, loose, off] = [0, 0.2, 0.5, 1].map((gate) => bought(similar, gate))
    expect(strict.B).toBeGreaterThan(0)
    expect(normal.B).toBeGreaterThan(strict.B)
    expect(loose.B).toBeGreaterThan(normal.B)
    expect(off.B).toBeGreaterThan(loose.B)
    expect(bought(similar)).toEqual(normal) // the default
    for (const shares of [strict, normal, loose]) expect(shares.A).toBe(off.A)
  })
})

// ─── F1.18 acceptance test ──────────────────────────────────────────────────

describe('runPortfolioBacktest — F1.18 (Kelly cash-bankroll)', () => {
  it('sizes each purchase by the cash that is left, not by the whole portfolio', () => {
    const data = { A: dipSeries(300), B: dipSeries(305), C: dipSeries(310) }
    const { trades } = runPortfolioBacktest(data, { A: 'T1', B: 'T2', C: 'T3' })
    expect(trades.map((t) => t.ticker).sort()).toEqual(['A', 'B', 'C'])
    let cash = DEFAULT_PORTFOLIO_CONFIG.initialCapital
    for (const t of [...trades].sort((x, y) => x.entryDate.localeCompare(y.entryDate))) {
      expect(t.shares, t.ticker).toBe(Math.floor((cash * REGIME_PATH_POSITION_FRACTION.half) / t.entryPrice))
      cash -= t.shares * t.entryPrice * (1 + perSideCostPct())
    }
  })
})

// ─── F1.20 acceptance test ──────────────────────────────────────────────────

describe('runPortfolioBacktest — F1.20 (VaR sample threshold)', () => {
  it('returns null VaR on short series (< 100 daily returns)', () => {
    const data = { A: uptrendSeries(250, 0.05) }  // ~30 trading days post-warmup
    const sectorMap = { A: 'T' }
    const res = runPortfolioBacktest(data, sectorMap)
    // 250 bars - 220 warmup = 30 daily returns max → both 95 (≥100) and 99 (≥250) null
    expect(res.varMetrics.var95_1d).toBeNull()
    expect(res.varMetrics.var99_1d).toBeNull()
  })

  it('returns numeric VaR_95 on 320+ bar series (post-warmup ≥ 100)', () => {
    const data = { A: uptrendSeries(330, 0.05) }
    const sectorMap = { A: 'T' }
    const res = runPortfolioBacktest(data, sectorMap)
    // 330 - 220 = ~110 daily returns → var95 should exist
    expect(res.dailyReturns.length).toBeGreaterThanOrEqual(100)
    expect(res.varMetrics.var95_1d).not.toBeNull()
  })
})

// ─── Sanity: result shape ────────────────────────────────────────────────────

describe('runPortfolioBacktest — result shape', () => {
  it('every required field is present and well-typed', () => {
    const data = { A: uptrendSeries(280) }
    const res = runPortfolioBacktest(data, { A: 'T' })
    expect(typeof res.totalReturn).toBe('number')
    expect(typeof res.annualizedReturn).toBe('number')
    expect(typeof res.maxDrawdown).toBe('number')
    expect(typeof res.winRate).toBe('number')
    expect(typeof res.profitFactor).toBe('number')
    expect(typeof res.totalTrades).toBe('number')
    expect(Array.isArray(res.trades)).toBe(true)
    expect(Array.isArray(res.equityCurve)).toBe(true)
    expect(Array.isArray(res.dailyReturns)).toBe(true)
    expect(typeof res.sectorAttribution).toBe('object')
    expect(typeof res.exitReasonBreakdown).toBe('object')
    // Exit reason breakdown has all 7 keys.
    expect(Object.keys(res.exitReasonBreakdown).sort()).toEqual([
      'end_of_data', 'max_drawdown', 'panic_exit', 'profit_target',
      'signal', 'stop_loss', 'time_exit',
    ])
  })
})

// ─── D2/D4 (2026-07-11): default exit policy is LABEL-MATCHED (time-only) ───
describe('runPortfolioBacktest — D2/D4 label-matched default exits', () => {
  /**
   * On `dipSeries` trades deterministically exist. Under the label-matched default the ONLY
   * position-level exits are time_exit (20 bars) and end_of_data / max_drawdown.
   */
  it('trades exist and exit ONLY via time_exit / end_of_data (no stops, SELLs, or targets)', () => {
    const res = runPortfolioBacktest({ A: dipSeries() }, { A: 'Technology' })
    expect(res.totalTrades).toBeGreaterThan(0)
    const br = res.exitReasonBreakdown
    expect(br.stop_loss).toBe(0)
    expect(br.profit_target).toBe(0)
    expect(br.signal).toBe(0)
    expect(br.panic_exit).toBe(0)
    expect(br.time_exit).toBeGreaterThan(0)
    expect(br.time_exit + br.end_of_data + br.max_drawdown).toBe(res.totalTrades)
  })

  it('the return of a trade is what is left after the costs of both sides', () => {
    const { trades } = runPortfolioBacktest({ A: dipSeries() }, { A: 'Technology' })
    expect(trades.length).toBeGreaterThan(0)
    for (const t of trades) {
      const paid = t.entryPrice * (1 + perSideCostPct())
      expect(t.pnlPct).toBeCloseTo((t.exitPrice * (1 - perSideCostPct()) - paid) / paid, 5)
    }
  })

  it('legacy stop-based policy remains available via exit: DEFAULT_EXIT_CONFIG', () => {
    const res = runPortfolioBacktest({ A: dipSeries() }, { A: 'Technology' }, {
      exit: DEFAULT_EXIT_CONFIG,
    })
    expect(res.totalTrades).toBeGreaterThan(0)
  })
})
