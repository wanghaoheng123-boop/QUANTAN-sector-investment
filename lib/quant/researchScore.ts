/**
 * Transparent composite 0–100 "research dashboard" score from sub-pillars.
 * Not alpha — a summarized lens so users see what inputs drove the number.
 *
 * NO PAPER DEFINES THIS COMPOSITE. The five pillar rubrics and the
 * 20/25/20/20/15 weights are this platform's heuristic; they have not been
 * backtested or validated against any outcome, and the weights text the user
 * sees says so (Q-162; I5 — no claim of skill without the adversary).
 *
 * FAIL CLOSED (Q-162 / QV-1, I2). Until Q-162 every missing input was scored a
 * "neutral 50" and a 0–100 total was always produced: ten null inputs gave 50,
 * and an ETF (no P/E, no quality fields, no band) gave 54.5 with three of five
 * pillars imputed. Now:
 *   - a pillar whose inputs are all absent (null or non-finite) scores `null`;
 *   - a negative P/E is real data (negative earnings, or a negative forward EPS
 *     estimate), not a missing one, and scores `null` in its own
 *     `not_meaningful` state; a P/E of exactly 0 is an invalid vendor value and
 *     is treated as missing;
 *   - the total is the weighted mean over OBSERVED pillars only, rescaled by the
 *     weight they carry, and is `null` below `MIN_OBSERVED_WEIGHT`.
 * A pillar is observed when ANY of its inputs is present; whether a rule fired
 * is irrelevant (a %B of 0.5 moves nothing and is still an observation).
 *
 * Named residual, not fixed here: inside a PARTLY observed pillar, an absent
 * sub-input contributes no adjustment — the same as a sub-input in its
 * no-adjustment range — because each pillar is "50 plus additive deltas". The
 * pillar's detail text names the absent sub-inputs; the pillar's weight is not
 * reduced for them.
 */

/**
 * Q-177: why `trailingPE` is null, when that is known. "No P/E reported" is
 * false for a loss-maker, for a quote that did not load, and for a fund whose
 * P/E is on the page but is not scored.
 */
export type TrailingPeGap = 'negative earnings' | 'quote unavailable' | 'not reported' | 'not a single company'

export interface ResearchScoreInput {
  trailingPE: number | null
  trailingPEGap?: TrailingPeGap | null
  forwardPE: number | null
  debtToEquity: number | null
  returnOnEquity: number | null
  profitMargin: number | null
  rsi14: number | null
  /** -1 bearish stack, 0 mixed, 1 bullish stack */
  trendScore: number | null
  /** %B Bollinger 0-1 */
  pctB: number | null
  /** vs SPY 60d excess return */
  excessVsSpy60d: number | null
  /** 0 = deep buy zone, 0.5 neutral, 1 = above sell zone heuristic */
  bandPosition: number | null
  /** Q-176: set when no band was drawn because the estimates are on opposite sides of the price. */
  bandOppositeSides?: string | null
  /**
   * Q-175 red-team R1: set when the payload rejected a reported debt/equity at
   * its unit check, so the pillar says so instead of "not reported".
   */
  debtToEquityUnavailableReason?: string | null
}

/**
 * - `observed`: at least one input present; `score` is a number.
 * - `missing`: no input present; `score` is null.
 * - `not_meaningful`: the input is present but the rubric cannot score it (a
 *   negative P/E, a fund's P/E, or value estimates on opposite sides of the price); `score` is null.
 */
export type PillarState = 'observed' | 'missing' | 'not_meaningful'

export interface PillarScore {
  name: string
  /** Null when the pillar's inputs are absent or not meaningful. Never imputed. */
  score: number | null
  /** The pillar's declared weight as a fraction of 1 (before any rescaling). */
  weight: number
  state: PillarState
  detail: string
}

