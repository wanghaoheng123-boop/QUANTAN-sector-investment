/**
 * Q-180 — the production signal's causal indicators, computed ONCE per series.
 *
 * The backtest asks for a signal at every bar. The production resolver
 * (`resolveBacktestSignal`, regime-only path) used to recompute its indicators
 * from the whole history at each one — RSI(14) and ADX(14) by Wilder recursion
 * from bar 0, the 200-SMA slope through a prefix copy, and the near-SMA rule
 * through twenty prefix copies and twenty window sums — so a backtest cost
 * grew with the square of its length (measured 2026-12-05: 325 / 650 / 1,300
 * AAPL bars took 9 / 22 / 68 ms; the decision note is
 * reviews/optimisation-program-2026-11-19/decision-rust-2026-12-05.md on the
 * records PR #258, not yet on main). This module removes the recompute; the
 * engine's per-bar history copies remain (see core.ts and reviews/q180-causal-indicators-once-2026-12-22.md).
 *
 * Each array here holds, at index i, EXACTLY the value the per-bar code
 * computes from `history.slice(0, i + 1)` — the same functions on the same
 * operands in the same order, so the result is bit-identical, not merely
 * close. And each is CAUSAL: index i reads bars ≤ i only. Both properties are
 * asserted on every committed fixture and on adversarial synthetic series by
 * `__tests__/quant/q180-causalIndicators.test.ts` and
 * `__tests__/backtest/q180-signalSeries.test.ts`.
 *
 * Deliberately absent: the research "enhanced" path. Its multi-timeframe
 * signal aggregates the history to weekly and monthly bars whose LAST bar is
 * partial and is replaced every day, so those values are not prefix-stable;
 * that path keeps recomputing per bar (see resolveBacktestSignal).
 */
import { rsiArray, sma200SlopeArray, smaLatestArray, type OhlcBar } from '@/lib/quant/indicators'
import { regimeAdxSeries } from '@/lib/quant/regimeDetection'
import type { RegimeSeriesInputs } from './regimeSignal'

export interface SignalSeries extends RegimeSeriesInputs {
  /** The closes the arrays were computed from; every lookup is checked against the history it serves. */
  readonly closes: readonly number[]
  /** `rsiArray(closes)` — what `rsi(closes).at(-1)` returns on each prefix (Wilder 1978). */
  readonly rsi14: readonly number[]
  /** `regimeAdxSeries(bars)` — the ADX(14) detectRegime reads on each prefix (Wilder 1978). */
  readonly adx14: readonly number[]
}

/**
 * Build the series for one instrument. `bars[i].close` must be `closes[i]`:
 * the engine derives both from the same rows, and a pair that disagrees would
 * make the RSI and the ADX describe different instruments.
 *
 * @throws RangeError when the two inputs do not describe the same bars.
 */
export function precomputeSignalSeries(closes: readonly number[], bars: readonly OhlcBar[]): SignalSeries {
  if (bars.length !== closes.length) {
    throw new RangeError(`precomputeSignalSeries: ${bars.length} bars for ${closes.length} closes`)
  }
  for (let i = 0; i < bars.length; i++) {
    if (!Object.is(bars[i].close, closes[i])) {
      throw new RangeError(`precomputeSignalSeries: bar ${i} closes at ${bars[i].close}, closes[${i}] is ${closes[i]}`)
    }
  }
  const ownCloses = Object.freeze(closes.slice())
  const sma200 = Object.freeze(smaLatestArray(ownCloses, 200))
  return Object.freeze({
    closes: ownCloses,
    // `rsi(closes)` in resolveBacktestSignal is rsiArray at its default period;
    // called the same way here so a change to that default reaches both.
    rsi14: Object.freeze(rsiArray(ownCloses.slice())),
    sma200,
    sma200Slope: Object.freeze(sma200SlopeArray(ownCloses, sma200)),
    adx14: Object.freeze(regimeAdxSeries(bars.slice())),
  })
}

/**
 * The bar a history ends on, after a constant-cost check that the series fits
 * it: the history's length, first close and last close (comparing every close
 * would reintroduce the quadratic cost this module removes).
 *
 * NOT checked: interior closes and the highs/lows. A series built from a
 * different history with the same length and endpoints is accepted and returns
 * that history's signal (red-team R4, measured on AAPL). The engine is the only
 * caller that passes a series, and it builds the series from the same arrays
 * it slices, so this is latent; a new caller must keep that invariant.
 *
 * @throws Error when the history is empty, longer than the series, or its
 *         first or last close differs from the series'.
 */
export function seriesBarIndex(series: SignalSeries, closes: readonly number[]): number {
  const i = closes.length - 1
  if (i < 0 || i >= series.closes.length ||
      !Object.is(closes[0], series.closes[0]) || !Object.is(closes[i], series.closes[i])) {
    throw new Error(
      `resolveBacktestSignal: the precomputed series does not match this history ` +
      `(history of ${closes.length} bars, series of ${series.closes.length})`,
    )
  }
  return i
}
