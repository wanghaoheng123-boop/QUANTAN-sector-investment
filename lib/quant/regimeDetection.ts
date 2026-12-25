/**
 * Regime Detection — classify market conditions by volatility and trend strength.
 *
 * Uses vol20/vol60 ratio for volatility regime and ADX for trend strength.
 * Outputs a strategy hint: trend-following, mean-reversion, or neutral.
 */

import type { OhlcBar } from '@/lib/quant/indicators'
import { adxArray } from '@/lib/quant/indicators'

// ─── Types ──────────────────────────────────────────────────────────────────

export type VolatilityRegime = 'low' | 'normal' | 'high' | 'crisis'
export type TrendRegime = 'strong_trend' | 'weak_trend' | 'range_bound'
export type StrategyHint = 'trend_following' | 'mean_reversion' | 'neutral'

export interface RegimeState {
  volatilityRegime: VolatilityRegime
  trendRegime: TrendRegime
  strategyHint: StrategyHint
  volRatio: number | null  // vol20 / vol60; null when vol20/vol60 unmeasurable (Phase 14)
  adxValue: number | null
  confidence: number     // 0-100, how clear the regime signal is
}

// ─── Helpers ────────────────────────────────────────────────────────────────

/**
 * Annualized realized volatility over `period` days.
 *
 * Convention (Phase 14 Q2-M-1 doc'd): LOG RETURNS r_i = ln(c_i / c_{i-1}),
 * annualized by √252.
 *
 * Volatility is a time-aggregation problem (T-day σ = √T · daily σ), and
 * log returns aggregate additively over time while simple returns do not.
 * See Tsay (2010) "Analysis of Financial Time Series" pp 3–7: "log returns
 * aggregate over time, simple returns aggregate across portfolios." Sister
 * implementation in `lib/quant/volatility.ts` follows the same convention.
 */
function realizedVol(closes: number[], period: number): number | null {
  if (closes.length < period + 1) return null
  const slice = closes.slice(-period - 1)
  const logReturns: number[] = []
  for (let i = 1; i < slice.length; i++) {
    if (slice[i - 1] > 0 && slice[i] > 0) {
      logReturns.push(Math.log(slice[i] / slice[i - 1]))
    }
  }
  if (logReturns.length < 2) return null
  const mean = logReturns.reduce((a, b) => a + b, 0) / logReturns.length
  const variance = logReturns.reduce((s, x) => s + (x - mean) ** 2, 0) / (logReturns.length - 1)
  return Math.sqrt(variance) * Math.sqrt(252)
}

// ─── Main Function ──────────────────────────────────────────────────────────

/**
 * Detect the current market regime from closes and bars.
 *
 * Volatility regime: vol20/vol60 ratio
 *   - crisis: ratio > 1.5 (short-term vol spiking relative to medium-term)
 *   - high: ratio > 1.2
 *   - low: ratio < 0.8 (compression, potential breakout)
 *   - normal: 0.8 to 1.2
 *
 * Trend regime: ADX(14)
 *   - strong_trend: ADX > 25
 *   - weak_trend: ADX 15-25
 *   - range_bound: ADX < 15
 *
 * Strategy hint:
 *   - strong_trend + non-crisis -> trend_following
 *   - range_bound + low/normal vol -> mean_reversion
 *   - otherwise -> neutral
 */
export function detectRegime(closes: number[], bars: OhlcBar[]): RegimeState {
  const adx = regimeAdxSeries(bars)
  return detectRegimeFromAdx(closes, adx[adx.length - 1])
}

/** ADX period of the trend regime below (Wilder 1978). */
const REGIME_ADX_PERIOD = 14

/**
 * The ADX(14) series detectRegime reads its trend from — exported so a caller
 * evaluating many prefixes of one series can compute it once (Q-180). Wilder's
 * recursion is prefix-stable: index i equals the last value of this function on
 * `bars.slice(0, i + 1)` (`__tests__/quant/q180-causalIndicators.test.ts`).
 */