export interface ResearchScoreResult {
  pillars: PillarScore[]
  /** Weighted mean over observed pillars, rescaled; null below `MIN_OBSERVED_WEIGHT`. */
  total: number | null
  /** Why `total` is null, naming every pillar without a score; null when there is a total. */
  totalUnavailableReason: string | null
  /** How many of the five pillars have a score. */
  observedPillars: number
  /** Declared weight (0–1) carried by the pillars that have a score. */
  observedWeight: number
  /** The floor on `observedWeight` below which there is no total. */
  minObservedWeight: number
  weights: string
  rubricLines: string[]
  benchmarkNote: string
}

/**
 * Declared pillar weights in INTEGER PERCENT, in pillar order (value, quality,
 * momentum, relative strength, band position). PROVENANCE: inherited unchanged
 * from the pre-Q-162 code; a heuristic, not backtested, and not from any paper.
 * Integer percent so that the observed weight and the floor comparison are
 * exact and independent of summation order. In floating point a 60% subset sums
 * to 0.6 or 0.6000000000000001 depending on order (0.2 + 0.2 + 0.2 is the
 * latter), so a reported `observedWeight` would read 0.6000000000000001 and a
 * strict comparison would flip with the order. Measured 2026-11-19: with `>=`
 * and these five weights no 60% subset happens to round BELOW 0.6 in any order,
 * so a float version of the decision itself would currently agree — integer
 * percent is chosen for exactness, not because a live case flips.
 */
export const PILLAR_WEIGHT_PCT = [20, 25, 20, 20, 15] as const

/**
 * Minimum share of the declared weight, in integer percent, that the observed
 * pillars must carry for a total to exist. A platform choice, not an estimate —
 * it is set by what it must exclude, and is not tuned to any ticker:
 *   - Above 50%: a total is never mostly rescaled absence.
 *   - Above 45%, the heaviest pair (quality 25 + any 20): a total always needs
 *     at least three of the five pillars.
 *   - It caps the rescaling of any observed pillar's weight at 1/0.6 ≈ 1.67×.
 *     The 55% three-pillar sets (quality missing, band present) would scale their
 *     pillars by 1.82×, and are refused.
 * Consequence, stated so it is not discovered later: a fund or ETF with no scored
 * P/E (Yahoo reports a trailing one; it is shown and not scored, Q-177), no quality
 * fields and no band carries 40% (momentum + relative strength) and gets no total.
 * That is by design — a blend of two technical pillars is not this composite. Of the 32 observed/absent subsets, 13 carry a total; the
 * test suite enumerates all 32.
 */
export const MIN_OBSERVED_WEIGHT_PCT = 60
/** `MIN_OBSERVED_WEIGHT_PCT` as a fraction of 1. */
export const MIN_OBSERVED_WEIGHT = MIN_OBSERVED_WEIGHT_PCT / 100

const PILLAR_COUNT = PILLAR_WEIGHT_PCT.length

/** Present means a finite number; null, undefined, NaN and ±Infinity are absent. */
function present(x: number | null | undefined): x is number {
  return typeof x === 'number' && Number.isFinite(x)
}

function clamp01(x: number) {
  return Math.max(0, Math.min(100, x))
}

/** Detail suffix naming the sub-inputs a partly observed pillar did not have. */
function notReported(names: string[]): string[] {
  return names.length ? [`not reported: ${names.join(', ')}`] : []
}

/** Detail bit when every observed sub-input sits inside its no-adjustment range. */
const NO_ADJUSTMENT_DETAIL = "reported inputs inside the rubric's no-adjustment ranges"

