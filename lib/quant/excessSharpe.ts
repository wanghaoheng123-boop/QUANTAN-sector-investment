/**
 * Excess-return Sharpe ratio on invested capital, its serial-correlation
 * adjustment, and the test of a difference against a comparator — Q-143.
 *
 * WHY THIS EXISTS. The backtest engines computed (mean(r) − rf)/sd(r) on an
 * equity curve whose idle cash earns 0. On a strategy that is ~97% cash that
 * charges the risk-free rate on capital that never had the chance to earn it,
 * so the ratio measures the cash rather than the positions (the portfolio read
 * −5.41 on the committed fixtures). Sharpe (1994) defines the ratio on the
 * DIFFERENTIAL return between the fund and the financing it displaced; with
 * idle cash at 0 the displaced financing is the invested fraction alone:
 *
 *     D_t = r_t − w_{t−1}·rf_t,   w_{t−1} = position value / equity at t−1.
 *
 * Equivalent to crediting idle cash with rf in the ledger, without moving the
 * reported return on an assumption; and invariant to leverage (scaling every
 * position by k scales D by k).
 *
 * The corrected figure is much HIGHER than the one it replaces, so it is the
 * case CLAUDE.md I5 warns about and is never reported alone: `compareExcessSharpe`
 * returns the strategy's figure only together with a comparator's on the same
 * construction and the difference with its standard error, and returns null
 * when any part is missing.
 *
 * References
 *  - Sharpe, W. F. (1994). "The Sharpe Ratio." Journal of Portfolio
 *    Management 21(1), 49–58 — the ratio on the differential return.
 *  - Lo, A. W. (2002). "The Statistics of Sharpe Ratios." Financial Analysts
 *    Journal 58(4), 36–52 — eq. 13–14 (time aggregation under serial
 *    correlation, η(q)) and eq. 17 (the AR(1) closed form, used as a test).
 *  - Jobson, J. D. & Korkie, B. M. (1981). "Performance Hypothesis Testing
 *    with the Sharpe and Treynor Measures." Journal of Finance 36(4), 889–908.
 *  - Memmel, C. (2003). "Performance Hypothesis Testing with the Sharpe
 *    Ratio." Finance Letters 1, 21–23 — the corrected variance of the
 *    difference used here. (A HAC version, Ledoit & Wolf 2008, is not
 *    implemented; the test assumes serially uncorrelated returns.)
 *  - Sortino, F. A. & van der Meer, R. (1991). "Downside Risk." Journal of
 *    Portfolio Management 17(4), 27–31 — applied to D by the callers through
 *    the canonical `sortinoRatio` (lib/quant/indicators.ts) with target 0.
 *
 * Pure: arrays in, numbers out; no I/O, no clock, no randomness.
 */

/**
 * Number of autocorrelation lags in Lo's η(q). Lo (2002) sums to q − 1; with
 * q ≈ 252 daily lags that is an estimate of ~250 sample autocorrelations from
 * ~1,000 observations, almost all noise. Ten lags covers two trading weeks,
 * the design's choice (diag-execution-realism.md, "Q-143 design").
 */
export const LO_MAX_LAG = 10

/**
 * Fewer observations than this and no Sharpe is reported. Matches the
 * `dailyReturns.length > 30` gate the engines already used, and the n ≥ 30
 * minimum `sortinoRatio` applies (Bacon 2008, p. 107).
 */
export const MIN_SHARPE_OBSERVATIONS = 31

/** A standard deviation this small is a flat (all-cash) series, not a denominator. */
const FLAT_SD = 1e-10

/**
 * The one threshold for a difference from the comparator, in words AND in
 * colour: |z| ≥ this before a difference may be presented as one (e.g. a
 * coloured cell); below it the copy says "within 3 standard errors:
 * indistinguishable from holding the same name(s)". The |t| > 3.0 bar of
 * Harvey, Liu & Zhu (2016), "…and the Cross-Section of Expected Returns",
 * RFS 29(1), which CLAUDE.md I5 sets for a claim. A table of ~54 instruments
 * makes ~54 comparisons at once; at |z| ≥ 2 at least one row would clear the
 * bar by chance with probability ≈ 1 − 0.954^54 ≈ 92% (independent rows).
 *
 * Q-143 red-team R6: a separate 2-SE constant for the wording was removed —
 * it cited a "~2 SE band" in CLAUDE.md I5 that does not exist, and two
 * thresholds let the words and the colour disagree.
 */
export const CLAIM_Z = 3

/**
 * D_t = (E_t − E_{t−1})/E_{t−1} − (P_{t−1}/E_{t−1})·rf, for t = 1..n−1.
 *
 * @param equity          Equity at each mark (cash + position value).
 * @param positionValue   Market value of positions at each mark, index-aligned.
 * @param rfPerPeriod     Risk-free return per mark interval (annual / periods per year).
 * @returns null (MISSING) on mismatched lengths, a non-positive equity, a
 *          negative position value, or any non-finite input.
 */
