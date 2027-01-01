/**
 * Pairwise return correlation helpers for portfolio risk management.
 *
 * Phase 13 S2 (F1.7): correlation-adjusted Kelly sizing in portfolioBacktest
 * was documented + configured but never implemented. This module provides
 * the missing primitive.
 *
 * Reference:
 *   Thorp, E. O. (2006). "The Kelly Criterion in Blackjack, Sports Betting,
 *     and the Stock Market." Handbook of Asset and Liability Management 1,
 *     p385–428. (Correlation-adjusted Kelly formulation.)
 *   Maillard, S., Roncalli, T., Teiletche, J. (2010). "The Properties of
 *     Equally Weighted Risk Contribution Portfolios." JPM 36(4), p60–70.
 */

/**
 * Q-179: a series whose two-pass variance is not above this fraction of its
 * sum of squares is treated as constant, and its correlation as undefined
 * (null). The guard is equivalent to requiring kappa^2 < 1e20, where
 * kappa^2 = sum(x^2) / S is the condition number below.
 *
 * Why relative. Chan, Golub & LeVeque (1983), "Algorithms for Computing the
 * Sample Variance: Analysis and Recommendations", The American Statistician
 * 37(3), 242-247, bound the two-pass algorithm's relative error by terms in
 * n*u and n^2*kappa^2*u^2 (u = unit roundoff). For a constant series S = 0, so
 * what the algorithm returns is pure rounding, of order n^2 * u^2 * sum(x^2).
 * It scales with the data's magnitude, so no ABSOLUTE bound separates it from
 * real variation at every scale. Example: 60 x 0.001 gives an absolute
 * variance of 2.5e-35 (relative 4.2e-31) and correlated at -5.6e-17 with
 * anything under the old exact-zero guard; 60 x 10000.01 gives 1.8e-21
 * absolute, which an absolute bound would let through (tested).
 *
 * Margin (Q-179 red-team, worst relative variance over 15 constants): the
 * rounding floor is 2.0e-30 at n = 60, 2.3e-29 at n = 252, 8.0e-28 at
 * n = 1,260 and 6.3e-22 at n = 1e6. So 1e-20 sits 8.6 orders of magnitude
 * above it at n = 252 (the longest window any current caller uses), and above
 * it for n up to about 1e5.
 *
 * Domain: return series, or other data whose coefficient of variation is well
 * above 1e-10. The guard is not shift-invariant: a level of 1e4 moving by 1e-6
 * (relative std below 1e-10) is rejected although its Pearson correlation is
 * defined. A genuine relative variance of 5e-17 is measured (tested), so a
 * pegged price quoted to 4 decimals (relative variance ~3e-9) is too.
 */
export const CONSTANT_SERIES_RELATIVE_VARIANCE = 1e-20

/**
 * Pearson correlation coefficient between two equal-length return series.
 * Returns null when:
 *   - Series have different lengths
 *   - Either series has fewer than 2 elements
 *   - Either series is constant: its variance is not above
 *     CONSTANT_SERIES_RELATIVE_VARIANCE x its sum of squares, i.e. it is
 *     rounding error, not variation (Q-179; correlation undefined)
 */
export function pearsonCorrelation(a: number[], b: number[]): number | null {
  if (a.length !== b.length || a.length < 2) return null

  const n = a.length
  let sumA = 0
  let sumB = 0
  for (let i = 0; i < n; i++) {
    sumA += a[i]
    sumB += b[i]
  }
  const meanA = sumA / n
  const meanB = sumB / n

  let cov = 0
  let varA = 0
  let varB = 0
  let sumSqA = 0
  let sumSqB = 0
  for (let i = 0; i < n; i++) {
    const da = a[i] - meanA
    const db = b[i] - meanB
    cov += da * db
    varA += da * da
    varB += db * db
    sumSqA += a[i] * a[i]
    sumSqB += b[i] * b[i]
  }

  // Q-179: relative, not exact-zero (see CONSTANT_SERIES_RELATIVE_VARIANCE).
  // Written as !(x > bound) as belt-and-braces: a NaN variance would already
  // give a non-finite r, which the Number.isFinite check below rejects.
  if (!(varA > CONSTANT_SERIES_RELATIVE_VARIANCE * sumSqA)) return null
  if (!(varB > CONSTANT_SERIES_RELATIVE_VARIANCE * sumSqB)) return null
  const r = cov / Math.sqrt(varA * varB)
  return Number.isFinite(r) ? Math.max(-1, Math.min(1, r)) : null
}