/**
 * Value pillar: a crude score from the forward P/E, else the trailing P/E
 * (lower multiple → higher score). The detail always names the basis used.
 * The forward P/E takes precedence when it is present, including when it is
 * negative: a negative forward estimate is NOT replaced by a positive trailing
 * multiple, because that would score the company on a year its own analysts no
 * longer expect.
 *
 * A NEGATIVE P/E is not scored (state `not_meaningful`). P/E = price / EPS; as
 * EPS falls to zero the multiple runs to +∞, and below zero it returns from −∞,
 * so its ordering as a measure of cheapness does not survive the sign change
 * and no value on the 0–100 rubric is defensible for it. Scoring it null also
 * avoids counting a loss twice — the quality pillar already penalises negative
 * ROE and margins. A negative FORWARD P/E is labelled a negative forward EPS
 * estimate: it is a consensus estimate, not reported earnings.
 *
 * A P/E of EXACTLY 0 is not "zero earnings" — zero earnings leave P/E undefined
 * (division by zero), and a positive price over finite EPS is never 0 — so it is
 * an invalid vendor value and is treated as MISSING (accountant gate (ii)): the
 * trailing P/E is used in its place exactly as when the forward one is absent.
 *
 * With no P/E at all, `gap` says why (Q-177). No negative multiple is printed: a
 * loss-maker's state comes from the sign of its EPS, trailing or estimated.
 */
function valuePillar(forwardPE: number | null, trailingPE: number | null, gap: TrailingPeGap | null): PillarScore {
  const name = 'Value (multiples heuristic)'
  const weight = PILLAR_WEIGHT_PCT[0] / 100
  const fwdRaw = present(forwardPE) ? forwardPE : null
  const ttmRaw = present(trailingPE) ? trailingPE : null
  const fwd = fwdRaw === 0 ? null : fwdRaw
  const ttm = ttmRaw === 0 ? null : ttmRaw
  const zeros = [...(fwdRaw === 0 ? ['forward'] : []), ...(ttmRaw === 0 ? ['trailing'] : [])]
  const pe = fwd ?? ttm
  // A zero that was set aside for another basis or reason; only the forward one
  // can be (a trailing zero is only set aside when there is no forward P/E).
  const zeroNote = fwdRaw === 0 ? ' The forward P/E of 0 is not a valid multiple and is ignored.' : ''
  const trailingLoss = gap === 'negative earnings' || (ttm != null && ttm < 0)
  if (fwd == null && trailingLoss) {
    const detail = `Negative trailing earnings — P/E not meaningful; value pillar not scored.${zeroNote}`
    return { name, weight, score: null, state: 'not_meaningful', detail }
  }
  if (pe == null && gap === 'not a single company') {
    const detail = `The trailing P/E is not scored: Yahoo does not list this as a single company, and these ranges are for one company's multiple.${zeroNote}`
    return { name, weight, score: null, state: 'not_meaningful', detail }
  }
  if (pe == null && gap === 'quote unavailable') {
    const detail = `No usable forward P/E, and the trailing P/E is unavailable (the Yahoo quote did not load) — value pillar not scored.${zeroNote}`
    return { name, weight, score: null, state: 'missing', detail }
  }
  if (pe == null) {
    const detail = zeros.length
      ? `No usable P/E: a ${zeros.join(' and ')} P/E of 0 is not a valid multiple (zero earnings leave P/E undefined) — value pillar not scored.`
      : 'No P/E reported (forward or trailing) — value pillar not scored.'
    return { name, weight, score: null, state: 'missing', detail }
  }
  // Only a forward P/E can be negative here: a trailing loss without one returned above.
  if (pe < 0) {
    const notSubstituted =
      ttm != null && ttm > 0
        ? ` The trailing P/E (${ttm.toFixed(1)}) is not substituted for a negative forward one.`
        : ''
    return {
      name,
      weight,
      score: null,
      state: 'not_meaningful',
      detail: `Negative forward EPS estimate — P/E not meaningful; value pillar not scored.${notSubstituted}`,
    }
  }
  const basis = `${fwd != null ? 'forward' : 'trailing'} P/E ${pe.toFixed(1)}`
  const tier =
    pe < 12
      ? { s: 85, d: 'Low multiple vs. broad market heuristic' }
      : pe < 18
        ? { s: 70, d: 'Moderate multiple' }
        : pe < 28
          ? { s: 55, d: 'Elevated multiple' }
          : { s: 35, d: 'Very high multiple — growth or hype priced in' }
  const trailingNegative = trailingLoss ? ' Trailing earnings negative; scored on the forward estimate.' : ''
  return { name, weight, score: tier.s, state: 'observed', detail: `${tier.d} (${basis}).${trailingNegative}${zeroNote}` }
}

