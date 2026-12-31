/**
 * Q-167 U6 (EX-7) — what the disclosed drawdown breaker can actually do.
 *
 * The rules table listed "Drawdown breaker 25% per instrument" beside a 15%
 * position size. A position sized at 15% of cash can lose at most ~15% of
 * equity from its ENTRY price, so on its own it cannot reach 25% from entry.
 *
 * "Cannot trigger on a single position", unqualified, would be false: the
 * breaker measures from a mark-to-market PEAK that persists across trades, so
 * (a) a position that first gains enough and then falls back can trip it, and
 * (b) losses carried from earlier positions add up. The copy states the
 * reachable cases, with the gain threshold derived from the constants, and the
 * engine fixtures below show the derivation is the engine's behaviour.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type * as SignalsModule from '@/lib/backtest/signals'
import {
  breakerReachability,
  drawdownBreakerRule,
  ENGINE_RULES,
  ENGINE_SUMMARY,
} from '@/lib/backtest/strategyDescription'
import { DEFAULT_CONFIG } from '@/lib/backtest/signalTypes'
import { REGIME_PATH_POSITION_FRACTION } from '@/lib/backtest/strategyConstants'
import { perSideCostPct } from '@/lib/backtest/executionModel'

const BUY_BARS = new Set<number>()

vi.mock('@/lib/backtest/signals', async (importOriginal) => {
  const actual = await importOriginal<typeof SignalsModule>()
  const scripted: typeof actual.resolveBacktestSignal = (ticker, date, price, closes) => {
    const action = BUY_BARS.has(closes.length - 1) ? 'BUY' : 'HOLD'
    const regime = {
      zone: 'SCRIPTED', dipSignal: 'INSUFFICIENT_DATA', deviationPct: null, slopePct: null,
      slopePositive: null, action, confidence: 50, label: '__SYNTHETIC__ scripted',
    } as const
    return {
      ...actual.resolveBacktestSignal(ticker, date, price, [price], [], [], {}),
      ticker, date, price, regime, confirms: [], action, confidence: 50,
      KellyFraction: REGIME_PATH_POSITION_FRACTION.half, reason: '__SYNTHETIC__ scripted signal',
    }
  }
  return { ...actual, resolveBacktestSignal: scripted }
})

const { backtestInstrument, BACKTEST_WARMUP_BARS } = await import('@/lib/backtest/engine')
type Row = Parameters<typeof backtestInstrument>[2][number]
const W = BACKTEST_WARMUP_BARS
const T0 = Date.UTC(2020, 0, 1) / 1000
function rows(n: number, path: (i: number) => number): Row[] {
  return Array.from({ length: n }, (_, i) => {
    const p = path(i)
    return { time: T0 + i * 86_400, open: p, high: p, low: p, close: p, volume: 1_000 }
  })
}

beforeEach(() => BUY_BARS.clear())

const F = REGIME_PATH_POSITION_FRACTION.half
const CAP = DEFAULT_CONFIG.maxDrawdownCap
const C = perSideCostPct()

describe('breakerReachability — derived from the constants', () => {
  it('production constants: not reachable from entry; reachable only after a gain of ~88.85%', () => {
    expect(F).toBeLessThan(CAP)
    const r = breakerReachability(F, CAP, C)
    expect(r.maxLossFromEntry).toBeCloseTo(F * (1 + C), 12)
    expect(r.reachableFromEntry).toBe(false)
    // u* = cap·(1 − f(1+c)) / (f(1 − cap)); gain = u* − 1
    expect(r.minGainToTrip).toBeCloseTo((CAP * (1 - F * (1 + C))) / (F * (1 - CAP)) - 1, 12)
    expect(r.minGainToTrip!).toBeGreaterThan(0.888)
    expect(r.minGainToTrip!).toBeLessThan(0.889)
  })

  it('a position fraction at or above the cap IS reachable from entry', () => {
    const r = breakerReachability(0.30, 0.25, C)
    expect(r.reachableFromEntry).toBe(true)
    expect(r.minGainToTrip).toBeNull()
  })
})

describe('the disclosed copy says so', () => {
  const row = ENGINE_RULES.find(([t]) => t === 'Drawdown Breaker')![1]
  const summary = ENGINE_SUMMARY.find(([t]) => t === 'Drawdown breaker')![1]

  it('the rules row states a single position cannot trigger it from entry, and when it can', () => {
    expect(row).toContain('a single position cannot trigger it by falling from its entry price')
    expect(row).toContain('15.02%')     // ceil of 15% × (1 + 11 bps): an upper bound
    expect(row).toContain('88.8%')      // floor of 88.85%: a necessary condition
    expect(row).toContain('earlier losses')
    expect(row).toContain('falls 25% or more')
  })

  it('the summary carries the qualifier too', () => {
    expect(summary).toContain('25% per instrument')
    // 'alone': after earlier losses since the peak, one position falling from
    // entry CAN trip it, so the summary may not state the bound unconditionally.
    expect(summary).toContain('one position alone cannot trigger it from entry')
  })

  it('the wording is derived: a fraction at or above the cap does not get the qualifier', () => {
    const reachable = drawdownBreakerRule(0.30, 0.25, C)
    expect(reachable).not.toContain('cannot trigger')
    expect(reachable).toContain('falls 25% or more')
    expect(drawdownBreakerRule(F, CAP, C)).toBe(row)
  })
})

describe('the engine agrees with the derivation (default 25% cap, 15% position)', () => {
  const L = W + 120
  /** Enter at 100 (fill W+2), rise to 100×(1+gain) from W+10, crash to ~0 from W+20. */
  function gainThenCrash(gain: number) {
    BUY_BARS.add(W + 1)
    return backtestInstrument('TST', 'Test', rows(L, (i) => (i < W + 10 ? 100 : i < W + 20 ? 100 * (1 + gain) : 0.0001)))
  }
  let g: number
  beforeEach(() => { g = breakerReachability(F, CAP, C).minGainToTrip! })

  it('a single position falling to ~0 from entry does NOT trip it', () => {
    const r = gainThenCrash(0)
    expect(r.closedTrades[0].exitReason).toBe('time_exit')
  })

  it('a gain just below the derived threshold, then a crash, does NOT trip it', () => {
    expect(gainThenCrash(g - 0.02).closedTrades[0].exitReason).toBe('time_exit')
  })

  it('a gain just above the derived threshold, then a crash, DOES trip it — on one position', () => {
    const r = gainThenCrash(g + 0.02)
    expect(r.closedTrades).toHaveLength(1)
    expect(r.closedTrades[0].exitReason).toBe('max_drawdown')
  })
})