/**
 * Compute the maximum pairwise correlation between a candidate return series
 * and a set of existing position return series.
 *
 * Fail-closed: returns null when the candidate or all peers have insufficient
 * data. Risk-management code should NOT assume "no correlation" when it
 * simply lacks the bars to measure — the conservative interpretation is
 * "unknown, treat as correlated for sizing." Callers (correlationAdjustedKelly)
 * shrink Kelly to zero on null.
 *
 * Returns 0 only when correlation is genuinely measurable AND maxes at 0
 * (truly uncorrelated portfolio).
 *
 * Previous implementation: `if (candidate.length < minWindow) return 0`
 * silently allowed full Kelly for candidates with <20 bars — a fail-OPEN
 * default that gave maximum size to the least-known position.
 */
export function maxCorrelationVsPeers(
  candidate: number[],
  peers: ReadonlyArray<number[]>,
  minWindow = 20,
): number | null {
  if (candidate.length < minWindow) return null
  // Phase 14 wave 7: track SIGNED maximum (most-positive rho) instead of |rho|.
  // Markowitz (1952) "Portfolio Selection": a negatively-correlated holding
  // is diversifying — it should NOT shrink Kelly. The prior implementation
  // used `Math.abs(rho)`, which conflated a +0.9 momentum overlap (real risk)
  // with a -0.7 gold-vs-equities hedge (variance reduction). Both got identical
  // sizing penalties, systematically blocking the additions that most reduce
  // portfolio variance.
  //
  // CAVEAT — tail-correlation flip: in extreme drawdowns, correlations often
  // spike toward +1 across the book (e.g., 2008, 2020-Mar). A historically
  // negative correlation provides less diversification than its long-run rho
  // suggests when you need it most. The 0.20 gate in correlationAdjustedKelly
  // is set conservatively to absorb some of this risk; if a future phase wants
  // a stricter "tail-aware" model, switch to signed but adjust the gate down.
  //
  // Reference: Markowitz, H. (1952). "Portfolio Selection." Journal of
  //            Finance 7(1), p77-91. Diversification benefit grows as
  //            correlation decreases (and is maximised at rho = -1).
  let maxRho = -Infinity
  let measured = false
  for (const peer of peers) {
    if (peer.length < minWindow) continue
    // Align tails — both series end at the same observation.
    const w = Math.min(candidate.length, peer.length)
    const a = candidate.slice(-w)
    const b = peer.slice(-w)
    const rho = pearsonCorrelation(a, b)
    if (rho == null) continue
    measured = true
    if (rho > maxRho) maxRho = rho
  }
  // If we couldn't measure correlation against ANY peer, return null —
  // the candidate is genuinely-isolated (e.g. brand-new portfolio with
  // no peers, or all peers are too short). Callers treat null per their
  // own fail-mode policy.
  if (!measured) return peers.length === 0 ? 0 : null
  return maxRho
}

/**
 * Adjust a Kelly fraction downward when the candidate is highly correlated
 * with existing portfolio positions (correlation-Kelly approximation).
 *
 * Continuous-at-gate semantics (previous version had a 20% jump at gate):
 *   - rho ≤ gate:  no shrinkage (returns kelly unchanged).
 *   - rho ∈ (gate, 1]: linearly shrink to zero at rho = 1.
 *       shrink_factor = (1 − rho) / (1 − gate)
 *     so at rho = gate the factor is 1.0 (continuous), and at rho = 1.0
 *     the factor is 0 (no allocation to a perfectly-correlated position).
 *   - rho == null (measurement impossible): fail-CLOSED — return 0.
 *     Risk-management code should not assume an unmeasured correlation
 *     is favourable.
 *
 * Reference: Thorp (2006) §5 — correlated bets reduce effective Kelly.
 *
 * @param kelly       Base Kelly fraction (typically halfKelly output).
 * @param maxRho      Max absolute pairwise correlation, or null if unmeasurable.
 * @param gate        Correlation threshold above which shrinking begins.
 *                    Default 0.20 (matches portfolioBacktest correlationGate).
 */
export function correlationAdjustedKelly(
  kelly: number,
  maxRho: number | null,
  gate = 0.20,
): number {
  if (!Number.isFinite(kelly) || kelly <= 0) return 0
  // Fail-closed on unmeasurable correlation — the candidate could be
  // perfectly correlated with the existing book and we'd never know.
  if (maxRho == null || !Number.isFinite(maxRho)) return 0
  if (maxRho <= gate) return kelly
  // Continuous linear shrink: at rho = gate → kelly; at rho = 1 → 0.
  const denom = Math.max(1e-9, 1 - gate)
  const factor = Math.max(0, (1 - maxRho) / denom)
  return Math.max(0, kelly * factor)
}