/** Q-175: what the quality pillar says when debt/equity is negative. */
const NEGATIVE_EQUITY_DETAIL = 'debt/equity not meaningful (negative book equity)'
/** Q-175 red-team R2: ROE on a negative denominator has its sign inverted. */
const NEGATIVE_EQUITY_ROE_DETAIL = 'ROE not meaningful (negative book equity)'
/** Q-175 red-team R1: a reported debt/equity the payload rejected at its unit check. */
const DE_UNIT_CHECK_DETAIL = 'debt/equity failed the unit check (not used)'

function qualityScore(
  de: number | null,
  roe: number | null,
  margin: number | null,
  deUnavailableReason: string | null = null,
): PillarScore {
  const name = 'Quality / balance sheet'
  const weight = PILLAR_WEIGHT_PCT[1] / 100
  // Q-175: debt/equity is a RATIO (the payload converts Yahoo's percent). A
  // negative value means negative book equity: the ratio is not meaningful,
  // so it takes no leverage adjustment.
  //
  // Red-team R2: ROE = net income / equity, so on negative equity its sign is
  // inverted. A loss-maker shows a positive "ROE" and a profitable buyback
  // company a negative one; scoring it ranked the first above the second.
  // It is not scored either ("leverage-driven ROE is a different animal and
  // must not score alike", .claude/agents/accountant.md).
  //
  // Red-team R6: when the only inputs present are these not-meaningful ones,
  // the pillar is `not_meaningful` (as a negative P/E is on the value pillar),
  // not `missing`, and it has no score: a 50 here would be imputed.
  const negativeEquity = present(de) && de < 0
  const deUsable = present(de) && de >= 0
  const roeUsable = present(roe) && !negativeEquity
  if (!deUsable && !roeUsable && !present(margin)) {
    if (negativeEquity) {
      return {
        name,
        weight,
        score: null,
        state: 'not_meaningful',
        detail: [
          NEGATIVE_EQUITY_DETAIL,
          ...(present(roe) ? [NEGATIVE_EQUITY_ROE_DETAIL] : []),
          'no profit margin reported — not scored.',
        ].join(' · '),
      }
    }
    return {
      name,
      weight,
      score: null,
      state: 'missing',
      detail: deUnavailableReason
        ? `No usable quality inputs (${DE_UNIT_CHECK_DETAIL}; ROE and profit margin not reported) — not scored.`
        : 'No quality inputs reported (ROE, profit margin, debt/equity) — not scored.',
    }
  }
  let s = 50
  const bits: string[] = []
  if (roeUsable && roe > 0.15) {
    s += 20
    bits.push('strong ROE')
  } else if (roeUsable && roe > 0.08) {
    s += 10
    bits.push('ok ROE')
  } else if (roeUsable && roe < 0) {
    s -= 15
    bits.push('negative ROE')
  }
  // Profit-margin pillar: previously rewarded healthy margins (>20%) but
  // gave NO penalty for unprofitable companies, so a -50% margin company
  // scored identically on the margin axis to a 0% margin company. The
  // penalty here mirrors the "negative ROE" penalty on the ROE axis,
  // making the quality pillar honest about loss-making businesses.
  if (present(margin)) {
    if (margin > 0.2) {
      s += 10
      bits.push('healthy margins')
    } else if (margin < 0) {
      s -= 10
      bits.push('negative margins')
    }
  }
  if (negativeEquity) {
    bits.push(NEGATIVE_EQUITY_DETAIL)
    if (present(roe)) bits.push(NEGATIVE_EQUITY_ROE_DETAIL)
  } else if (deUsable) {
    if (de < 0.5) {
      s += 10
      bits.push('low leverage')
    } else if (de > 2) {
      s -= 15
      bits.push('high debt/equity')
    }
  } else if (deUnavailableReason) {
    bits.push(DE_UNIT_CHECK_DETAIL)
  }
  const absent = [
    ...(present(roe) ? [] : ['ROE']),
    ...(present(margin) ? [] : ['profit margin']),
    ...(present(de) || deUnavailableReason ? [] : ['debt/equity']),
  ]
  return {
    name,
    weight,
    score: clamp01(s),
    state: 'observed',
    detail: [...(bits.length ? bits : [NO_ADJUSTMENT_DETAIL]), ...notReported(absent)].join(' · '),
  }
}

