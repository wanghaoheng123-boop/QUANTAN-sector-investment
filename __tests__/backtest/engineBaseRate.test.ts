/**
 * Q-167 U3 — the engine-horizon base rate (QV-2, EX-1).
 *
 * The Win Rate card was judged against 50%, while an unconditional entry on
 * every bar of the same names, with the engine's own fills, horizon and
 * cost-inclusive break-even, wins ~59% of the time. These tests pin the null
 * the strategy's win rate must be compared with: the fill bars, the horizon
 * and the break-even are all the engine's, by construction.
 */
import { describe, expect, it } from 'vitest'
import { engineBaseRate, poolEngineBaseRates } from '@/lib/backtest/engineBaseRate'
import { netCashPnl, TX_COST_PCT_PER_SIDE } from '@/lib/backtest/core'
import { BACKTEST_WARMUP_BARS, ENGINE_MAX_HOLD_DAYS } from '@/lib/backtest/strategyConstants'

const opens = (xs: number[]) => xs.map((open) => ({ open }))

describe('engineBaseRate — hand-computed fixtures', () => {
  // Small windows so every observation can be checked by hand: warm-up 2,
  // hold 3 → signal bar i enters at open[i+1] and exits at open[i+1+3+1].
  const small = { warmupBars: 2, maxHoldDays: 3 }

  it('a three-instrument pool equals the hand count', () => {
    // A: i=2 → 100 → 105 (win); i=3 → 100 → 100.1 (+0.1%: a LOSS net of 2×11 bps)
    const a = engineBaseRate(opens([100, 100, 100, 100, 100, 100, 100, 105, 100.1]), small)
    // B: i=2 → 50 → 49 (loss); i=3 → 52 → 52.2 (+0.385%, win); i=4 → 50 → 50.2 (+0.4%, win)
    const b = engineBaseRate(opens([50, 50, 50, 50, 52, 50, 50, 49, 52.2, 50.2]), small)
    // C: i=2 → 10 → 10 (flat: costs make it a loss)
    const c = engineBaseRate(opens([10, 10, 10, 10, 10, 10, 10, 10]), small)
    expect(a).toEqual({ n: 2, netWins: 1, unpriced: 0 })
    expect(b).toEqual({ n: 3, netWins: 2, unpriced: 0 })
    expect(c).toEqual({ n: 1, netWins: 0, unpriced: 0 })
    expect(poolEngineBaseRates([a, b, c])).toEqual({ n: 6, netWins: 3, unpriced: 0, winRate: 0.5 })
  })

  it('uses the engine break-even, not gross sign and not the r > 2c approximation', () => {
    // Exact cash break-even is 2c/(1-c) = 0.2202% at c = 11 bps (Q-123). A move
    // of +0.2201% clears 2c (0.22%) but loses money once the exit fee is
    // charged on exit notional — the engine books it as a loss, so must this.
    const exit = 100 * (1 + 0.002201)
    expect(exit / 100 - 1).toBeGreaterThan(2 * TX_COST_PCT_PER_SIDE)
    expect(netCashPnl({ action: 'BUY', shares: 1, entryPrice: 100, exitPrice: exit })).toBeLessThan(0)
    const r = engineBaseRate(opens([100, 100, 100, 100, 100, 100, 100, exit]), { warmupBars: 2, maxHoldDays: 3 })
    expect(r).toEqual({ n: 1, netWins: 0, unpriced: 0 })
  })

  it('defaults: warm-up and hold are the engine constants (exit = open[i + hold + 2])', () => {
    const W = BACKTEST_WARMUP_BARS
    const H = ENGINE_MAX_HOLD_DAYS
    // Length W + H + 4 → exactly two complete horizons: i = W and i = W + 1.
    const xs = Array.from({ length: W + H + 4 }, () => 100)
    xs[W] = 200            // entering at open[i] instead of open[i+1] would lose
    xs[W + H + 1] = 90     // exiting one bar early (open[i+H+1]) would lose / add a third horizon
    xs[W + H + 2] = 110
    xs[W + H + 3] = 110
    expect(engineBaseRate(opens(xs))).toEqual({ n: 2, netWins: 2, unpriced: 0 })
  })

  it('an all-positive-forward-return fixture has base rate 1', () => {
    const xs = Array.from({ length: BACKTEST_WARMUP_BARS + 400 }, (_, i) => 100 * 1.001 ** i)
    const r = engineBaseRate(opens(xs))
    // signal bars W … L-1-(H+2): 400 - (H + 2) complete horizons
    expect(r.n).toBe(400 - ENGINE_MAX_HOLD_DAYS - 2)
    expect(r.netWins).toBe(r.n)
    expect(poolEngineBaseRates([r]).winRate).toBe(1)
  })

  it('too little history for one horizon is n = 0, and the pooled rate is null, not 0', () => {
    const r = engineBaseRate(opens([100, 100, 100]), { warmupBars: 2, maxHoldDays: 3 })
    expect(r).toEqual({ n: 0, netWins: 0, unpriced: 0 })
    expect(poolEngineBaseRates([r]).winRate).toBeNull()
    expect(poolEngineBaseRates([]).winRate).toBeNull()
  })

  it('an unpriceable entry or exit is counted as unpriced, never as a win or a loss', () => {
    const r = engineBaseRate(opens([100, 100, 100, Number.NaN, 100, 100, 100, 105]), { warmupBars: 2, maxHoldDays: 3 })
    expect(r).toEqual({ n: 0, netWins: 0, unpriced: 1 })
  })
})