export function excessReturns(
  equity: readonly number[],
  positionValue: readonly number[],
  rfPerPeriod: number,
): number[] | null {
  const n = equity.length
  if (positionValue.length !== n || !Number.isFinite(rfPerPeriod)) return null
  for (let t = 0; t < n; t++) {
    if (!Number.isFinite(equity[t]) || !(equity[t] > 0)) return null
    if (!Number.isFinite(positionValue[t]) || positionValue[t] < 0) return null
  }
  const out: number[] = []
  for (let t = 1; t < n; t++) {
    out.push(equity[t] / equity[t - 1] - 1 - (positionValue[t - 1] / equity[t - 1]) * rfPerPeriod)
  }
  return out
}

/**
 * Sample autocorrelations ρ̂_k = Σ_{t≥k}(x_t − x̄)(x_{t−k} − x̄) / Σ_t(x_t − x̄)²,
 * k = 1..maxLag (the biased, positive-semidefinite estimator).
 *
 * @returns null when the series has no variance or is not longer than maxLag.
 */
export function autocorrelations(x: readonly number[], maxLag: number): number[] | null {
  const n = x.length
  if (n <= maxLag || maxLag < 1) return null
  const m = x.reduce((a, b) => a + b, 0) / n
  let den = 0
  for (let t = 0; t < n; t++) den += (x[t] - m) ** 2
  // Same flatness test as the ratio itself: a constant series carries
  // floating-point residue in its deviations, not autocorrelation.
  if (!Number.isFinite(den) || !(Math.sqrt(den / n) > FLAT_SD)) return null
  const out: number[] = []
  for (let k = 1; k <= maxLag; k++) {
    let num = 0
    for (let t = k; t < n; t++) num += (x[t] - m) * (x[t - k] - m)
    out.push(num / den)
  }
  return out
}

/**
 * Lo (2002) eq. 13–14: η(q) = q / √(q + 2·Σ_{k=1}^{K}(q − k)·ρ_k), the factor
 * that annualises a per-period Sharpe ratio when returns are serially
 * correlated (η(q) = √q when every ρ_k = 0). K = min(rhos.length, q − 1).
 *
 * @param q     Periods per year (may be fractional, e.g. an observed 251.0).
 * @param rhos  ρ_1, ρ_2, … — autocorrelations from lag 1.
 * @returns null when q ≤ 1 or the radicand is not positive (the truncated
 *          sum can go negative; the adjustment is then undefined, not 0).
 */
export function loEta(q: number, rhos: readonly number[]): number | null {
  if (!Number.isFinite(q) || !(q > 1)) return null
  const K = Math.min(rhos.length, Math.ceil(q) - 1)
  let s = 0
  for (let k = 1; k <= K; k++) {
    const r = rhos[k - 1]
    if (!Number.isFinite(r)) return null
    s += (q - k) * r
  }
  const radicand = q + 2 * s
  if (!(radicand > 0)) return null
  return q / Math.sqrt(radicand)
}

/** Which estimate the headline is. */
export type SharpeBasisKind = 'iid' | 'lo'

export interface ExcessSharpe {
  /** mean(D)/sd(D), per period. */
  perPeriod: number
  /** perPeriod × √q — the iid annualisation. */
  iid: number
  /** perPeriod × η(q) on LO_MAX_LAG sample autocorrelations; null when η is undefined. */
  lo: number | null
  /**
   * min(iid, lo): the numerically LOWER of the two. For a positive Sharpe that
   * is Lo when the series is positively autocorrelated; for a NEGATIVE Sharpe
   * it is Lo when the series is negatively autocorrelated (Q-143 red-team R2 —
   * the earlier "an upward Lo factor never becomes the headline" was false
   * there). Either way the reported figure is the less flattering one.
   */
  headline: number
  basis: SharpeBasisKind
  observations: number
}

/**
 * Sharpe ratio of an excess-return series (Sharpe 1994), iid and Lo (2002).
 *
 * @returns null with fewer than MIN_SHARPE_OBSERVATIONS returns, a flat
 *          series (sd ≤ 1e-10 — e.g. a strategy that never held a position),
 *          or a non-finite input.
 */