/**
 * Piecewise-linear RSI score delta (F1.11).
 *
 * Previous step-function behavior was:
 *   RSI < 30  → +15
 *   30..70    →  0
 *   RSI > 70  → -10
 * This produced a 25-point swing across the RSI 29 → 31 boundary and a
 * 10-point swing across 69 → 71, making the pillar score non-smooth and
 * vulnerable to RSI rounding noise.
 *
 * Replaced with a piecewise-linear function: zero through the neutral
 * 30..70 band (Wilder's canonical thresholds), linearly ramping to the
 * pinned extremes (+15 at RSI=0, -10 at RSI=100). The boundary values
 * are unchanged at 30 and 70 (continuous transition), so the relative
 * ordering of the existing pillar tests is preserved.
 *
 * Citation: Wilder, J. W. (1978). *New Concepts in Technical Trading
 *           Systems*, ch. 6 — RSI thresholds 30/70 are the definitional
 *           oversold/overbought bounds. Cardwell's "RSI ranges" research
 *           supports a smooth gradient inside the band rather than a
 *           binary classification.
 */
export function rsiScoreDelta(rsi: number): { delta: number; label: string } {
  if (!Number.isFinite(rsi)) return { delta: 0, label: 'RSI n/a' }
  const r = Math.max(0, Math.min(100, rsi))
  if (r < 30) {
    // 0 at r=30 → +15 at r=0
    return { delta: ((30 - r) / 30) * 15, label: 'RSI oversold' }
  }
  if (r > 70) {
    // 0 at r=70 → -10 at r=100
    return { delta: -((r - 70) / 30) * 10, label: 'RSI overbought' }
  }
  return { delta: 0, label: `RSI ${r.toFixed(0)}` }
}

function momentumScore(
  rsi: number | null,
  trend: number | null,
  pctB: number | null
): PillarScore {
  const name = 'Momentum & technicals'
  const weight = PILLAR_WEIGHT_PCT[2] / 100
  if (!present(rsi) && !present(trend) && !present(pctB)) {
    return { name, weight, score: null, state: 'missing', detail: 'No momentum inputs (RSI, trend, %B) — not scored.' }
  }
  let s = 50
  const bits: string[] = []
  if (present(rsi)) {
    const { delta, label } = rsiScoreDelta(rsi)
    s += delta
    bits.push(label)
  }
  if (present(trend)) {
    s += trend * 20
    bits.push(trend > 0 ? 'trend supportive' : trend < 0 ? 'trend hostile' : 'mixed trend')
  }
  if (present(pctB)) {
    if (pctB < 0.15) {
      s += 8
      bits.push('near lower Bollinger')
    } else if (pctB > 0.85) {
      s -= 8
      bits.push('near upper Bollinger')
    }
  }
  const absent = [
    ...(present(rsi) ? [] : ['RSI']),
    ...(present(trend) ? [] : ['trend']),
    ...(present(pctB) ? [] : ['%B']),
  ]
  return {
    name,
    weight,
    score: clamp01(s),
    state: 'observed',
    detail: [...(bits.length ? bits : [NO_ADJUSTMENT_DETAIL]), ...notReported(absent)].join(' · '),
  }
}

