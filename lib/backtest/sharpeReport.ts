/**
 * Q-143 — the Sharpe/Sortino fields every backtest result reports, built in
 * one place so the three engines (per-instrument `core.ts`, the per-instrument
 * aggregate `engine.ts`, the portfolio simulator `portfolioBacktest.ts`) cannot
 * drift apart on the construction or on the pairing rule.
 *
 * Construction: excess return on invested capital, D_t = r_t − w_{t−1}·rf
 * (Sharpe 1994; lib/quant/excessSharpe.ts). Sortino on the same D with a
 * target of 0 (Sortino & van der Meer 1991, via the canonical
 * `sortinoRatio`): idle days have D = 0 and are no longer counted as
 * shortfalls against the risk-free rate.
 *
 * Pairing rule (owner decision 2026-11-19; CLAUDE.md I5): a Sharpe is never
 * reported alone. It is non-null only when the comparator's Sharpe on the same
 * construction, the difference with its standard error, and the average
 * invested share are all available; otherwise every field is null. Sortino
 * follows the same rule against the comparator's Sortino.
 */

import { compareExcessSharpe, LO_MAX_LAG, type SharpeBasisKind } from '@/lib/quant/excessSharpe'
import { sortinoRatio } from '@/lib/quant/indicators'
import type { RiskFreeRateSource } from '@/lib/quant/riskFreeRate'

/** How a reported Sharpe was computed and what it was compared with. */
export interface SharpeBasis {
  construction: 'excess-return-on-invested-capital'
  /** What the comparator is, in words. */
  comparator: string
  /** Date of the mark the paired return series starts from; null when undated. */
  windowStartDate: string | null
  /** Paired return intervals. */
  observations: number
  periodsPerYear: number
  rfAnnual: number
  rfSource: RiskFreeRateSource
  /** Autocorrelation lags in Lo's η(q). */
  loMaxLag: number
  strategyIid: number
  strategyLo: number | null
  /** Which estimate `sharpeRatio` is: min(iid, Lo). */
  strategyBasis: SharpeBasisKind
  comparatorIid: number
  comparatorLo: number | null
  comparatorBasis: SharpeBasisKind
  /** Correlation of the strategy's and the comparator's excess returns. */
  correlation: number
  /** `sharpeDiff` is strategyIid − comparatorIid; its test is Jobson–Korkie/Memmel. */
  differenceMethod: 'jobson-korkie-memmel'
}

export interface SharpeFields {
  /** Excess Sharpe on invested capital, headline min(iid, Lo). */
  sharpeRatio: number | null
  /** Sortino on the same excess returns, target 0. */
  sortinoRatio: number | null
  /** The comparator's Sharpe on the same construction and intervals. */
  comparatorSharpe: number | null
  comparatorSortino: number | null
  /** strategy iid − comparator iid, annualised. */
  sharpeDiff: number | null
  sharpeDiffSE: number | null
  sharpeDiffZ: number | null
  sharpeBasis: SharpeBasis | null
}

export const NO_SHARPE: SharpeFields = {
  sharpeRatio: null, sortinoRatio: null,
  comparatorSharpe: null, comparatorSortino: null,
  sharpeDiff: null, sharpeDiffSE: null, sharpeDiffZ: null,
  sharpeBasis: null,
}

export interface SharpeContext {
  periodsPerYear: number
  rfAnnual: number
  rfSource: RiskFreeRateSource
  comparator: string
  windowStartDate: string | null
  /** The average invested share the Sharpe is shown with; null blocks the Sharpe. */
  avgGrossExposure: number | null
}

/**
 * @param strategy    Strategy excess returns D_t (null when they could not be formed).
 * @param comparator  Comparator excess returns over the SAME intervals.
 */
export function pairedSharpeFields(
  strategy: readonly number[] | null,
  comparator: readonly number[] | null,
  ctx: SharpeContext,
): SharpeFields {
  if (strategy == null || comparator == null || ctx.avgGrossExposure == null || !Number.isFinite(ctx.avgGrossExposure)) {
    return NO_SHARPE
  }
  const cmp = compareExcessSharpe(strategy, comparator, ctx.periodsPerYear)
  if (cmp == null) return NO_SHARPE
  const sortino = sortinoRatio([...strategy], 0, ctx.periodsPerYear)
  const comparatorSortino = sortinoRatio([...comparator], 0, ctx.periodsPerYear)
  const sortinoPaired = sortino != null && comparatorSortino != null && Number.isFinite(sortino) && Number.isFinite(comparatorSortino)
  return {
    sharpeRatio: cmp.strategy.headline,
    sortinoRatio: sortinoPaired ? sortino : null,
    comparatorSharpe: cmp.comparator.headline,
    comparatorSortino: sortinoPaired ? comparatorSortino : null,
    sharpeDiff: cmp.difference.difference,
    sharpeDiffSE: cmp.difference.standardError,
    sharpeDiffZ: cmp.difference.z,
    sharpeBasis: {
      construction: 'excess-return-on-invested-capital',
      comparator: ctx.comparator,
      windowStartDate: ctx.windowStartDate,
      observations: cmp.difference.observations,
      periodsPerYear: ctx.periodsPerYear,
      rfAnnual: ctx.rfAnnual,
      rfSource: ctx.rfSource,
      loMaxLag: LO_MAX_LAG,
      strategyIid: cmp.strategy.iid,
      strategyLo: cmp.strategy.lo,
      strategyBasis: cmp.strategy.basis,
      comparatorIid: cmp.comparator.iid,
      comparatorLo: cmp.comparator.lo,
      comparatorBasis: cmp.comparator.basis,
      correlation: cmp.difference.correlation,
      differenceMethod: cmp.difference.method,
    },
  }
}
