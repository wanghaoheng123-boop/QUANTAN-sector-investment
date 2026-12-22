/**
 * Value at Risk (VaR) and Conditional VaR (CVaR / Expected Shortfall), plus
 * the statistical back-tests that decide whether a VaR model is adequate.
 *
 * Methods implemented:
 *   1. Historical simulation VaR — non-parametric, empirical quantile.
 *   2. Parametric VaR (Gaussian) — assumes normal distribution.
 *   3. CVaR / Expected Shortfall — mean of the losses at or beyond VaR.
 *      ES is the coherent measure (Acerbi & Tasche 2002) and is listed first
 *      wherever this module reports a table; VaR is reported alongside it.
 *   4. Kupiec (1995) proportion-of-failures test, with its non-rejection
 *      region and its exact binomial power, so a verdict never travels
 *      without the evidence of how much it could have detected.
 *   5. Christoffersen (1998) independence and conditional-coverage tests.
 *
 * All functions work on daily log-returns.
 *
 * FAIL-CLOSED CONTRACT (Q-163). `computeVaR` returns null when it cannot
 * compute (`varRefusalReason` says why), and `kupiecPOFTest`,
 * `christoffersenIndependenceTest` and `backtestVaR` report
 * `testable: false` with a `reason`. A back-test that evaluated no day is not
 * a pass, and a 99% VaR estimated from a single order statistic is not a VaR.
 * NOT covered: `marginalVaR` returns {} with no reason when its base VaR is
 * refused, and silently skips length-mismatched positions (backlog).
 *
 * Known limitations, stated so they are not read as solved:
 *   - Multi-day figures are 1-day figures × √T. That is exact only for iid
 *     returns; every multi-day result carries `horizonScaling: 'sqrt-time-iid'`.
 *   - Historical VaR uses the order statistic at index ⌊αn⌋ (0-based). When
 *     αn is an integer this is one order statistic less conservative than
 *     the convention that takes the αn-th worst loss.
 *   - Reported VaR / ES are clamped at 0, so a quantile that is a GAIN reads
 *     as 0% rather than as a negative loss.
 *   - No tail model: short-sample tails need POT/GPD (McNeil & Frey 2000).
 *
 * References:
 *   - Hull, J. C. "Risk Management and Financial Institutions", ch. on VaR.
 *   - Jorion, P. (2007). *Value at Risk* (3rd ed.), ch. 6 (back-testing).
 *   - Kupiec, P. H. (1995). "Techniques for Verifying the Accuracy of Risk
 *     Measurement Models." Journal of Derivatives, 3(2), 73–84.
 *   - Christoffersen, P. F. (1998). "Evaluating Interval Forecasts."
 *     International Economic Review, 39(4), 841–862.
 *   - Acerbi, C. & Tasche, D. (2002). "On the coherence of expected
 *     shortfall." Journal of Banking & Finance, 26(7), 1487–1503.
 */

// ─── Sample-size gates ───────────────────────────────────────────────────────

/**
 * Minimum observations for a 95% historical VaR. Adopted from the repo's own
 * F1.20 decision (`lib/backtest/portfolioBacktest.ts:644-657`;
 * `reviews/findings-ledger.csv` row F1.20, citing "Jorion (2006) p119-122" —
 * the same 3rd edition this file cites as Jorion (2007), its copyright year):
 * "100 bars is acceptable for 95% VaR". At n = 100 the 95% tail holds
 * ⌊0.05·100⌋ + 1 = 6 observations.
 */
export const MIN_OBS_VAR_95 = 100

/**
 * Minimum observations for a 99% historical VaR — same F1.20 source:
 * "≥250 bars (~1y) is the institutional standard for stable historical 99%
 * VaR". Below it, ⌊0.01·n⌋ = 0 for n < 100, so the "99% VaR" was the single
 * worst day and ES equalled VaR (Q-161 diagnosis RP-6).
 */
export const MIN_OBS_VAR_99 = 250

/**
 * The sample gate for a confidence level, or null when the repo has no gate
 * on record for it. Exactly 95% uses the 95% gate; a level in (95%, 99%]
 * uses the 99% gate (the stricter neighbour). A level outside [95%, 99%] has
 * no recorded gate and is refused rather than extrapolated — below 95% that
 * includes nonsense inputs such as 0.01, whose "tail" is 99% of the sample.
 */
