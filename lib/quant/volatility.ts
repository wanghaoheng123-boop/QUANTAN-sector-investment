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
 * Returns `null` — never a default — when fewer than `MIN_CLOSES_FOR_VOL`
 * usable closes remain (Q-162 / DV-10b). Until Q-162 this returned a constant
 * 0.22, and the fundamentals route maps a failed chart fetch to `closes = []`,
 * so a failed fetch sized the user-visible buy/sell zones on a made-up
 * volatility. A caller that needs a volatility must handle its absence (I2).
 */
export function annualizedVolFromCloses(closes: number[]): number | null {
  const c = closes.filter(isUsableClose)
  if (c.length < MIN_CLOSES_FOR_VOL) return null
  const lr: number[] = []
  for (let i = 1; i < c.length; i++) lr.push(Math.log(c[i] / c[i - 1]))
  const mean = lr.reduce((a, b) => a + b, 0) / lr.length
  const varSample =
    lr.reduce((s, x) => s + (x - mean) * (x - mean), 0) / Math.max(1, lr.length - 1)
  const dailySigma = Math.sqrt(Math.max(varSample, 0))
  return dailySigma * Math.sqrt(252)
}
