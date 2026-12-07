/**
 * Exposure profile of a backtest — Q-167 U4 (EX-2).
 *
 * Every instrument runs its own $100k sleeve, and each position is sized at a
 * fixed fraction of that sleeve's cash, held for a fixed number of bars, one at
 * a time. Most of the capital is therefore idle most of the time, and every
 * capital-denominated figure (total return, drawdown, return/drawdown, "excess
 * vs buy-and-hold") measures that idle cash as much as the strategy. This
 * module states how much capital was actually at risk, so those figures can be
 * read for what they are.
 *
 * Gross exposure at a mark is position market value / equity at that mark
 * (Bacon, C. R. (2008). *Practical Risk-Adjusted Performance Measurement*.
 * Wiley — exposure as the market value of holdings relative to portfolio
 * value). The engine is long-only and unlevered, so gross = net here.
 *
 * Pure: arrays in, numbers out. Marks are whatever cadence the caller supplies
 * (the engine's equity-curve marks); averages are per mark, not per day.
 */

export interface ExposureProfile {
  /** Mean over marks of positionValue / equity. */
  avgGross: number
  /** Max over marks of positionValue / equity. */
  maxGross: number
  /** Share of marks with a position open (positionValue > 0). */
  timeInMarket: number
  /** Mean position market value over marks, in the curves' currency. */
  avgDeployed: number
  /** Max position market value over marks, in the curves' currency. */
  maxDeployed: number
  /** Number of marks measured. */
  marks: number
}

/**
 * Exposure over aligned per-mark equity and position-value series.
 *
 * Returns null (MISSING) rather than a number when the input cannot support
 * one: empty or mismatched series, a non-finite value, or a non-positive
 * equity — a ratio over a zero or negative denominator is not an exposure.
 */
export function exposureProfile(
  equity: readonly number[],
  positionValue: readonly number[],
): ExposureProfile | null {
  const n = equity.length
  if (n === 0 || positionValue.length !== n) return null
  let sumGross = 0
  let maxGross = 0
  let inMarket = 0
  let sumDeployed = 0
  let maxDeployed = 0
  for (let k = 0; k < n; k++) {
    const e = equity[k]
    const v = positionValue[k]
    if (!Number.isFinite(e) || !(e > 0) || !Number.isFinite(v) || v < 0) return null
    const g = v / e
    sumGross += g
    if (g > maxGross) maxGross = g
    if (v > 0) inMarket++
    sumDeployed += v
    if (v > maxDeployed) maxDeployed = v
  }
  return {
    avgGross: sumGross / n,
    maxGross,
    timeInMarket: inMarket / n,
    avgDeployed: sumDeployed / n,
    maxDeployed,
    marks: n,
  }
}