export function minObservationsForVaR(confidenceLevel: number): number | null {
  if (!Number.isFinite(confidenceLevel) || confidenceLevel < 0.95 || confidenceLevel >= 1) return null
  if (confidenceLevel === 0.95) return MIN_OBS_VAR_95
  if (confidenceLevel <= 0.99) return MIN_OBS_VAR_99
  return null
}

/**
 * Why `computeVaR` would refuse these inputs, or null when it would compute.
 * The single source of the refusal rules, so a caller can show `—` with the
 * reason instead of a bare blank.
 */
export function varRefusalReason(
  dailyLogReturns: readonly number[],
  confidenceLevel: number,
  horizon = 1,
): string | null {
  if (!Number.isFinite(confidenceLevel) || confidenceLevel <= 0 || confidenceLevel >= 1) {
    return `confidence level ${confidenceLevel} is not in (0, 1)`
  }
  if (!Number.isInteger(horizon) || horizon < 1) {
    return `horizon ${horizon} is not a whole number of days ≥ 1`
  }
  const gate = minObservationsForVaR(confidenceLevel)
  if (gate === null) {
    return `no sample-size gate on record for ${(confidenceLevel * 100).toFixed(2)}% VaR (gates exist for 95% to 99%)`
  }
  const n = dailyLogReturns.length
  if (n < gate) {
    return `${n} observations is below the ${gate}-observation gate for ${(confidenceLevel * 100).toFixed(0)}% VaR`
  }
  const bad = dailyLogReturns.findIndex(r => !Number.isFinite(r))
  if (bad >= 0) return `non-finite return at index ${bad}`
  return null
}

// ─── VaR / ES ────────────────────────────────────────────────────────────────

// Normal distribution inverse CDF (probit) — Abramowitz & Stegun 26.2.23,
// |error| < 4.5e-4.
function probitApprox(p: number): number {
  // For VaR we need the left tail, i.e. z such that P(Z < z) = 1 - confidenceLevel
  const a0 = 2.515517, a1 = 0.802853, a2 = 0.010328
  const b1 = 1.432788, b2 = 0.189269, b3 = 0.001308
  const t = Math.sqrt(-2 * Math.log(p))
  const num = a0 + a1 * t + a2 * t * t
  const den = 1 + b1 * t + b2 * t * t + b3 * t * t * t
  return t - num / den
}

function normalQuantile(p: number): number {
  // Returns z such that P(Z < z) = p for Z ~ N(0,1)
  if (p <= 0) return -Infinity
  if (p >= 1) return Infinity
  if (p < 0.5) return -probitApprox(p)
  return probitApprox(1 - p)
}

/** How a multi-day figure was obtained from the 1-day estimate. */
export type HorizonScaling = 'none' | 'sqrt-time-iid'

export interface VaRResult {
  /** Confidence level, e.g. 0.95 or 0.99 */
  confidence: number
  /** Horizon in days */
  horizon: number
  /** CVaR / Expected Shortfall (historical) — the headline figure. */
  historicalCVaR: number
  /** Historical simulation VaR (as positive fraction, e.g. 0.03 = 3% loss) */
  historicalVaR: number
  /** Parametric (Gaussian) VaR */
  parametricVaR: number
  /** Annualized volatility used in parametric calc */
  annualizedVol: number
  /** Number of observations used */
  observations: number
  /**
   * Observations averaged into `historicalCVaR` (= ⌊αn⌋ + 1). The tail the
   * ES actually rests on; at the 99% gate of 250 it is 3.
   */
  tailObservations: number
  /**
   * 'none' at a 1-day horizon. 'sqrt-time-iid' when the figures were scaled
   * from 1 day by √T (μ by T in the parametric case), which assumes iid
   * returns — volatility clustering makes it understate multi-day risk.
   */
  horizonScaling: HorizonScaling
}