export function regimeAdxSeries(bars: OhlcBar[]): number[] {
  return adxArray(bars, REGIME_ADX_PERIOD).adx
}

/**
 * {@link detectRegime} with the history's latest ADX supplied (Q-180):
 * `lastAdx` must be the last value of `regimeAdxSeries` on the same history.
 * The backtest passes bar i of a once-per-series ADX instead of rerunning the
 * Wilder recursion over the whole history at every bar. The volatility half
 * reads only the last 61 closes, so it is computed here as before.
 */
export function detectRegimeFromAdx(closes: number[], lastAdx: number): RegimeState {
  // Volatility regime — `volKnown` distinguishes "measured normal" from
  // "default normal" (the same fail-open pattern as trendRegime below).
  // Without the flag, an insufficient-data input got a +10 confidence
  // boost downstream for being "normal" even though we never measured
  // vol at all.
  const vol20 = realizedVol(closes, 20)
  const vol60 = realizedVol(closes, 60)
  let volRatio = 1.0
  let volatilityRegime: VolatilityRegime = 'normal'
  let volKnown = false

  if (vol20 != null && vol60 != null && vol60 > 0) {
    volRatio = vol20 / vol60
    volKnown = true
    if (volRatio > 1.5) volatilityRegime = 'crisis'
    else if (volRatio > 1.2) volatilityRegime = 'high'
    else if (volRatio < 0.8) volatilityRegime = 'low'
    else volatilityRegime = 'normal'
  }

  // Trend regime via ADX (`lastAdx`, see regimeAdxSeries)
  let adxValue: number | null = null
  // When ADX is unavailable (insufficient bars), trendRegime stays UNKNOWN
  // (encoded by adxValue === null below). Previously this defaulted to
  // 'range_bound' which then triggered a mean_reversion strategy hint
  // based on no actual trend signal — a fail-open bug.
  let trendRegime: TrendRegime = 'range_bound'
  let trendKnown = false

  if (Number.isFinite(lastAdx)) {
    adxValue = lastAdx
    trendKnown = true
    if (lastAdx > 25) trendRegime = 'strong_trend'
    else if (lastAdx > 15) trendRegime = 'weak_trend'
    else trendRegime = 'range_bound'
  }

  // Strategy hint — emit a recommendation only when BOTH the trend
  // and the volatility regime have actually been measured. Otherwise
  // fall through to 'neutral'. The trend-following branch checks
  // `volatilityRegime !== 'crisis'` and the mean-reversion branch
  // checks for 'low' / 'normal' — both readings are meaningless
  // unless volKnown.
  let strategyHint: StrategyHint = 'neutral'
  if (trendKnown && volKnown) {
    if (trendRegime === 'strong_trend' && volatilityRegime !== 'crisis') {
      strategyHint = 'trend_following'
    } else if (trendRegime === 'range_bound' && (volatilityRegime === 'low' || volatilityRegime === 'normal')) {
      strategyHint = 'mean_reversion'
    }
  }

  // Confidence: clearer signals = higher confidence. Gated on trendKnown
  // because `trendRegime` defaults to 'range_bound' when ADX is
  // unavailable — without this gate, an UNKNOWN trend silently got the
  // same +10 boost as a measured range-bound regime, inflating confidence
  // on insufficient data (related to the same fail-open bug as the
  // strategyHint gate above).
  let confidence = 50
  if (trendKnown) {
    if (trendRegime === 'strong_trend') confidence += 20
    else if (trendRegime === 'range_bound') confidence += 10
  }
  if (volKnown) {
    if (volatilityRegime === 'normal') confidence += 10
    else if (volatilityRegime === 'crisis') confidence -= 15
  }
  if (adxValue != null && (adxValue > 30 || adxValue < 12)) confidence += 10 // very clear signal

  return {
    volatilityRegime,
    trendRegime,
    strategyHint,
    // Phase 14: surface null when unmeasured so callers don't get
    // misleading "1.0 = normal" reading from insufficient data.
    volRatio: volKnown ? volRatio : null,
    adxValue,
    confidence: Math.max(0, Math.min(100, confidence)),
  }
}
