/**
 * Volatility-adaptive fair-value bands. Not a recommendation — a transparent mechanical overlay.
 */

export interface BandInputs {
  currentPrice: number
  /** Candidate anchors; nulls dropped before median. */
  anchors: (number | null | undefined)[]
  /**
   * Names for `anchors`, position for position. When given, the methodology
   * names the anchors actually used instead of a fixed list (accountant B5:
   * it said "DCF / analyst target / forward heuristic" when the DCF was absent).
   */
  anchorLabels?: string[]
  /** Annualized volatility of log returns, e.g. 0.25 = 25%. */
  annualizedVol: number
  /** Base margin of safety before vol adjustment. */
  baseMargin?: number
  /** Fewest usable anchors a composite may be drawn from (Q-146). Default 1. */
  minAnchors?: number
}

export interface PriceBands {
  fairValueMid: number | null
  buyZoneHigh: number | null
  sellZoneLow: number | null
  methodology: string
}

export function computeAdaptiveBands(i: BandInputs): PriceBands {
  const usable = (x: number | null | undefined): x is number => typeof x === 'number' && Number.isFinite(x) && x > 0
  const anchors = i.anchors.filter(usable)
  const usedLabels = i.anchorLabels ? i.anchors.flatMap((x, k) => (usable(x) && i.anchorLabels?.[k] ? [i.anchorLabels[k]] : [])) : null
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
    return {
      fairValueMid: null,
      buyZoneHigh: null,
      sellZoneLow: null,
      methodology: 'No band: the volatility input is not a finite number, and a band is not sized on a default.',
    }
  }
  const vol = Math.max(0.05, Math.min(1.5, i.annualizedVol))
  const baseM = i.baseMargin ?? 0.08

  const minAnchors = Math.max(1, i.minAnchors ?? 1)
  if (anchors.length < minAnchors) {
    const left = usedLabels?.length ? ` (${usedLabels.join(', ')})` : ''
    return {
      fairValueMid: null,
      buyZoneHigh: null,
      sellZoneLow: null,
      methodology: `No band: a composite fair value needs at least ${minAnchors} anchor${minAnchors === 1 ? '' : 's'}, and ${anchors.length || 'none'} is available${left}.`,
    }
  }
  if (!Number.isFinite(i.currentPrice) || i.currentPrice <= 0) {
    return {
      fairValueMid: null,
      buyZoneHigh: null,
      sellZoneLow: null,
      methodology: 'No band: the current price is unavailable.',
    }
  }

  const sorted = [...anchors].sort((a, b) => a - b)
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
    // Methodology string previously claimed "buy zone X%-(X+12)%" of fair
    // value, which conflated the *actual* margin (m) with the dynamic
    // range of m as vol varies. The +0.12 was already INSIDE m via
    // Math.min(0.12, vol*0.6), so adding it again was double-counting
    // and gave users an inaccurate display of the buy-zone discount.
    methodology:
      `Composite fair value = median of ${anchors.length} anchor(s) (${usedLabels ? usedLabels.join(', ') : 'DCF / analyst target / forward-earnings heuristic'}). ` +
      `Margin of safety scales with annualized vol (~${(vol * 100).toFixed(1)}%) over a ${(baseM * 100).toFixed(0)}%–${((baseM + 0.12) * 100).toFixed(0)}% range: ` +
      `buy zone at ${(m * 100).toFixed(1)}% below fair value; ` +
      `sell zone at ${(sellOffset * 100).toFixed(1)}% above fair value (asymmetric vol-adjusted extension).`,
  }
}