/**
 * Compute VaR and CVaR from a series of daily log-returns.
 *
 * Returns null — never a number — when `varRefusalReason` names a reason:
 * below the F1.20 sample gate for the level (100 at 95%, 250 at 99%), no gate
 * on record (a level outside 95%–99%), an invalid level or horizon, or a non-finite return.
 *
 * @param dailyLogReturns  Array of log-returns
 * @param confidenceLevel  Confidence level, e.g. 0.95 or 0.99
 * @param horizon          Number of trading days (default 1)
 */
export function computeVaR(
  dailyLogReturns: number[],
  confidenceLevel: number,
  horizon = 1,
): VaRResult | null {
  if (varRefusalReason(dailyLogReturns, confidenceLevel, horizon) !== null) return null
  const n = dailyLogReturns.length

  // 1. Historical simulation
  const sorted = [...dailyLogReturns].sort((a, b) => a - b) // ascending (worst first)
  const alpha = 1 - confidenceLevel  // e.g. 0.05 for 95%
  const varIdx = Math.floor(alpha * n)
  const histVaR1d = -sorted[varIdx]  // positive number = loss

  // Scale to horizon: VaR_T = VaR_1 · √T — exact only for iid returns,
  // disclosed through `horizonScaling`.
  const histVaR = histVaR1d * Math.sqrt(horizon)

  // 2. Historical CVaR (mean of losses at or beyond VaR)
  const tailReturns = sorted.slice(0, varIdx + 1)
  const histCVaR1d = -tailReturns.reduce((s, r) => s + r, 0) / tailReturns.length
  const histCVaR = histCVaR1d * Math.sqrt(horizon)

  // 3. Parametric VaR (Gaussian) — Hull (2018) §22.5, eq 22.11.
  //
  // Phase 13 S2 quant audit:
  //   Previous code used (zScore·σ − μ) × √T, which scales the mean by
  //   √T. For a multi-day horizon T, this is incorrect — the mean
  //   accumulates LINEARLY (μ_T = μ × T), while volatility accumulates
  //   by √T under the IID assumption (σ_T = σ × √T).
  //
  //   Corrected formula:
  //     VaR_T = z_c · σ · √T − μ · T
  //   where σ and μ are the daily quantities, T is the horizon in days,
  //   and z_c is the (1−c)-quantile of the standard normal (positive).
  const mean = dailyLogReturns.reduce((s, r) => s + r, 0) / n
  const variance = dailyLogReturns.reduce((s, r) => s + (r - mean) ** 2, 0) / Math.max(1, n - 1)
  const dailyStd = Math.sqrt(Math.max(0, variance))
  const annualizedVol = dailyStd * Math.sqrt(252)
  const zScore = -normalQuantile(alpha)  // positive z-score for left tail
  const paramVaR = zScore * dailyStd * Math.sqrt(horizon) - mean * horizon

  return {
    confidence: confidenceLevel,
    horizon,
    historicalCVaR: Math.max(0, histCVaR),
    historicalVaR: Math.max(0, histVaR),
    parametricVaR: Math.max(0, paramVaR),
    annualizedVol,
    observations: n,
    tailObservations: tailReturns.length,
    horizonScaling: horizon === 1 ? 'none' : 'sqrt-time-iid',
  }
}

export interface PortfolioVaR {
  var95_1d: VaRResult | null
  var99_1d: VaRResult | null
  var95_10d: VaRResult | null
  var99_10d: VaRResult | null
  /**
   * Summary table for display. Expected Shortfall leads. A refused cell is
   * '—' and `reason` says why; it is never 'N/A' without one.
   */
  summary: Array<{
    label: string
    cvar: string
    historicalVaR: string
    parametricVaR: string
    reason: string | null
  }>
}

/**
 * Compute the institutional VaR table from portfolio daily returns:
 * 95%/99% × 1-day/10-day, each gated as `computeVaR` gates it.
 */
