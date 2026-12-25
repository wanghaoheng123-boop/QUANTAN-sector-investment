/**
 * Portfolio diversification metrics.
 *
 * - Correlation matrix and average pairwise correlation
 * - Herfindahl-Hirschman Index (HHI) — concentration measure
 * - Sector exposure breakdown
 * - Diversification ratio (weighted avg vol / portfolio vol)
 *
 * FAIL-CLOSED CONTRACT (Q-163), for `correlationMatrix`, `herfindahlIndex`
 * and `diversificationRatio`: an unmeasurable quantity is null with a
 * reason or warning — never 0 ("uncorrelated"), never 1 ("no
 * diversification"). Every estimate that combines series uses ONE common
 * window, so all cells and both halves of a ratio come from the same days.
 * NOT covered: `sectorExposure` drops shorts and does not validate weights
 * (backlog).
 *
 * ALIGNMENT. Inputs are undated `number[]`, so a date join is impossible
 * here. Every series is taken to END ON THE SAME DATE (tail alignment); when
 * lengths differ the result carries a warning saying so. A caller holding
 * dated data must join on dates before calling.
 */

import { pearsonCorrelation } from '@/lib/quant/correlation'

/**
 * Minimum common observations for a correlation, covariance or DR estimate.
 * Policy, matching the repo's existing minimum for a correlation estimate
 * (`maxCorrelationVsPeers` in lib/quant/correlation.ts, `minWindow = 20`).
 * It is a floor, not a guarantee of precision: near ρ = 0 the standard error
 * of a sample correlation is ≈ 1/√(n−1), about 0.23 at n = 20.
 */
export const MIN_CORRELATION_OVERLAP = 20

/**
 * A series is treated as having NO variance when its centred sum of squares
 * is at most this fraction of its raw sum of squares — i.e. its standard
 * deviation is under 1e-6 of its RMS level. That is far above two-pass
 * rounding error (relative error ≲ (nε)², ~5e-24 at n = 10⁴, ε = 2.2e-16;
 * Chan, Golub & LeVeque 1983) and far below any traded return series.
 * Replaces the exact `var <= 0` guard, under which a constant 0.1% series
 * reported ρ = −4.1e-17 — "uncorrelated" — instead of undefined.
 */
export const RELATIVE_VARIANCE_TOLERANCE = 1e-12

/** Gross-exposure drift from 1 that HHI reports (same tolerance as stressTest). */
const WEIGHT_SUM_TOLERANCE = 1e-6

/** True when `xs` has no measurable variance (see RELATIVE_VARIANCE_TOLERANCE). */
function hasNoVariance(xs: readonly number[]): boolean {
  const n = xs.length
  if (n < 2) return true
  const mean = xs.reduce((s, x) => s + x, 0) / n
  let centred = 0, raw = 0
  for (const x of xs) { centred += (x - mean) ** 2; raw += x * x }
  return centred <= RELATIVE_VARIANCE_TOLERANCE * raw
}

export interface CorrelationMatrix {
  tickers: string[]
  /**
   * [i][j] = correlation between tickers[i] and tickers[j] on the common
   * window; null when either series is too short, has no variance, or
   * contains a non-finite return. The
   * diagonal is 1 for a measurable series and null otherwise.
   */
  matrix: (number | null)[][]
  /** Length of the common (tail-aligned) window; 0 when nothing was measurable. */
  observations: number
  /** Null when there are no pairs, or when ANY pair is unmeasurable. */
  avgPairwiseCorr: number | null
  maxCorr: { tickers: [string, string]; corr: number } | null
  minCorr: { tickers: [string, string]; corr: number } | null
  warnings: string[]
}

