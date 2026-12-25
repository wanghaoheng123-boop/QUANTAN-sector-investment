/**
 * Effective sample size under clustering — the Kish design effect.
 *
 * WHY THIS EXISTS
 * ---------------
 * `Q-081` corrected the Deflated Sharpe Ratio from a pooled OVERLAPPING trade
 * series (n=3394) to a per-instrument NON-OVERLAPPING one (n=345), which moved
 * the published headline from a saturated 1.0000 to 0.4858. Adversarial
 * validation then showed 345 is still far too flattering, because de-overlapping
 * fixes only the WITHIN-instrument dependence:
 *
 *   56 names, many in the same sector, trading the same 2021-2026 window, have
 *   strongly correlated returns on the same dates. Trades that share a calendar
 *   block are not independent observations — they are one bet on the market
 *   placed 9 times.
 *
 * The sample spans ~49 occupied 21-bar blocks. Counting 345 "observations" over
 * ~49 periods of market time is the same category error as counting 3394
 * overlapping trades over 345 independent ones, one level up.
 *
 * METHOD
 * ------
 * Kish's design effect for cluster sampling (Kish, *Survey Sampling*, 1965,
 * §11.7; standard in the clustered-standard-error literature, e.g. Cameron &
 * Miller 2015, "A Practitioner's Guide to Cluster-Robust Inference", JHR 50(2)):
 *
 *     DEFF   = 1 + (m̄ − 1) · ρ
 *     n_eff  = n / DEFF
 *
 * where `m̄` is the size-weighted mean cluster size and `ρ` the intra-cluster
 * correlation. Here a cluster is a calendar block of one holding period, and `ρ`
 * is estimated by the mean pairwise correlation of instrument daily returns.
 *
 * Size-weighting `m̄` matters: with unequal clusters the plain mean understates
 * the effect, because the large clusters contain most of the observations.
 */

/** Size-weighted mean cluster size: Σm² / Σm, not Σm / k. */
export function meanClusterSize(sizes: readonly number[]): number {
  const valid = sizes.filter((m) => m > 0)
  if (valid.length === 0) return 0
  const sum = valid.reduce((a, b) => a + b, 0)
  const sumSq = valid.reduce((a, b) => a + b * b, 0)
  return sumSq / sum
}

/**
 * Kish design effect. Clamped at >= 1: a design effect below one would claim
 * clustering ADDS information, which it cannot. Negative `rho` (diversifying
 * clusters) is treated as zero for the same reason — this is a correction that
 * may only ever make the sample smaller, never larger, so it cannot flatter.
 */
export function designEffect(meanSize: number, rho: number): number {
  if (!Number.isFinite(meanSize) || !Number.isFinite(rho)) return 1
  return Math.max(1, 1 + (meanSize - 1) * Math.max(0, rho))
}

/** Effective sample size. Never exceeds `n`, never below 2 (PSR needs T >= 2). */
export function effectiveSampleSize(n: number, meanSize: number, rho: number): number {
  if (n <= 0) return 0
  const deff = designEffect(meanSize, rho)
  return Math.max(2, Math.min(n, n / deff))
}

/** Pearson correlation. Returns null when either series is constant. */
export function correlation(a: readonly number[], b: readonly number[]): number | null {
  const n = Math.min(a.length, b.length)
  if (n < 3) return null
  let sa = 0
  let sb = 0
  for (let i = 0; i < n; i++) {
    sa += a[i]
    sb += b[i]
  }
  const ma = sa / n
  const mb = sb / n
  let num = 0
  let da = 0
  let db = 0
  for (let i = 0; i < n; i++) {
    const x = a[i] - ma
    const y = b[i] - mb
    num += x * y
    da += x * x
    db += y * y
  }
  if (!(da > 0) || !(db > 0)) return null
  return num / Math.sqrt(da * db)
}

/**
 * Mean pairwise correlation across series, aligned on a common date index.
 * This is the `rho` estimator for `designEffect`.
 */
export function meanPairwiseCorrelation(series: readonly (readonly number[])[]): number | null {
  const usable = series.filter((s) => s.length >= 3)
  if (usable.length < 2) return null
  let total = 0
  let pairs = 0
  for (let i = 0; i < usable.length; i++) {
    for (let j = i + 1; j < usable.length; j++) {
      const r = correlation(usable[i], usable[j])
      if (r != null && Number.isFinite(r)) {
        total += r
        pairs++
      }
    }
  }
  return pairs === 0 ? null : total / pairs
}