export function computePortfolioVaR(dailyLogReturns: number[]): PortfolioVaR {
  const var95_1d = computeVaR(dailyLogReturns, 0.95, 1)
  const var99_1d = computeVaR(dailyLogReturns, 0.99, 1)
  const var95_10d = computeVaR(dailyLogReturns, 0.95, 10)
  const var99_10d = computeVaR(dailyLogReturns, 0.99, 10)

  const pct = (x: number) => `${(x * 100).toFixed(2)}%`
  const row = (label: string, v: VaRResult | null, c: number, h: number) => ({
    label,
    cvar: v ? pct(v.historicalCVaR) : '—',
    historicalVaR: v ? pct(v.historicalVaR) : '—',
    parametricVaR: v ? pct(v.parametricVaR) : '—',
    reason: v ? null : varRefusalReason(dailyLogReturns, c, h),
  })

  const summary = [
    row('VaR 95% (1-day)', var95_1d, 0.95, 1),
    row('VaR 99% (1-day)', var99_1d, 0.99, 1),
    row('VaR 95% (10-day)', var95_10d, 0.95, 10),
    row('VaR 99% (10-day)', var99_10d, 0.99, 10),
  ]

  return { var95_1d, var99_1d, var95_10d, var99_10d, summary }
}

// ─── Likelihood-ratio helpers ────────────────────────────────────────────────

/**
 * count · ln(prob) with the 0·ln0 = 0 convention. Needed explicitly:
 * `0 * Math.log(0)` is NaN in IEEE arithmetic, not 0.
 */
function xlogp(count: number, prob: number): number {
  return count === 0 ? 0 : count * Math.log(prob)
}

/**
 * χ²₁ critical values by significance level. Closed form: the χ²₁ quantile
 * is z², z the two-sided standard-normal quantile — 1.6449² = 2.7055,
 * 1.9600² = 3.8415, 2.5758² = 6.6349.
 */
const CHI_SQ_1_CRIT: ReadonlyArray<readonly [number, number]> = [
  [0.10, 2.7055], [0.05, 3.8415], [0.01, 6.6349],
]

/**
 * χ²₂ critical values by significance level. Closed form: the χ²₂ upper
 * quantile is −2·ln(level) — 4.6052, 5.9915, 9.2103.
 */
const CHI_SQ_2_CRIT: ReadonlyArray<readonly [number, number]> = [
  [0.10, 4.6052], [0.05, 5.9915], [0.01, 9.2103],
]

function critFor(table: ReadonlyArray<readonly [number, number]>, level: number): number | null {
  const hit = table.find(([a]) => a === level)
  return hit ? hit[1] : null
}

function unknownLevelReason(level: number): string {
  return `no χ² critical value on record for significance level ${level} (known: 0.10, 0.05, 0.01)`
}

/** Kupiec LR_POF for 0 ≤ x ≤ N, N ≥ 1, with the 0·ln0 = 0 convention. */
function kupiecLR(x: number, N: number, p: number): number {
  const pHat = x / N
  const lnL0 = xlogp(N - x, 1 - p) + xlogp(x, p)
  const lnL1 = xlogp(N - x, 1 - pHat) + xlogp(x, pHat)
  // LR ≥ 0 analytically; clamp the −1e-15 rounding residue at p̂ = p.
  return Math.max(0, -2 * (lnL0 - lnL1))
}

/**
 * The breach counts x ∈ [0, N] at which the Kupiec test does NOT reject.
 * LR_POF is convex in x with its minimum at x = Np, so the set is an
 * interval; null if it is empty.
 */
function kupiecNonRejectionRegion(N: number, p: number, crit: number): { min: number; max: number } | null {
  let min = -1, max = -1
  for (let x = 0; x <= N; x++) {
    if (kupiecLR(x, N, p) <= crit) {
      if (min < 0) min = x
      max = x
    }
  }
  return min < 0 ? null : { min, max }
}

// ─── Kupiec POF ──────────────────────────────────────────────────────────────

export interface KupiecResult {
  /** False when no verdict exists; `reason` then says why. */
  testable: boolean
  reason: string | null
  /** LR_POF, or null when untestable. */
  lr: number | null
  /** χ²₁ critical value at the requested level; null for an unknown level. */
  chiSqCrit: number | null
  /** The verdict; null — never false — when untestable. */
  reject: boolean | null
  /**
   * Which side rejected: too many breaches (VaR understates risk) or too few
   * (VaR overstates it — also a mis-specified model). Null when not rejected.
   */
  direction: 'too-many-breaches' | 'too-few-breaches' | null
  /** Model's breach rate p = 1 − c; null for an invalid confidence level. */
  expectedRate: number | null
  /** x / N, or null when N = 0. */
  observedRate: number | null
  /**
   * Breach counts that would NOT reject at this N, p and level. Report it
   * with the verdict: at N = 250, 99%, it is {1..6} — a one-year back-test
   * cannot distinguish a 1% model from a 2% one.
   */
  nonRejectionRegion: { min: number; max: number } | null
}

