/**
 * Volatility-adaptive fair-value bands. Not a recommendation — a transparent mechanical overlay.
 */

/** A named estimate of value. The name is shown to the user (accountant B5). */
export interface Anchor {
  label: string
  value: number | null | undefined
}

/**
 * Q-146: the fewest estimates a composite may be made from. With one, the
 * "composite" would be that estimate under another name, for example the
 * analyst target alone for a company whose cash flow is negative.
 */
export const MIN_ANCHORS = 2

export interface BandInputs {
  currentPrice: number
  /** Candidate anchors; those without a positive finite value are dropped. */
  anchors: Anchor[]
  /** Annualized volatility of log returns, e.g. 0.25 = 25%. */
  annualizedVol: number
  /** Base margin of safety before vol adjustment. */
  baseMargin?: number
}

export interface PriceBands {
  fairValueMid: number | null
  buyZoneHigh: number | null
  sellZoneLow: number | null
  methodology: string
  /** Q-176: which estimates are above and below the price, when they are on opposite sides; else null. */
  oppositeSides: string | null
}

/** No composite, and why. */
function refuse(methodology: string, oppositeSides: string | null = null): PriceBands {
  return { fairValueMid: null, buyZoneHigh: null, sellZoneLow: null, methodology, oppositeSides }
}

/**
 * The composite (median of the usable anchors) and its band, or a refusal.
 *
 * Q-176: when one estimate is above the price and another below it there is no
 * composite: a number between them would hide that. It is not proof that they
 * disagree, because their dates may differ (accountant gate, 2026-12-23), so the
 * labels carry the dates. An estimate equal to the price is on neither
 * side. There is no tolerance, so the rule is a hard switch at the price: two
 * estimates just either side of it are refused too.
 */
export function computeAdaptiveBands(i: BandInputs): PriceBands {
  const usable = (a: Anchor): a is { label: string; value: number } =>
    typeof a.value === 'number' && Number.isFinite(a.value) && a.value > 0
  const anchors = i.anchors.filter(usable)
  const names = (xs: Anchor[]) => xs.map((a) => a.label).join('; ')
  // Phase 14 wave 12 (Q2-M-3): vol cap raised 0.8 → 1.5 to admit crisis-regime
  // volatility. The 80% cap silently suppressed crypto crash periods (2018,
  // 2022 — both hit 100%+ realized 30-day annualized vol) and equity stress
  // periods (March 2020 VIX-adjusted vol on small-caps exceeded 120%). The
  // band-width thus understated MOS during the regimes where MOS matters most.
  // Q-162 (accountant gate F1): a non-finite vol used to become a 0.20
  // default and a band was drawn on it. A band's width IS the volatility, so a
  // band on a default is a made-up band: it is refused. (The only caller,
  // buildFundamentalsPayload, never passes one — annualizedVolFromCloses
  // returns null unless finite and positive — but a default left in place
  // invites reuse.) A finite vol is clamped to [0.05, 1.5] exactly as before.
  if (!Number.isFinite(i.annualizedVol)) {
    return refuse('No band: the volatility input is not a finite number, and a band is not sized on a default.')
  }
  const vol = Math.max(0.05, Math.min(1.5, i.annualizedVol))
  const baseM = i.baseMargin ?? 0.08

  if (anchors.length < MIN_ANCHORS) {
    const left = anchors.length ? `${anchors.length} is available (${names(anchors)})` : 'none is available'
    return refuse(`No band: a composite fair value needs at least ${MIN_ANCHORS} anchors, and ${left}.`)
  }
  if (!Number.isFinite(i.currentPrice) || i.currentPrice <= 0) {
    return refuse('No band: the current price is unavailable.')
  }
  const above = anchors.filter((a) => a.value > i.currentPrice)
  const below = anchors.filter((a) => a.value < i.currentPrice)
  if (above.length > 0 && below.length > 0) {
    const oppositeSides = `the estimates fall on different sides of the price (above: ${names(above)}; below: ${names(below)})`
    return refuse(`No composite fair value: ${oppositeSides}, so they are not averaged.`, oppositeSides)
  }

  const sorted = anchors.map((a) => a.value).sort((a, b) => a - b)
  const mid =
    sorted.length % 2 === 1
      ? sorted[(sorted.length - 1) >> 1]
      : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2

  const m = baseM + Math.min(0.12, vol * 0.6)
  const buyZoneHigh = mid * (1 - m)
  // Sell-zone offset above mid: 0.5*m + 0.35*vol (cached for honest reporting).
  const sellOffset = 0.5 * m + 0.35 * vol
  const sellZoneLow = mid * (1 + sellOffset)

  return {
    fairValueMid: mid,
    buyZoneHigh,
    sellZoneLow,
    oppositeSides: null,
    // Methodology string previously claimed "buy zone X%-(X+12)%" of fair
    // value, which conflated the *actual* margin (m) with the dynamic
    // range of m as vol varies. The +0.12 was already INSIDE m via
    // Math.min(0.12, vol*0.6), so adding it again was double-counting
    // and gave users an inaccurate display of the buy-zone discount.
    methodology:
      `Composite fair value = median of ${anchors.length} anchor(s) (${names(anchors)}). ` +
      `Margin of safety scales with annualized vol (~${(vol * 100).toFixed(1)}%) over a ${(baseM * 100).toFixed(0)}%–${((baseM + 0.12) * 100).toFixed(0)}% range: ` +
      `buy zone at ${(m * 100).toFixed(1)}% below fair value; ` +
      `sell zone at ${(sellOffset * 100).toFixed(1)}% above fair value (asymmetric vol-adjusted extension).`,
  }
}