/**
 * Pairwise Pearson correlation matrix on ONE common window.
 *
 * Every measurable series is cut to the same last L = min(lookback, shortest
 * measurable length) observations, so the matrix is the sample correlation
 * of a single data matrix (positive semi-definite), not a patchwork of
 * per-pair windows. A series with fewer than MIN_CORRELATION_OVERLAP
 * observations, with no variance, or with a non-finite return in the
 * lookback window has a null row and column. The summary
 * statistics are null whenever any pair is null: an average over the pairs
 * that happened to be measurable is not the book's average.
 */
export function correlationMatrix(
  returnSeries: Record<string, number[]>,
  lookback = 60,
): CorrelationMatrix {
  const tickers = Object.keys(returnSeries)
  const n = tickers.length
  const warnings: string[] = []
  const matrix: (number | null)[][] = Array.from({ length: n }, () => new Array<number | null>(n).fill(null))
  const empty = (): CorrelationMatrix => ({
    tickers, matrix, observations: 0, avgPairwiseCorr: null, maxCorr: null, minCorr: null, warnings,
  })

  if (!Number.isInteger(lookback) || lookback < MIN_CORRELATION_OVERLAP) {
    warnings.push(`lookback ${lookback} is below the minimum overlap of ${MIN_CORRELATION_OVERLAP} observations; no correlation computed.`)
    return empty()
  }

  const sliced = tickers.map(t => returnSeries[t].slice(-lookback))
  const short = tickers.filter((_, i) => sliced[i].length < MIN_CORRELATION_OVERLAP)
  if (short.length > 0) {
    warnings.push(
      `${short.join(', ')}: fewer than the minimum ${MIN_CORRELATION_OVERLAP} observations; ` +
      `correlations involving them are null.`,
    )
  }
  const nonFinite = tickers.filter((_, i) => sliced[i].some(r => !Number.isFinite(r)))
  if (nonFinite.length > 0) {
    warnings.push(
      `${nonFinite.join(', ')}: non-finite return (NaN or ±Infinity) in the lookback window; ` +
      `correlations involving them are null.`,
    )
  }
  const eligible = tickers.map((_, i) => i).filter(
    i => sliced[i].length >= MIN_CORRELATION_OVERLAP && !nonFinite.includes(tickers[i]),
  )
  if (eligible.length === 0) return empty()

  const L = Math.min(...eligible.map(i => sliced[i].length))
  if (eligible.some(i => sliced[i].length !== L)) {
    warnings.push(
      `Series lengths differ; undated arrays are tail-aligned (assumed to end on the same date) ` +
      `and every correlation uses the common last ${L} observations.`,
    )
  }
  const windows = tickers.map((_, i) => sliced[i].slice(-L))
  const flat = eligible.filter(i => hasNoVariance(windows[i]))
  if (flat.length > 0) {
    warnings.push(
      `${flat.map(i => tickers[i]).join(', ')}: no measurable variance in the window; ` +
      `correlation is undefined and reported as null, not 0.`,
    )
  }
  const measurable = new Set(eligible.filter(i => !flat.includes(i)))

  let corrSum = 0, measured = 0
  let maxCorr: CorrelationMatrix['maxCorr'] = null
  let minCorr: CorrelationMatrix['minCorr'] = null
  for (let i = 0; i < n; i++) {
    if (measurable.has(i)) matrix[i][i] = 1
    for (let j = i + 1; j < n; j++) {
      if (!measurable.has(i) || !measurable.has(j)) continue
      const c = pearsonCorrelation(windows[i], windows[j])
      matrix[i][j] = c
      matrix[j][i] = c
      if (c === null) continue
      corrSum += c
      measured++
      if (maxCorr === null || c > maxCorr.corr) maxCorr = { tickers: [tickers[i], tickers[j]], corr: c }
      if (minCorr === null || c < minCorr.corr) minCorr = { tickers: [tickers[i], tickers[j]], corr: c }
    }
  }

  const pairs = (n * (n - 1)) / 2
  const observations = measurable.size > 0 ? L : 0
  if (pairs === 0) {
    warnings.push('Fewer than two tickers — no pairwise correlations.')
    return { tickers, matrix, observations, avgPairwiseCorr: null, maxCorr: null, minCorr: null, warnings }
  }
  if (measured < pairs) {
    warnings.push(`${pairs - measured} of ${pairs} pair(s) unmeasurable; summary correlations are null.`)
    return { tickers, matrix, observations, avgPairwiseCorr: null, maxCorr: null, minCorr: null, warnings }
  }
  return { tickers, matrix, observations, avgPairwiseCorr: corrSum / measured, maxCorr, minCorr, warnings }
}