/**
 * Kupiec (1995) Proportion-of-Failures (POF) likelihood-ratio test for VaR
 * model adequacy.
 *
 * Hypothesis test:
 *   H₀: breach probability equals the model's expected rate p = 1 − c
 *   H₁: it does not (the model is too aggressive OR too conservative)
 *
 * Test statistic (likelihood-ratio, asymptotically χ²₁ under H₀):
 *   LR_POF = −2 ln[ (1−p)^(N−x) · p^x / ((1−p̂)^(N−x) · p̂^x) ],  p̂ = x/N
 * with the 0·ln0 = 0 convention (Kupiec 1995; Jorion 2007 ch. 6), so the
 * boundary counts are ordinary cases, not "degenerate" ones:
 *   x = 0 → LR = −2N·ln(1−p)    (5.025 at N = 250, p = 1%: rejects)
 *   x = N → LR = −2N·ln(p)      (9210.3 at N = 1000, p = 1%: rejects)
 *
 * Decision rule: reject H₀ if LR_POF > χ²₁ critical value at `alpha`.
 *
 * Untestable (testable: false, lr/reject null) when N = 0, when the counts
 * are not integers with 0 ≤ x ≤ N, when the confidence level is not in
 * (0, 1), or when `alpha` has no critical value on record — the test does
 * not substitute a different level for the one requested.
 *
 * The χ² approximation is coarse at small N: at N = 250, 99%, the exact
 * rejection probability under H₀ is ≈ 9.5%, not 5% (see
 * `kupiecRejectionProbability`).
 *
 * @param breaches  Number of observed VaR breaches (loss > VaR)
 * @param total     Number of EVALUATED test-window observations
 * @param confidenceLevel  The model's confidence level (0.99 → p = 0.01)
 * @param alpha     Significance level: 0.10, 0.05 or 0.01
 */
export function kupiecPOFTest(
  breaches: number,
  total: number,
  confidenceLevel = 0.99,
  alpha = 0.05,
): KupiecResult {
  const chiSqCrit = critFor(CHI_SQ_1_CRIT, alpha)
  const validLevel = Number.isFinite(confidenceLevel) && confidenceLevel > 0 && confidenceLevel < 1
  const p = validLevel ? 1 - confidenceLevel : null
  const N = total
  const x = breaches
  const validCounts = Number.isInteger(N) && Number.isInteger(x) && N >= 0 && x >= 0 && x <= N
  const observedRate = validCounts && N > 0 ? x / N : null

  const untestable = (reason: string): KupiecResult => ({
    testable: false, reason, lr: null, chiSqCrit, reject: null, direction: null,
    expectedRate: p, observedRate, nonRejectionRegion: null,
  })

  if (p === null) return untestable(`confidence level ${confidenceLevel} is not in (0, 1)`)
  if (!validCounts) return untestable(`breaches ${x} / total ${N} are not integer counts with 0 ≤ breaches ≤ total`)
  if (N === 0) return untestable('no evaluated days — nothing was tested')
  if (chiSqCrit === null) return untestable(unknownLevelReason(alpha))

  const lr = kupiecLR(x, N, p)
  const reject = lr > chiSqCrit
  return {
    testable: true,
    reason: null,
    lr,
    chiSqCrit,
    reject,
    direction: reject ? (x / N > p ? 'too-many-breaches' : 'too-few-breaches') : null,
    expectedRate: p,
    observedRate,
    nonRejectionRegion: kupiecNonRejectionRegion(N, p, chiSqCrit),
  }
}

/**
 * Exact probability that the Kupiec test rejects when the TRUE breach rate is
 * `trueBreachRate`: 1 − Σ_{x ∈ non-rejection region} Binom(x; N, q). At
 * q = 1 − c it is the test's actual size; at q > 1 − c it is its power.
 * The pmf is accumulated in logs by the recurrence
 *   ln P(x+1) = ln P(x) + ln(N−x) − ln(x+1) + ln q − ln(1−q),
 * so no factorials overflow.
 *
 * Returns null when N is not a positive integer, a rate is not in (0, 1),
 * or `alpha` has no critical value on record.
 */