function rsScore(excess: number | null): PillarScore {
  const name = 'Relative strength (vs SPY)'
  const weight = PILLAR_WEIGHT_PCT[3] / 100
  if (!present(excess)) {
    return { name, weight, score: null, state: 'missing', detail: 'Insufficient overlap with SPY — not scored.' }
  }
  const ann = excess
  const s = 50 + ann * 120
  const detail =
    ann > 0.05
      ? `Higher return than SPY in window (+${(ann * 100).toFixed(1)}%).`
      : ann < -0.05
        ? `Lower return than SPY in window (${(ann * 100).toFixed(1)}%).`
        : 'In line with SPY.'
  return { name, weight, score: clamp01(s), state: 'observed', detail }
}

function valuationBandScore(pos: number | null, oppositeSides: string | null): PillarScore {
  const name = 'Valuation band fit'
  const weight = PILLAR_WEIGHT_PCT[4] / 100
  if (oppositeSides) {
    return { name, weight, score: null, state: 'not_meaningful', detail: `Not scored: ${oppositeSides}.` }
  }
  if (!present(pos)) {
    return { name, weight, score: null, state: 'missing', detail: 'No valuation band was drawn — not scored.' }
  }
  const s = 100 - pos * 100
  return {
    name,
    weight,
    score: clamp01(s),
    state: 'observed',
    detail:
      pos < 0.35
        ? 'Closer to mechanical buy zone vs composite fair value.'
        : pos > 0.65
          ? 'Closer to mechanical sell zone vs composite fair value.'
          : 'Mid-band vs model anchors.',
  }
}

/** Short label for a pillar without a score, used in the no-total reason. */
function unscoredLabel(p: PillarScore): string {
  return p.state === 'not_meaningful' ? 'not meaningful' : 'no data'
}

/**
 * The five-pillar research score. See the module docstring: no paper defines
 * this composite, its weights are heuristic and not backtested, and it fails
 * closed on missing inputs (Q-162).
 *
 * total = Σ score_i · w_i / Σ w_i over observed pillars i, clamped to [0, 100],
 * and null when Σ w_i < MIN_OBSERVED_WEIGHT_PCT. With all five observed this is
 * the pre-Q-162 fixed-weight sum, unchanged.
 */
export function computeResearchScore(i: ResearchScoreInput): ResearchScoreResult {
  const pillars: PillarScore[] = [
    valuePillar(i.forwardPE, i.trailingPE, i.trailingPEGap ?? null),
    qualityScore(i.debtToEquity, i.returnOnEquity, i.profitMargin, i.debtToEquityUnavailableReason ?? null),
    momentumScore(i.rsi14, i.trendScore, i.pctB),
    rsScore(i.excessVsSpy60d),
    valuationBandScore(i.bandPosition, i.bandOppositeSides ?? null),
  ]
  const weights =
    '20% value · 25% quality · 20% momentum · 20% vs SPY · 15% band position — heuristic weights, not backtested'

  let observedPct = 0
  let weightedSum = 0
  let observedPillars = 0
  pillars.forEach((p, idx) => {
    if (p.score == null) return
    observedPillars++
    observedPct += PILLAR_WEIGHT_PCT[idx]
    weightedSum += p.score * PILLAR_WEIGHT_PCT[idx]
  })
  const unscored = pillars.filter((p) => p.score == null)

  const hasTotal = observedPct >= MIN_OBSERVED_WEIGHT_PCT
  const total = hasTotal ? clamp01(weightedSum / observedPct) : null
  const totalUnavailableReason = hasTotal
    ? null
    : `${observedPillars} of ${PILLAR_COUNT} pillars ${observedPillars === 1 ? 'has' : 'have'} a score, ` +
      `carrying ${observedPct}% of the declared weight; a total needs at least ${MIN_OBSERVED_WEIGHT_PCT}%. ` +
      `Not scored — ${unscored.map((p) => `${p.name}: ${unscoredLabel(p)}`).join('; ')}.`

  const benchmarkLine =
    'Only the “Relative strength (vs SPY)” pillar uses a benchmark (60d excess vs SPY). Value, quality, momentum, and band fit are symbol-specific Yahoo fields, not vs a peer basket.'
  const rubricLines = hasTotal
    ? [
        '0–100 is a weighted blend of the pillar cards below that have a score. A pillar with no score — no data, or a value the rubric cannot score such as a negative P/E — is left out and the remaining weights are rescaled to 100%; it is never filled in with 50. ~50 means “neutral vs these crude rules”, not “average stock” or fair value.',
        ...(observedPillars < PILLAR_COUNT
          ? [
              `This total is based on ${observedPillars} of ${PILLAR_COUNT} pillars (${observedPct}% of the declared weight), rescaled to 100%. Not scored: ${unscored.map((p) => p.name).join(', ')}.`,
            ]
          : []),
        'Rough guide: under ~40 often means several weak pillars (e.g. stretched multiple, poor 60d RS vs SPY, or soft quality). Above ~65 means multiple pillars align — still not a buy/sell call.',
        benchmarkLine,
      ]
    : [
        `No total is shown: the pillars with a score carry less than ${MIN_OBSERVED_WEIGHT_PCT}% of the declared weight. A pillar with no score (no data, or a value the rubric cannot score) is never filled in with 50.`,
        benchmarkLine,
      ]
  const benchmarkNote =
    'Automatic same-industry peer comparison is not in this build. Compare manually to a sector ETF (e.g. XLK) or your comps list; use Quant Lab tables for the inputs behind each pillar.'

  return {
    pillars,
    total,
    totalUnavailableReason,
    observedPillars,
    observedWeight: observedPct / 100,
    minObservedWeight: MIN_OBSERVED_WEIGHT,
    weights,
    rubricLines,
    benchmarkNote,
  }
}