/**
 * Interpretation bands on normalised HHI. Uncalibrated house heuristics with
 * no published source; normalised HHI measures inequality of weights
 * relative to n, so ANY equal-weight book — even n = 2 — reads 'diversified'.
 */
const HHI_CONCENTRATED_ABOVE = 0.6
const HHI_MODERATE_ABOVE = 0.3

export interface HerfindahlResult {
  /** Σ sᵢ² on gross-normalised shares sᵢ = |wᵢ| / Σ|wⱼ|; null when undefined. */
  hhi: number | null
  /** (HHI − 1/n) / (1 − 1/n); 1 for a single position. */
  normalizedHHI: number | null
  /** 1 / HHI — the equivalent number of equal-weight positions. */
  effectiveN: number | null
  interpretation: 'concentrated' | 'moderate' | 'diversified' | null
  /** Σ|wᵢ| over non-zero weights. */
  grossExposure: number | null
  /** Σwᵢ — differs from gross when the book holds shorts. */
  netExposure: number | null
  /** Count of non-zero weights, long and short. */
  positions: number
  warnings: string[]
}

/**
 * Herfindahl–Hirschman Index of portfolio concentration (Herfindahl 1950;
 * Hirschman 1945), computed on GROSS-NORMALISED shares sᵢ = |wᵢ| / Σ|wⱼ|.
 *   - HHI = 1   → one position
 *   - HHI = 1/n → n equal positions; effectiveN = 1/HHI
 *
 * Normalising makes the index a property of the book's shape, not of its
 * leverage: {a:.25, b:.25} is two equal positions (effectiveN 2), not eight.
 * Shorts are counted by magnitude and reported through gross/net exposure
 * with a warning, never dropped. An empty book or a non-finite weight has
 * no concentration: every figure is null, and interpretation is null — not
 * 'concentrated'.
 */
export function herfindahlIndex(weights: Record<string, number>): HerfindahlResult {
  const warnings: string[] = []
  const entries = Object.entries(weights).filter(([, w]) => w !== 0)
  const undefinedResult = (positions: number): HerfindahlResult => ({
    hhi: null, normalizedHHI: null, effectiveN: null, interpretation: null,
    grossExposure: null, netExposure: null, positions, warnings,
  })

  const nonFinite = entries.filter(([, w]) => !Number.isFinite(w)).map(([t]) => t)
  if (nonFinite.length > 0) {
    warnings.push(`Non-finite weight for ${nonFinite.join(', ')}; concentration not computed.`)
    return undefinedResult(entries.length)
  }
  if (entries.length === 0) {
    warnings.push('No non-zero weights — concentration is undefined.')
    return undefinedResult(0)
  }

  const n = entries.length
  const gross = entries.reduce((s, [, w]) => s + Math.abs(w), 0)
  const net = entries.reduce((s, [, w]) => s + w, 0)
  const hhi = entries.reduce((s, [, w]) => s + (Math.abs(w) / gross) ** 2, 0)
  const normalizedHHI = n > 1 ? (hhi - 1 / n) / (1 - 1 / n) : 1
  const effectiveN = 1 / hhi

  if (Math.abs(gross - 1) > WEIGHT_SUM_TOLERANCE) {
    warnings.push(
      `Weights have gross exposure ${gross.toFixed(4)}, not 1 — HHI is computed on weights ` +
      `normalised by gross exposure.`,
    )
  }
  const shorts = entries.filter(([, w]) => w < 0).map(([t]) => t)
  if (shorts.length > 0) {
    warnings.push(
      `${shorts.length} short position(s) (${shorts.join(', ')}) counted by absolute weight; ` +
      `gross ${gross.toFixed(4)}, net ${net.toFixed(4)}.`,
    )
  }

  const interpretation: 'concentrated' | 'moderate' | 'diversified' =
    normalizedHHI > HHI_CONCENTRATED_ABOVE ? 'concentrated' :
    normalizedHHI > HHI_MODERATE_ABOVE ? 'moderate' : 'diversified'

  return { hhi, normalizedHHI, effectiveN, interpretation, grossExposure: gross, netExposure: net, positions: n, warnings }
}