export function kupiecRejectionProbability(
  total: number,
  confidenceLevel: number,
  trueBreachRate: number,
  alpha = 0.05,
): number | null {
  const crit = critFor(CHI_SQ_1_CRIT, alpha)
  if (crit === null || !Number.isInteger(total) || total < 1) return null
  if (!(confidenceLevel > 0 && confidenceLevel < 1)) return null
  if (!(trueBreachRate > 0 && trueBreachRate < 1)) return null
  const region = kupiecNonRejectionRegion(total, 1 - confidenceLevel, crit)
  if (region === null) return 1
  const q = trueBreachRate
  const step = Math.log(q) - Math.log(1 - q)
  let logPmf = total * Math.log(1 - q)
  let accept = 0
  for (let x = 0; x <= region.max; x++) {
    if (x >= region.min) accept += Math.exp(logPmf)
    logPmf += Math.log(total - x) - Math.log(x + 1) + step
  }
  return Math.min(1, Math.max(0, 1 - accept))
}

// ─── Christoffersen independence ─────────────────────────────────────────────

export interface ChristoffersenResult {
  testable: boolean
  reason: string | null
  /** LR_ind, or null when untestable. */
  lr: number | null
  chiSqCrit: number | null
  reject: boolean | null
  /** First-order Markov transition counts n_ij (state i at t−1 → j at t). */
  transitions: { n00: number; n01: number; n10: number; n11: number }
}

/**
 * Christoffersen (1998) test of independence of VaR breaches.
 *
 * Breaches are modelled as a first-order Markov chain with transition counts
 * n_ij (i = yesterday's state, j = today's; 1 = breach). With
 *   π₀ = n01/(n00+n01),  π₁ = n11/(n10+n11),  π = (n01+n11)/(N−1),
 *   LR_ind = −2 ln[ (1−π)^(n00+n10) π^(n01+n11)
 *                   / ((1−π₀)^n00 π₀^n01 (1−π₁)^n10 π₁^n11) ]
 * which is asymptotically χ²₁ under independence, using 0·ln0 = 0.
 * Rejection means breaches cluster (or alternate) — a model can pass Kupiec
 * on the count while failing exactly when losses arrive together.
 *
 * Untestable when there are fewer than two observations, or when every
 * transition lands in the same state (no breach at all after the first day,
 * or a breach every day): with π ∈ {0, 1} there is no variation from which
 * to estimate dependence.
 *
 * Citation: Christoffersen, P. F. (1998). "Evaluating Interval Forecasts."
 *           International Economic Review, 39(4), 841–862.
 *
 * @param breachFlags  Consecutive daily breach indicators, oldest first
 * @param alpha        Significance level: 0.10, 0.05 or 0.01
 */
export function christoffersenIndependenceTest(
  breachFlags: readonly boolean[],
  alpha = 0.05,
): ChristoffersenResult {
  const chiSqCrit = critFor(CHI_SQ_1_CRIT, alpha)
  let n00 = 0, n01 = 0, n10 = 0, n11 = 0
  for (let t = 1; t < breachFlags.length; t++) {
    const prev = breachFlags[t - 1], cur = breachFlags[t]
    if (!prev && !cur) n00++
    else if (!prev && cur) n01++
    else if (prev && !cur) n10++
    else n11++
  }
  const transitions = { n00, n01, n10, n11 }
  const T = n00 + n01 + n10 + n11
  const untestable = (reason: string): ChristoffersenResult => ({
    testable: false, reason, lr: null, chiSqCrit, reject: null, transitions,
  })
  if (T < 1) return untestable('fewer than two observations — no transitions')
  const toBreach = n01 + n11
  if (toBreach === 0) return untestable('no breach after the first day — clustering cannot be assessed')
  if (toBreach === T) return untestable('a breach on every day — no variation to assess dependence')
  if (chiSqCrit === null) return untestable(unknownLevelReason(alpha))

  const pi = toBreach / T
  const pi0 = n00 + n01 > 0 ? n01 / (n00 + n01) : 0 // unused when its counts are 0
  const pi1 = n10 + n11 > 0 ? n11 / (n10 + n11) : 0
  const lnL0 = xlogp(n00 + n10, 1 - pi) + xlogp(toBreach, pi)
  const lnL1 = xlogp(n00, 1 - pi0) + xlogp(n01, pi0) + xlogp(n10, 1 - pi1) + xlogp(n11, pi1)
  const lr = Math.max(0, -2 * (lnL0 - lnL1))
  return { testable: true, reason: null, lr, chiSqCrit, reject: lr > chiSqCrit, transitions }
}