/** Saturday or Sunday, for a UTC calendar day (YYYY-MM-DD). */
export const isWeekendDay = (day: string): boolean => {
  const weekday = new Date(`${day}T00:00:00Z`).getUTCDay()
  return weekday === 0 || weekday === 6
}

/**
 * The calendars that say which days are trading days: those without a weekend
 * date. A round-the-clock instrument (BTC) also has a bar on exchange holidays,
 * so its dates cannot. When every instrument trades round the clock, all count.
 */
export function regularCalendars<T>(members: readonly T[], datesOf: (member: T) => readonly string[]): readonly T[] {
  const regular = members.filter((member) => !datesOf(member).some(isWeekendDay))
  return regular.length > 0 ? regular : members
}

/**
 * Ordinal of each date on the TRADING-DAY axis — the clustering axis for
 * `holdingPeriodBlockSizes`. Moved here from `scripts/benchmark-signals.ts`
 * (Q-167 F1) so the benchmark's DSR and /api/backtest's win-rate interval
 * cluster on one definition instead of two.
 *
 * Trading days are numbered 0, 1, 2, … in date order: the weekdays on which an
 * instrument with regular hours has a bar, and every weekday before their first
 * and after their last bar, where nothing tells a holiday. Any other date (a
 * weekend, or an exchange holiday on which only crypto trades) is CARRIED FORWARD to the
 * preceding trading day's ordinal, not skipped: skipping would drop those trades
 * from the cluster-size denominator while `n` stayed the same, inflating n_eff.
 * The axis must be trading days, not calendar days: on a calendar axis a
 * "61-bar" block spans ~42 trading days, clusters come out too small and n_eff
 * too generous. The benchmark's first implementation made exactly that error;
 * until Q-190 a holiday with a BTC bar (52 in the fixtures) still made a part of it.
 *
 * `calendars` holds the dates of EACH instrument, as UTC calendar days
 * (YYYY-MM-DD): merged into one list, nothing tells crypto's holidays from
 * trading days. Weekday is taken in UTC.
 */
export function tradingDayOrdinals(calendars: readonly (readonly string[])[]): Map<string, number> {
  const axis = [...new Set(calendars.flat())].sort()
  const withBars = calendars.filter((dates) => dates.length > 0)
  const regular = new Set(regularCalendars(withBars, (dates) => dates).flat())
  const covered = axis.filter((d) => regular.has(d))
  const isTradingDay = (d: string) => !isWeekendDay(d) && (regular.has(d) || d < covered[0] || d > covered[covered.length - 1])
  const tradingOrdinal = new Map(axis.filter(isTradingDay).map((d, i) => [d, i]))
  const ordByDate = new Map<string, number>()
  let carried = 0
  for (const d of axis) {
    const own = tradingOrdinal.get(d)
    if (own !== undefined) carried = own
    ordByDate.set(d, carried)
  }
  return ordByDate
}

/**
 * Cluster sizes for the Kish design effect: trades per block of `blockBars`
 * trading days, the block being `floor(ordinal / blockBars)` — "a calendar
 * block of one holding period" (module docstring). Pass `blockBars` = the
 * holding period in bars (hold + 1 for a T+1 entry and exit).
 *
 * `unmapped` counts trade dates absent from the axis. Callers must fail closed
 * on it: an unmapped trade shrinks the cluster denominator while n is
 * unchanged, which is an error in the flattering direction.
 */
export function holdingPeriodBlockSizes(
  tradeDates: readonly string[],
  ordinals: ReadonlyMap<string, number>,
  blockBars: number,
): { sizes: number[]; unmapped: number } {
  const blockCounts = new Map<number, number>()
  let unmapped = 0
  for (const d of tradeDates) {
    const ord = ordinals.get(d)
    if (ord === undefined) {
      unmapped++
      continue
    }
    const block = Math.floor(ord / blockBars)
    blockCounts.set(block, (blockCounts.get(block) ?? 0) + 1)
  }
  return { sizes: [...blockCounts.values()], unmapped }
}