/**
 * Map price vs buy/sell bands to a 0..1 valuation-position scalar.
 *
 *   ≤ buyHigh  → 0.15  (clamped — deep buy zone)
 *   ≥ sellLow  → 0.85  (clamped — at/above sell zone)
 *   in-band    → CONTINUOUS linear interpolation between 0.15 and 0.85
 *
 * The fixed 0.15 / 0.85 endpoints (rather than 0 / 1) intentionally
 * cap the contribution from extreme bands so a single deep-discount
 * reading cannot drive the pillar to 100 by itself.
 *
 * Phase 14 wave 14 fix: prior interior used `(price - buyHigh) / (sellLow - buyHigh)`,
 * which mapped [buyHigh, sellLow] → [0, 1] — DISCONTINUOUS with the [0.15, 0.85]
 * clamps. A price one cent above buyHigh returned ~0 (deeper-than-deep-buy),
 * but a price one cent BELOW buyHigh returned 0.15 (deep-buy). Crossing the
 * boundary from below produced a *decrease* in the position scalar (wrong
 * direction). Fix: interior now interpolates between the SAME endpoints as
 * the clamps, removing the jump and preserving the "position grows with
 * extension" invariant.
 *
 * `fair` is required as a sanity gate (we refuse to score when fair
 * value is missing) but is otherwise not used in the position math.
 * Returns null on invalid inputs.
 */
export function bandPosition(
  price: number,
  buyHigh: number | null,
  sellLow: number | null,
  fair: number | null
): number | null {
  if (buyHigh == null || sellLow == null || fair == null || price <= 0) return null
  // buyHigh > sellLow is malformed input (band is "inverted"). Refuse to
  // guess at intent — return null so the caller sees missing-data fallback.
  if (buyHigh > sellLow) return null
  if (price <= buyHigh) return 0.15
  if (price >= sellLow) return 0.85
  // Continuous linear interpolation: at price = buyHigh we get 0.15
  // (matching the clamp), at price = sellLow we get 0.85 (matching the
  // sell-zone clamp). Interior monotonically increases through this range.
  const frac = (price - buyHigh) / (sellLow - buyHigh)
  return 0.15 + frac * (0.85 - 0.15)
}
