/**
 * Win-rate confidence intervals that do not treat clustered trades as
 * independent — Q-167 (QV-2).
 *
 * WHY
 * ---
 * The portfolio win rate pools trades from ~55 instruments that trade the same
 * calendar. Trades entered in the same month ride the same market, so they are
 * not independent Bernoulli draws; an interval on the raw trade count is too
 * narrow (QV-2 measured iid Wilson 55.7–68.1% on n = 232 with 14 entries in
 * the busiest month). The interval here is Wilson's on a Kish effective sample.
 *
 * METHOD
 * ------
 * - Wilson, E. B. (1927). "Probable inference, the law of succession, and
 *   statistical inference." JASA 22(158):209–212. The score interval for a
 *   binomial proportion; well-behaved at 0 and 1 and for small n, unlike the
 *   Wald interval.
 * - Kish, L. (1965). *Survey Sampling*. Wiley, §11.7 — design effect for
 *   cluster samples, DEFF = 1 + (m̄ − 1)ρ, n_eff = n / DEFF. Implemented once
 *   in `./effectiveSampleSize` (size-weighted m̄, ρ clamped at 0, DEFF ≥ 1);
 *   reused here, not re-derived.
 *
 * The proportion p̂ = wins / n is unchanged; only the sample size the interval
 * is computed on shrinks. `effectiveSampleSize()` is NOT used directly because
 * it floors n_eff at 2 (a PSR requirement), which for n < 2 would report MORE
 * effective observations than trades; n / DEFF is used instead.
 */

import { designEffect, meanClusterSize } from './effectiveSampleSize'

/** Two-sided 95% normal quantile, Φ⁻¹(0.975). */
export const Z_95 = 1.959963984540054

export interface ProportionInterval {
  lo: number
  hi: number
}

/**
 * Wilson (1927) score interval for `wins` successes out of `n` trials, computed
 * on `sampleSize` (defaults to `n`; pass an effective sample size to widen it).
 * The point estimate is always wins / n.
 */
export function wilsonInterval(wins: number, n: number, sampleSize: number = n, z: number = Z_95): ProportionInterval {
  if (!(n > 0) || !(sampleSize > 0) || wins < 0 || wins > n) {
    throw new RangeError(`wilsonInterval: need 0 <= wins <= n, n > 0, sampleSize > 0; got wins=${wins} n=${n} sampleSize=${sampleSize}`)
  }
  const p = wins / n
  const m = sampleSize
  const z2 = z * z
  const denom = 1 + z2 / m
  const centre = (p + z2 / (2 * m)) / denom
  const half = (z / denom) * Math.sqrt((p * (1 - p)) / m + z2 / (4 * m * m))
  // At p̂ = 0 (resp. 1) the bound is exactly 0 (resp. 1); the two terms are
  // equal algebraically but can differ by an ulp, so pin the exact value.
  return {
    lo: wins === 0 ? 0 : Math.max(0, centre - half),
    hi: wins === n ? 1 : Math.min(1, centre + half),
  }
}

/** Number of entries per calendar month (YYYY-MM of an ISO date), in no particular order. */
export function monthClusterSizes(isoDates: readonly string[]): number[] {
  const counts = new Map<string, number>()
  for (const d of isoDates) {
    const k = d.slice(0, 7)
    counts.set(k, (counts.get(k) ?? 0) + 1)
  }
  return [...counts.values()]
}

export interface ClusteredWinRateInterval {
  /** Trades (closed round trips) the win rate is computed on. */
  n: number
  wins: number
  /** Size-weighted mean trades per cluster (Σm²/Σm). 1 ⇔ no two trades share a cluster. */
  meanClusterSize: number
  /** Number of clusters (calendar months with at least one entry). */
  clusters: number
  /** Intra-cluster correlation used; null when it could not be estimated. */
  rho: number | null
  /** Kish design effect; null when ρ was needed and unknown. */
  designEffect: number | null
  /** n / DEFF; null when ρ was needed and unknown. */
  nEff: number | null
  /** Wilson on the raw n — too narrow when trades cluster; shown for comparison only. */
  iidLo: number
  iidHi: number
  /** Wilson on n_eff — the interval to read. Null (MISSING) when ρ is unknown and trades share clusters. */
  lo: number | null
  hi: number | null
}

/**
 * Win-rate interval adjusted for clustering of trades in calendar time.
 *
 * When every trade is alone in its cluster, m̄ = 1 and DEFF = 1 whatever ρ is,
 * so the adjusted interval equals plain Wilson. When trades share clusters and
 * ρ is unknown, the adjusted interval is null — reporting the iid interval in
 * its place would be the narrow number this exists to replace.
 */
export function clusteredWinRateInterval(input: {
  wins: number
  n: number
  clusterSizes: readonly number[]
  rho: number | null
  z?: number
}): ClusteredWinRateInterval | null {
  const { wins, n, clusterSizes, rho } = input
  const z = input.z ?? Z_95
  if (n === 0) return null
  const total = clusterSizes.reduce((a, b) => a + b, 0)
  if (total !== n) {
    throw new RangeError(`clusteredWinRateInterval: cluster sizes sum to ${total}, expected n = ${n}`)
  }
  const iid = wilsonInterval(wins, n, n, z)
  const mBar = meanClusterSize(clusterSizes)
  const clusters = clusterSizes.filter((m) => m > 0).length
  const base = { n, wins, meanClusterSize: mBar, clusters, rho, iidLo: iid.lo, iidHi: iid.hi }
  if (mBar <= 1) {
    return { ...base, designEffect: 1, nEff: n, lo: iid.lo, hi: iid.hi }
  }
  if (rho == null || !Number.isFinite(rho)) {
    return { ...base, designEffect: null, nEff: null, lo: null, hi: null }
  }
  const deff = designEffect(mBar, rho)
  const nEff = n / deff
  if (deff === 1) {
    return { ...base, designEffect: 1, nEff: n, lo: iid.lo, hi: iid.hi }
  }
  const adj = wilsonInterval(wins, n, nEff, z)
  return { ...base, designEffect: deff, nEff, lo: adj.lo, hi: adj.hi }
}