export interface SectorExposure {
  sector: string
  weight: number
  tickers: string[]
  tickerWeights: Record<string, number>
}

/**
 * Sector exposure breakdown from positions and their sectors.
 */
export function sectorExposure(
  weights: Record<string, number>,
  tickerSectors: Record<string, string>,
): SectorExposure[] {
  const sectorMap: Record<string, { weight: number; tickers: string[]; tickerWeights: Record<string, number> }> = {}

  for (const [ticker, weight] of Object.entries(weights)) {
    if (weight <= 0) continue
    const sector = tickerSectors[ticker] ?? 'Unknown'
    if (!sectorMap[sector]) sectorMap[sector] = { weight: 0, tickers: [], tickerWeights: {} }
    sectorMap[sector].weight += weight
    sectorMap[sector].tickers.push(ticker)
    sectorMap[sector].tickerWeights[ticker] = weight
  }

  return Object.entries(sectorMap)
    .map(([sector, data]) => ({ sector, ...data }))
    .sort((a, b) => b.weight - a.weight)
}

export interface DiversificationRatioResult {
  /** DR, or null when it cannot be computed — `reason` then says why. */
  ratio: number | null
  /** Length of the common window the ratio was computed on (0 if none). */
  observations: number
  /** Data-quality issues encountered. Empty array == clean run. */
  warnings: string[]
  reason: string | null
}

/**
 * Diversification ratio (Choueifaty & Coignard 2008):
 *   DR = wᵀσ / √(wᵀΣw)
 * with σᵢ = √Σᵢᵢ, both halves from ONE sample covariance Σ estimated on ONE
 * common tail-aligned window of L = min(lookback, shortest series)
 * observations.
 *   DR = 1 → no diversification (all returns perfectly correlated).
 *   DR = √n → maximum (n uncorrelated equal-vol assets, equal risk weights).
 * For long-only weights DR ≥ 1, since σ_p ≤ Σ wᵢσᵢ. DR is homogeneous of
 * degree 0 in w, so the weights need not sum to 1.
 *
 * Before Q-163 the numerator used each series' last `lookback` days while
 * the denominator used the longest series, front-aligning the shorter one —
 * two perfectly correlated assets read DR 2.11.
 *
 * Null with a reason (never 1) when: the book is empty; a weight is
 * non-finite; a weight is negative (DR is defined for long-only books);
 * a held ticker has fewer than MIN_CORRELATION_OVERLAP observations
 * (portfolio vol is not computable without it, and dropping it would
 * silently re-weight the book); ANY held position has no measurable
 * volatility (a dead or forward-filled feed — not silently treated as cash);
 * or portfolio variance is zero to numerical precision (a perfect hedge,
 * DR unbounded).
 *
 * Citation: Choueifaty, Y. & Coignard, Y. (2008). "Toward Maximum
 *           Diversification." Journal of Portfolio Management, 35(1), 40-51.
 */
