/**
 * The fewest USABLE closes (positive and finite) from which a volatility is
 * reported: 8 closes, i.e. 7 log returns.
 *
 * PROVENANCE: the threshold is inherited unchanged from the pre-Q-162 code, so
 * every ticker that had a measured volatility before still has the same one, and
 * its bands do not move. It is NOT an estimate of an adequate sample. For i.i.d.
 * normal returns s² ~ σ²·χ²(n−1)/(n−1), so Var(s²) = 2σ⁴/(n−1) and, by the delta
 * method, the relative standard error of s is ≈ 1/√(2(n−1)) for n returns —
 * about 29% at n = 7. A volatility from this few closes is noisy; below it,
 * there is none.
 */
export const MIN_CLOSES_FOR_VOL = 8

/** A close the volatility estimate can use: a positive, finite number. */
export function isUsableClose(x: unknown): x is number {
  return typeof x === 'number' && Number.isFinite(x) && x > 0
}

/**
 * Annualized volatility from a daily close series.
 *
 * Convention (Phase 14 Q2-M-1 doc'd): LOG RETURNS r_i = ln(c_i / c_{i-1}).
 *
 * Why log returns for vol:
 *   • Log returns aggregate additively over time, so σ_T = σ_1 · √T is the
 *     correct horizon scaling (T-day vol = √T · daily vol).
 *   • Simple returns aggregate across portfolios but NOT across time — using
 *     them with the √252 factor introduces a small but systematic bias when
 *     daily moves are large (the bias is O(σ²/2)).
 *   • Standard reference: Tsay (2010) "Analysis of Financial Time Series",
 *     pp 3–7 — "log returns aggregate over time, simple returns aggregate
 *     across portfolios."
 *
 * Sister functions in regimeDetection.ts and relativeStrength.ts also use
 * log returns for the same reason. `lib/quant/indicators.ts::dailyReturns`
 * deliberately uses SIMPLE returns because it feeds portfolio-aggregation
 * (Sharpe, Sortino, contribution analysis).
 *
 * Returns `null` — never a default — unless the result is a FINITE, POSITIVE
 * number (Q-162 / DV-10b and the accountant gate's F1, F1b):
 *   - fewer than `MIN_CLOSES_FOR_VOL` usable closes. Until Q-162 this returned
 *     a constant 0.22, and the fundamentals route maps a failed chart fetch to
 *     `closes = []`, so a failed fetch sized the buy/sell zones on it;
 *   - a non-finite result. Two consecutive closes whose ratio overflows (e.g.
 *     5e-324 then 1e10) give a ±Infinity log return and a NaN variance. NaN is
 *     not null, so it slipped past a `!= null` gate and was defaulted to 0.20
 *     downstream — and on the wire NaN serialises to null with no reason;
 *   - exactly zero. Zero dispersion of daily returns (identical closes, most
 *     plausibly a stale or halted feed) is not a measurement, and a band would
 *     otherwise be sized on priceBands' 0.05 floor, a constant.
 * Every finite positive value is computed exactly as before. A caller that
 * needs a volatility must handle its absence (I2); `measureAnnualizedVol`
 * gives the reason.
 */
export function annualizedVolFromCloses(closes: number[]): number | null {
  return measureAnnualizedVol(closes).annualized
}

/** Trading days a year of shares and funds. A coin trades on every day of the year. */
export const TRADING_DAYS = 252
export const COIN_DAYS = 365

/** A volatility, or why there is none (accountant S4: every null carries a reason). */
export type VolMeasurement =
  | { annualized: number; unavailableReason: null }
  | { annualized: null; unavailableReason: string }

/** `annualizedVolFromCloses` with the reason for a null. Same computation, same gate. */
export function measureAnnualizedVol(closes: number[], perYear = TRADING_DAYS): VolMeasurement {
  const c = closes.filter(isUsableClose)
  if (c.length < MIN_CLOSES_FOR_VOL) {
    return {
      annualized: null,
      unavailableReason: `Volatility could not be measured: ${c.length} usable daily closes, and at least ${MIN_CLOSES_FOR_VOL} are needed (the price history did not load, or is too short).`,
    }
  }
  const lr: number[] = []
  for (let i = 1; i < c.length; i++) lr.push(Math.log(c[i] / c[i - 1]))
  const mean = lr.reduce((a, b) => a + b, 0) / lr.length
  const varSample =
    lr.reduce((s, x) => s + (x - mean) * (x - mean), 0) / Math.max(1, lr.length - 1)
  const dailySigma = Math.sqrt(Math.max(varSample, 0))
  const v = dailySigma * Math.sqrt(perYear)
  if (!Number.isFinite(v)) {
    return {
      annualized: null,
      unavailableReason:
        'Volatility could not be measured: two consecutive closes in the history give a non-finite daily return (a malformed price), so no volatility is reported.',
    }
  }
  if (v <= 0) {
    return {
      annualized: null,
      unavailableReason: `Volatility could not be measured: the ${c.length} usable daily closes show no dispersion in their daily returns — a constant series, as from a stale or halted feed, is not a volatility measurement.`,
    }
  }
  return { annualized: v, unavailableReason: null }
}