export function excessSharpe(
  d: readonly number[],
  periodsPerYear: number,
  maxLag: number = LO_MAX_LAG,
): ExcessSharpe | null {
  const n = d.length
  if (n < MIN_SHARPE_OBSERVATIONS || !Number.isFinite(periodsPerYear) || !(periodsPerYear > 0)) return null
  if (d.some((v) => !Number.isFinite(v))) return null
  const m = d.reduce((a, b) => a + b, 0) / n
  const sd = Math.sqrt(d.reduce((s, v) => s + (v - m) ** 2, 0) / (n - 1))
  if (!(sd > FLAT_SD)) return null
  const perPeriod = m / sd
  const iid = perPeriod * Math.sqrt(periodsPerYear)
  const rhos = autocorrelations(d, maxLag)
  const eta = rhos == null ? null : loEta(periodsPerYear, rhos)
  const lo = eta == null ? null : perPeriod * eta
  const useLo = lo != null && lo < iid
  return {
    perPeriod,
    iid,
    lo,
    headline: useLo ? (lo as number) : iid,
    basis: useLo ? 'lo' : 'iid',
    observations: n,
  }
}

export interface SharpeDifference {
  /** (SR_a − SR_b) on the iid per-period estimates, annualised by √q. */
  difference: number
  /** √(V/T), annualised by √q. */
  standardError: number
  /** (SR_a − SR_b)/√(V/T) — scale-free. */
  z: number
  /** Pearson correlation of the two series. */
  correlation: number
  observations: number
  method: 'jobson-korkie-memmel'
}

/**
 * Test of SR_a = SR_b on paired series (Jobson & Korkie 1981, with Memmel's
 * 2003 correction): with per-period Sharpe ratios s_a, s_b, correlation ρ and
 * T paired observations,
 *
 *     V = 2 − 2ρ + ½(s_a² + s_b² − 2ρ²·s_a·s_b),   z = (s_a − s_b)/√(V/T).
 *
 * The variance uses PER-PERIOD ratios; only the reported difference and SE are
 * annualised afterwards (annualised ratios inside V would inflate it ~q-fold).
 * Assumes serially uncorrelated returns.
 *
 * @returns null for unpaired series, too few observations, a flat side, or V ≤ 0.
 */
export function sharpeDifference(
  a: readonly number[],
  b: readonly number[],
  periodsPerYear: number,
): SharpeDifference | null {
  const T = a.length
  if (b.length !== T || T < MIN_SHARPE_OBSERVATIONS || !(periodsPerYear > 0)) return null
  if (a.some((v) => !Number.isFinite(v)) || b.some((v) => !Number.isFinite(v))) return null
  const ma = a.reduce((x, y) => x + y, 0) / T
  const mb = b.reduce((x, y) => x + y, 0) / T
  let va = 0, vb = 0, cab = 0
  for (let t = 0; t < T; t++) {
    va += (a[t] - ma) ** 2
    vb += (b[t] - mb) ** 2
    cab += (a[t] - ma) * (b[t] - mb)
  }
  const sda = Math.sqrt(va / (T - 1))
  const sdb = Math.sqrt(vb / (T - 1))
  if (!(sda > FLAT_SD) || !(sdb > FLAT_SD)) return null
  const rho = cab / (T - 1) / (sda * sdb)
  const sa = ma / sda
  const sb = mb / sdb
  const V = 2 - 2 * rho + 0.5 * (sa * sa + sb * sb - 2 * rho * rho * sa * sb)
  if (!(V > 0) || !Number.isFinite(V)) return null
  const se = Math.sqrt(V / T)
  const root = Math.sqrt(periodsPerYear)
  return {
    difference: (sa - sb) * root,
    standardError: se * root,
    z: (sa - sb) / se,
    correlation: rho,
    observations: T,
    method: 'jobson-korkie-memmel',
  }
}

export interface ExcessSharpeComparison {
  strategy: ExcessSharpe
  comparator: ExcessSharpe
  difference: SharpeDifference
}

/**
 * The strategy's excess Sharpe, the comparator's on the same construction, and
 * the difference — together or not at all (CLAUDE.md I5; owner decision
 * 2026-11-19: the corrected Sharpe is never shown alone).
 *
 * `difference` is computed on the iid pair and equals
 * `strategy.iid − comparator.iid`; when either headline is the lower Lo figure
 * the headlines do not subtract to it, which is why both iid values are carried.
 *
 * @param strategy    Excess returns D_t of the strategy.
 * @param comparator  Excess returns of the comparator over the SAME intervals.
 * @returns null when either side's Sharpe or the difference is undefined.
 */
export function compareExcessSharpe(
  strategy: readonly number[],
  comparator: readonly number[],
  periodsPerYear: number,
  maxLag: number = LO_MAX_LAG,
): ExcessSharpeComparison | null {
  if (strategy.length !== comparator.length) return null
  const s = excessSharpe(strategy, periodsPerYear, maxLag)
  const c = excessSharpe(comparator, periodsPerYear, maxLag)
  const d = sharpeDifference(strategy, comparator, periodsPerYear)
  if (s == null || c == null || d == null) return null
  return { strategy: s, comparator: c, difference: d }
}