export function diversificationRatio(
  returnSeries: Record<string, number[]>,
  weights: Record<string, number>,
  lookback = 60,
): DiversificationRatioResult {
  const warnings: string[] = []
  const refuse = (reason: string, observations = 0): DiversificationRatioResult => {
    warnings.push(reason)
    return { ratio: null, observations, warnings, reason }
  }

  const tickers = Object.keys(weights).filter(t => weights[t] !== 0)
  if (tickers.length === 0) return refuse('Empty portfolio — diversification ratio is undefined.')
  const nonFinite = tickers.filter(t => !Number.isFinite(weights[t]))
  if (nonFinite.length > 0) return refuse(`Non-finite weight for ${nonFinite.join(', ')}.`)
  const shorts = tickers.filter(t => weights[t] < 0)
  if (shorts.length > 0) {
    return refuse(`Short position(s) ${shorts.join(', ')}: the diversification ratio is defined for long-only books.`)
  }
  if (!Number.isInteger(lookback) || lookback < MIN_CORRELATION_OVERLAP) {
    return refuse(`lookback ${lookback} is below the minimum of ${MIN_CORRELATION_OVERLAP} observations.`)
  }
  if (tickers.length === 1) {
    warnings.push('Single-asset portfolio — diversification ratio is 1 by definition when its volatility is measurable.')
  }

  const sliced = tickers.map(t => (returnSeries[t] ?? []).slice(-lookback))
  const short = tickers.filter((_, i) => sliced[i].length < MIN_CORRELATION_OVERLAP)
  if (short.length > 0) {
    const detail = short.map(t => `${t} has ${(returnSeries[t] ?? []).length}`).join(', ')
    return refuse(
      `Insufficient history: ${detail} observations (minimum ${MIN_CORRELATION_OVERLAP}); ` +
      `portfolio vol cannot be computed without every held position.`,
    )
  }
  const bad = tickers.filter((_, i) => sliced[i].some(r => !Number.isFinite(r)))
  if (bad.length > 0) return refuse(`Non-finite return in ${bad.join(', ')}.`)

  const L = Math.min(...sliced.map(s => s.length))
  if (sliced.some(s => s.length !== L)) {
    warnings.push(
      `Series lengths differ; undated arrays are tail-aligned (assumed to end on the same date) ` +
      `and the ratio uses the common last ${L} observations.`,
    )
  }
  const win = sliced.map(s => s.slice(-L))
  const w = tickers.map(t => weights[t])

  // A held position with no variance is a dead or forward-filled feed far
  // more often than a real holding (I2); treating it as cash would report a
  // DR for a book whose risk was not observed.
  const flat = tickers.filter((_, i) => hasNoVariance(win[i]))
  if (flat.length > 0) {
    return refuse(
      `No measurable volatility for ${flat.join(', ')} in the window (a dead or forward-filled ` +
      `feed reads this way); diversification ratio not computed.`,
      L,
    )
  }

  // One sample covariance Σ (n − 1 denominator) on the common window.
  const means = win.map(s => s.reduce((a, b) => a + b, 0) / L)
  const k = tickers.length
  const cov: number[][] = Array.from({ length: k }, () => new Array<number>(k).fill(0))
  for (let i = 0; i < k; i++) {
    for (let j = i; j < k; j++) {
      let c = 0
      for (let t = 0; t < L; t++) c += (win[i][t] - means[i]) * (win[j][t] - means[j])
      cov[i][j] = cov[j][i] = c / (L - 1)
    }
  }
  const weightedVol = w.reduce((s, wi, i) => s + wi * Math.sqrt(Math.max(0, cov[i][i])), 0)
  let portVar = 0
  for (let i = 0; i < k; i++) for (let j = 0; j < k; j++) portVar += w[i] * w[j] * cov[i][j]

  if (portVar <= RELATIVE_VARIANCE_TOLERANCE * weightedVol * weightedVol) {
    return refuse(
      'Portfolio variance is zero to numerical precision (a perfect hedge) — the diversification ratio is unbounded.',
      L,
    )
  }
  return { ratio: weightedVol / Math.sqrt(portVar), observations: L, warnings, reason: null }
}