// ─── Back-test ───────────────────────────────────────────────────────────────

/**
 * The alternative at which `backtestVaR` reports Kupiec power: a model whose
 * true breach rate is this multiple of nominal. 2× is the alternative the
 * Q-161 diagnosis (RP-5) used to show the one-year test's weakness — a
 * reporting choice, not a regulatory constant.
 */
export const POWER_ALTERNATIVE_RATE_MULTIPLE = 2

export interface VaRBacktestResult {
  /** False when no verdict exists; `reason` then says why. */
  testable: boolean
  reason: string | null
  confidence: number
  lookback: number
  /** Days on which a VaR was actually estimated and compared. */
  evaluatedDays: number
  breaches: number
  /** = evaluatedDays. Kept for back-compat; it never counts skipped days. */
  total: number
  /** breaches / evaluatedDays, or null when nothing was evaluated. */
  breachRate: number | null
  /**
   * Legacy 3×-expected-rate rule. NO error control — it is not a test.
   * Null when untestable: a back-test that evaluated nothing is not a pass.
   */
  heuristicPass: boolean | null
  /** Kupiec (1995) POF — the coverage verdict, with its region. */
  kupiec: KupiecResult
  /**
   * Exact probability that this Kupiec test rejects a model whose true
   * breach rate is POWER_ALTERNATIVE_RATE_MULTIPLE × nominal. Null when
   * untestable or the alternative rate is ≥ 1.
   */
  power: { trueBreachRate: number; rejectionProbability: number } | null
  /** Christoffersen (1998) independence of the breach sequence. */
  christoffersen: ChristoffersenResult
  /**
   * Christoffersen (1998) conditional coverage LR_cc = LR_POF + LR_ind,
   * compared with the χ²₂ critical value at 5% (5.9915). Testable only when
   * both parts are. This is the textbook approximation: LR_POF is taken
   * over all N evaluated days and LR_ind over the N − 1 transitions, rather
   * than Christoffersen's exact likelihood conditioned on the first
   * observation; the two differ only by the first evaluated day's
   * contribution to LR_POF.
   */
  conditionalCoverage: { testable: boolean; lr: number | null; chiSqCrit: number | null; reject: boolean | null }
}

/**
 * Rolling-window VaR back-test with Kupiec (1995) and Christoffersen (1998)
 * verdicts.
 *
 * For each day i ≥ lookback, a 1-day historical VaR is estimated from the
 * preceding `lookback` returns and compared with day i's loss. ONLY days on
 * which a VaR was estimated are counted: a window below `computeVaR`'s
 * sample gate produces no VaR and no evaluated day. When no day is evaluated
 * the result is `testable: false` with a reason, and every verdict is null.
 * (Before Q-163, skipped days were counted in `total`, so a back-test that
 * estimated no VaR at all reported 0 breaches in 280 days and passed.)
 *
 * @param dailyLogReturns  Full return series, oldest first
 * @param confidenceLevel  VaR confidence level (default 0.99)
 * @param lookback         Rolling estimation window (default 252)
 */
