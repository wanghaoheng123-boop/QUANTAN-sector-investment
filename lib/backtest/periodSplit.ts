/**
 * Q-139 — the single backtest pass, split into consecutive periods.
 *
 * The /backtest Analysis tab called this "Walk-Forward / Overfitting Check"
 * with "Rolling Quarterly Performance" and an "In-Sample" figure. None of
 * those were true: `backtestInstrument` fits no parameters, so there is no
 * in-sample/out-of-sample split; the four "quarters" were four equal slices of
 * a ~4-year curve (about a year each); and the "In-Sample" number was the
 * full-period result. What the split CAN show honestly is whether a result is
 * concentrated in one stretch of the window — so that is what it is named.
 *
 * MIGRATION (Q-143, 2026-12-05). Sharpe was (mean(r) − rf)/sd(r) on a mostly
 * idle sleeve whose cash earns 0, which charged the risk-free rate on capital
 * that was never invested — every mostly-flat period read negative whatever
 * the positions did. It is now the excess Sharpe on invested capital,
 * D_t = r_t − w_{t−1}·rf (Sharpe 1994; lib/quant/excessSharpe.ts), headline
 * min(iid, Lo 2002), and it is reported only beside the same instrument's
 * buy-and-hold over the same period on the same construction (w = 1), the
 * difference with its standard error (Jobson & Korkie 1981 / Memmel 2003) and
 * the period's average invested share. The split is computed on the SERVER
 * (core.ts) because the position-value and buy-and-hold curves it needs are
 * not sent to the browser (Q-121).
 */

import { compareExcessSharpe, excessReturns, type SharpeBasisKind } from '@/lib/quant/excessSharpe'

export interface PeriodSeries {
  /** Strategy equity at each mark. */
  equity: readonly number[]
  /** Position market value at each mark, index-aligned with equity. */
  positionValue: readonly number[]
  /** Buy-and-hold value of the same instrument at each mark (scale-free), index-aligned. */
  bnh: readonly number[]
}

export interface PeriodStats {
  /** 1-based, oldest first. */
  index: number
  /** Equity-curve points in this period. */
  bars: number
  totalReturn: number
  /** Null when the period is too short to annualise meaningfully. */
  annualizedReturn: number | null
  /** Buy-and-hold total return of the same instrument over the same marks; null if unpriced. */
  comparatorTotalReturn: number | null
  /**
   * Excess Sharpe on invested capital, headline min(iid, Lo). Null when the
   * period is too short, flat, or its comparator cannot be computed — a
   * Sharpe is never reported without its comparator.
   */
  sharpe: number | null
  /** Q-143 R1: which estimate `sharpe` is — 'lo' when Lo's figure is below the iid one. */
  sharpeBasisKind: SharpeBasisKind | null
  /** Buy-and-hold excess Sharpe over the same intervals (w = 1). */
  comparatorSharpe: number | null
  comparatorBasisKind: SharpeBasisKind | null
  /** iid strategy − iid comparator, annualised (Jobson–Korkie/Memmel). */
  sharpeDiff: number | null
  sharpeDiffSE: number | null
  sharpeDiffZ: number | null
  /** Mean over the period's marks of position value / equity. */
  avgGrossExposure: number | null
}

/** Below this many returns a period's Sharpe and annualisation are noise. */
const MIN_PERIOD_RETURNS = 10

function emptyStats(index: number, bars: number, totalReturn: number, comparatorTotalReturn: number | null): PeriodStats {
  return {
    index, bars, totalReturn, annualizedReturn: null, comparatorTotalReturn,
    sharpe: null, sharpeBasisKind: null, comparatorSharpe: null, comparatorBasisKind: null, sharpeDiff: null, sharpeDiffSE: null, sharpeDiffZ: null,
    avgGrossExposure: null,
  }
}

/**
 * @param series          Aligned strategy equity, position value and B&H curves.
 * @param periodsPerYear  The instrument's calendar (252 equities, 365 crypto).
 * @param riskFreeAnnual  Annual risk-free rate; spread evenly per period.
 * @param periods         Number of consecutive periods.
 */
export function splitIntoPeriods(
  series: PeriodSeries,
  periodsPerYear: number,
  riskFreeAnnual: number,
  periods = 4,
): PeriodStats[] {
  const { equity, positionValue, bnh } = series
  const len = equity.length
  if (positionValue.length !== len || bnh.length !== len) return []
  const size = Math.floor(len / periods)
  if (size < MIN_PERIOD_RETURNS + 1) return []
  const rfPerPeriod = riskFreeAnnual / periodsPerYear
  const out: PeriodStats[] = []
  for (let p = 0; p < periods; p++) {
    // Each period starts at the previous one's last point, so the periods'
    // returns chain to the whole: no return between periods is dropped.
    const start = p === 0 ? 0 : p * size - 1
    const end = p === periods - 1 ? len : (p + 1) * size
    const eq = equity.slice(start, end)
    const pv = positionValue.slice(start, end)
    const bh = bnh.slice(start, end)
    const totalReturn = (eq[eq.length - 1] - eq[0]) / eq[0]
    const comparatorTotalReturn = bh[0] > 0 && Number.isFinite(bh[bh.length - 1]) ? bh[bh.length - 1] / bh[0] - 1 : null
    const returns = eq.length - 1
    if (returns < MIN_PERIOD_RETURNS || !Number.isFinite(totalReturn)) {
      out.push(emptyStats(p + 1, eq.length, totalReturn, comparatorTotalReturn))
      continue
    }
    const D = excessReturns(eq, pv, rfPerPeriod)
    const DB = excessReturns(bh, bh, rfPerPeriod) // w = 1: position value IS the holding
    const cmp = D != null && DB != null ? compareExcessSharpe(D, DB, periodsPerYear) : null
    let gross = 0
    let grossOk = true
    for (let k = 0; k < eq.length; k++) {
      if (!(eq[k] > 0) || !Number.isFinite(pv[k])) { grossOk = false; break }
      gross += pv[k] / eq[k]
    }
    out.push({
      index: p + 1,
      bars: eq.length,
      totalReturn,
      annualizedReturn: (1 + totalReturn) ** (periodsPerYear / returns) - 1,
      comparatorTotalReturn,
      sharpe: cmp?.strategy.headline ?? null,
      sharpeBasisKind: cmp?.strategy.basis ?? null,
      comparatorSharpe: cmp?.comparator.headline ?? null,
      comparatorBasisKind: cmp?.comparator.basis ?? null,
      sharpeDiff: cmp?.difference.difference ?? null,
      sharpeDiffSE: cmp?.difference.standardError ?? null,
      sharpeDiffZ: cmp?.difference.z ?? null,
      avgGrossExposure: grossOk ? gross / eq.length : null,
    })
  }
  return out
}
