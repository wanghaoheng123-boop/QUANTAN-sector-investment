/**
 * Engine-horizon base rate — Q-167 U3 (QV-2, EX-1).
 *
 * The strategy's win rate is still rendered against 50% (the Win Rate card is
 * green above 0.5; Q-168 changes the card — this stage only computes and
 * ships the comparator). The relevant null is the
 * win rate of an UNCONDITIONAL entry with the engine's own mechanics on the
 * same names over the same window: if buying on every bar wins ~59% of the
 * time, a 62% strategy win rate is a ~3pp selection effect, not a 12pp one.
 * (Base-rate neglect: Kahneman, D. & Tversky, A. (1973). "On the psychology of
 * prediction." Psychological Review 80(4):237–251.)
 *
 * MECHANICS — each one is the engine's (`core.ts` backtestInstrument):
 *   - signal bars are i = warmup … (the engine's loop starts at
 *     BACKTEST_WARMUP_BARS);
 *   - entry fills at rows[i + 1].open (T+1, `nextOpen`);
 *   - the time exit is observed `maxHoldDays` bars after the fill bar and fills
 *     at the next open, so the exit is rows[i + 1 + maxHoldDays + 1].open — a
 *     61-bar open-to-open hold at the shipped 60 (`ENGINE_MAX_HOLD_DAYS`);
 *   - a win is `netCashPnl(...) > 0` — the SAME function the engine classifies
 *     its own trades with: exact cash break-even 2c/(1−c) at 11 bps/side
 *     (Q-123), not gross sign and not r > 2c.
 *
 * DELIBERATE DIFFERENCES, stated so nobody reads them as equivalences:
 *   - only COMPLETE horizons count. The engine also books `end_of_data` closes
 *     at the final close for positions still open when the data ends; those
 *     shorter holds have no counterpart here.
 *   - dividends are excluded, exactly as the engine's win test excludes them
 *     (netCashPnl is price-only; dividends reach the engine's capital, not its
 *     win/loss classification).
 *   - every bar is an entry, so consecutive observations overlap 60 of 61
 *     bars. `n` is a COUNT, not an independent sample — do not put a binomial
 *     interval on it.
 */

import { netCashPnl } from './core'
import { BACKTEST_WARMUP_BARS, ENGINE_MAX_HOLD_DAYS } from './strategyConstants'

export interface EngineBaseRateCounts {
  /** Complete-horizon observations with a valid entry and exit price. */
  n: number
  /** Of those, how many were net-cash winners under the engine's break-even. */
  netWins: number
  /** Observations skipped because the entry or exit open was not a finite positive price. */
  unpriced: number
}

export interface PooledEngineBaseRate extends EngineBaseRateCounts {
  /** netWins / n; null (MISSING) when n = 0. */
  winRate: number | null
}

function isPrice(p: number): boolean {
  return Number.isFinite(p) && p > 0
}

/** Counts for one instrument. Pure; `rows` only needs `open`. */
export function engineBaseRate(
  rows: readonly { open: number }[],
  opts: { warmupBars?: number; maxHoldDays?: number } = {},
): EngineBaseRateCounts {
  const warmup = opts.warmupBars ?? BACKTEST_WARMUP_BARS
  const hold = opts.maxHoldDays ?? ENGINE_MAX_HOLD_DAYS
  const exitOffset = hold + 2 // rows[i + 1 + hold + 1]
  let n = 0
  let netWins = 0
  let unpriced = 0
  for (let i = warmup; i + exitOffset <= rows.length - 1; i++) {
    const entryPrice = rows[i + 1].open
    const exitPrice = rows[i + exitOffset].open
    if (!isPrice(entryPrice) || !isPrice(exitPrice)) {
      unpriced++
      continue
    }
    n++
    // Shares cancel out of the sign; 1 share is the scale-free case.
    if (netCashPnl({ action: 'BUY', shares: 1, entryPrice, exitPrice }) > 0) netWins++
  }
  return { n, netWins, unpriced }
}

/** Pool per-instrument counts. The caller chooses WHICH instruments — pass only the combinable set. */
export function poolEngineBaseRates(counts: readonly EngineBaseRateCounts[]): PooledEngineBaseRate {
  let n = 0
  let netWins = 0
  let unpriced = 0
  for (const c of counts) {
    n += c.n
    netWins += c.netWins
    unpriced += c.unpriced
  }
  return { n, netWins, unpriced, winRate: n > 0 ? netWins / n : null }
}