export function backtestVaR(
  dailyLogReturns: number[],
  confidenceLevel = 0.99,
  lookback = 252,
): VaRBacktestResult {
  const flags: boolean[] = []
  let breaches = 0
  let reason: string | null = null

  if (!Number.isInteger(lookback) || lookback < 1) {
    reason = `lookback ${lookback} is not a whole number of days ≥ 1`
  } else if (dailyLogReturns.some(r => !Number.isFinite(r))) {
    reason = 'series contains a non-finite return'
  } else if (dailyLogReturns.length <= lookback) {
    reason = `series has ${dailyLogReturns.length} observations; a lookback of ${lookback} leaves no day to evaluate`
  } else {
    const gateReason = varRefusalReason(dailyLogReturns.slice(0, lookback), confidenceLevel, 1)
    if (gateReason !== null) {
      reason = `no VaR could be estimated on any ${lookback}-day window (${gateReason}), so no day was evaluated`
    } else {
      for (let i = lookback; i < dailyLogReturns.length; i++) {
        const result = computeVaR(dailyLogReturns.slice(i - lookback, i), confidenceLevel, 1)
        if (!result) continue // unreachable after the gate check; kept fail-closed
        const breach = -dailyLogReturns[i] > result.historicalVaR // loss beyond VaR
        flags.push(breach)
        if (breach) breaches++
      }
    }
  }

  const evaluatedDays = flags.length
  const kupiec = kupiecPOFTest(breaches, evaluatedDays, confidenceLevel)
  const christoffersen = christoffersenIndependenceTest(flags)
  const testable = evaluatedDays > 0 && kupiec.testable
  if (evaluatedDays === 0 && reason === null) reason = 'no evaluated days'
  if (reason === null && !kupiec.testable) reason = kupiec.reason

  const expectedRate = 1 - confidenceLevel
  const breachRate = evaluatedDays > 0 ? breaches / evaluatedDays : null
  const altRate = POWER_ALTERNATIVE_RATE_MULTIPLE * expectedRate
  const rejectionProbability = testable && altRate < 1
    ? kupiecRejectionProbability(evaluatedDays, confidenceLevel, altRate)
    : null

  const ccCrit = critFor(CHI_SQ_2_CRIT, 0.05)
  const ccTestable = kupiec.testable && christoffersen.testable && ccCrit !== null
  const ccLr = ccTestable ? (kupiec.lr as number) + (christoffersen.lr as number) : null

  return {
    testable,
    reason: testable ? null : reason,
    confidence: confidenceLevel,
    lookback,
    evaluatedDays,
    breaches,
    total: evaluatedDays,
    breachRate,
    heuristicPass: testable && breachRate !== null ? breachRate <= expectedRate * 3 : null,
    kupiec,
    power: rejectionProbability === null ? null : { trueBreachRate: altRate, rejectionProbability },
    christoffersen,
    conditionalCoverage: {
      testable: ccTestable,
      lr: ccLr,
      chiSqCrit: ccCrit,
      reject: ccLr === null || ccCrit === null ? null : ccLr > ccCrit,
    },
  }
}

// ─── Marginal VaR ────────────────────────────────────────────────────────────

/**
 * Marginal VaR contribution per position.
 * Measures how much adding (or removing) a position changes portfolio VaR.
 *
 * Inherits `computeVaR`'s sample gates: below them (e.g. < 250 returns at
 * 99%) the base VaR is null and the result is {} — no position gets a
 * marginal figure computed from an unsupported tail.
 *
 * @param portfolioReturns  Portfolio-level daily returns
 * @param positionReturns   Record of ticker -> daily returns (same length)
 *
 * Takes no weights: the derivative is estimated by perturbing the portfolio
 * series directly, so the current weight never enters. (Q-093 removed a
 * `weights` parameter that was accepted and ignored.)
 */
export function marginalVaR(
  portfolioReturns: number[],
  positionReturns: Record<string, number[]>,
  confidenceLevel = 0.99,
): Record<string, number> {
  const baseVaR = computeVaR(portfolioReturns, confidenceLevel, 1)
  if (!baseVaR) return {}

  const result: Record<string, number> = {}
  const epsilon = 0.01  // 1% weight shift

  for (const [ticker, returns] of Object.entries(positionReturns)) {
    if (returns.length !== portfolioReturns.length) continue

    // Proper weight perturbation: add epsilon × position return to the
    // original portfolio return series. This computes the actual marginal
    // effect of increasing the position weight by epsilon.
    const perturbedReturns = portfolioReturns.map((r, i) =>
      r + epsilon * returns[i],
    )
    const perturbedVaR = computeVaR(perturbedReturns, confidenceLevel, 1)
    if (!perturbedVaR) continue

    result[ticker] = (perturbedVaR.historicalVaR - baseVaR.historicalVaR) / epsilon
  }

  return result
}
