import {
  emaFull,
  rsiArray,
  macdArray,
  bollingerArray,
  atrArray,
  type OhlcBar,
} from './quant/indicators'

// ─── BTC indicator calculations ────────────────────────────────────────────────
//
// Phase 13 S2 fix (F-NEW HIGH): EMA / RSI / MACD / ATR / VWAP previously had
// inline implementations here that duplicated lib/quant/indicators.ts (same
// SSOT-violation pattern as F5.1 in KLineChart). The duplicates are now thin
// adapters that delegate to canonical impls — Phase 12+ algorithm fixes
// (Wilder smoothing, sample variance, MACD warmup gate, OBV throw, etc.)
// flow through automatically.
//
// Adapter shape notes:
//   - calcMACD originally returned `[{ macd, signal, histogram }]` (array of
//     structs). Canonical macdArray returns struct-of-arrays. Adapter
//     converts so existing call sites (BtcQuantLab, BTC page) stay unchanged.

export interface BtcCandle {
  time: string | number
  open: number
  high: number
  low: number
  close: number
  volume: number
}

/**
 * On-chain MVRV ratio and Stock-to-Flow price — re-exported from
 * `lib/quant/btc-indicators.ts` (canonical SSOT).
 *
 * Phase 14 wave 11 + SSOT dedup: inline copies removed; same pattern as
 * calcVWAP below. The cross-source sync test in
 * __tests__/quant/cryptoIndicators.test.ts guards that both names resolve
 * to the identical implementation.
 */
export { calcMVRV, calcS2FPrice } from './quant/btc-indicators'

/** RSI — delegates to canonical Wilder RSI in lib/quant/indicators. */
export function calcRSI(prices: number[], period = 14): number[] {
  return rsiArray(prices, period)
}

/** EMA — delegates to canonical SMA-seeded EMA in lib/quant/indicators. */
export function calcEMA(prices: number[], period: number): number[] {
  return emaFull(prices, period)
}

interface MacdRow { macd: number; signal: number; histogram: number }

/**
 * MACD — delegates to canonical macdArray with shape adapter.
 * Canonical now also enforces `closes.length >= slow + sig - 1` (F2.7 fix);
 * previously the inline impl returned signal=NaN with no warmup gate.
 */
export function calcMACD(prices: number[], fast = 12, slow = 26, signal = 9): MacdRow[] {
  const { line, signal: sig, histogram } = macdArray(prices, fast, slow, signal)
  return prices.map((_, i) => ({
    macd: line[i],
    signal: sig[i],
    histogram: histogram[i],
  }))
}

/** ATR (Wilder) — delegates to canonical atrArray. */
export function calcATR(candles: BtcCandle[], period = 14): number[] {
  const bars: OhlcBar[] = candles.map((c) => ({
    open: c.open,
    high: c.high,
    low: c.low,
    close: c.close,
  }))
  return atrArray(bars, period)
}

/** Stochastic %K / %D (classic 14,3,3) — %K = SMA of raw %K, %D = SMA of %K */
export function calcStochastic(
  candles: BtcCandle[],
  kPeriod = 14,
  smoothK = 3,
  smoothD = 3,
): { k: number[]; d: number[] } {
  const n = candles.length
  const rawK: number[] = new Array(n).fill(NaN)
  const k: number[] = new Array(n).fill(NaN)
  const d: number[] = new Array(n).fill(NaN)
  for (let i = kPeriod - 1; i < n; i++) {
    const slice = candles.slice(i - kPeriod + 1, i + 1)
    const hh = Math.max(...slice.map((c) => c.high))
    const ll = Math.min(...slice.map((c) => c.low))
    const c = candles[i].close
    rawK[i] = hh === ll ? 50 : ((c - ll) / (hh - ll)) * 100
  }
  const startK = kPeriod - 1 + smoothK - 1
  for (let i = startK; i < n; i++) {
    let s = 0
    for (let j = 0; j < smoothK; j++) s += rawK[i - j] ?? 0
    k[i] = s / smoothK
  }
  const startD = startK + smoothD - 1
  for (let i = startD; i < n; i++) {
    let s = 0
    for (let j = 0; j < smoothD; j++) s += k[i - j] ?? 0
    d[i] = s / smoothD
  }
  return { k, d }
}

/**
 * Bollinger Bands — delegates to canonical bollingerArray with shape adapter.
 *
 * Phase 13 S2 fix: canonical uses SAMPLE variance (/(period-1)) per Bessel's
 * correction; the previous inline impl here used POPULATION variance
 * (/period). Bands are now ~2.6% wider for period=20, matching the signal
 * layer + KLineChart, which both already use canonical.
 */
interface BollingerRow { mid: number; upper: number; lower: number }

export function calcBollingerBands(prices: number[], period = 20, stdDev = 2): BollingerRow[] {
  const { mid, upper, lower } = bollingerArray(prices, period, stdDev)
  return prices.map((_, i) => ({
    mid: mid[i],
    upper: upper[i],
    lower: lower[i],
  }))
}

/**
 * VWAP for crypto — re-exported from `lib/quant/btc-indicators.ts`.
 *
 * Phase 14 wave 32 (jscpd duplication fix): the wrapper logic here was
 * byte-identical to `btc-indicators.ts:calcVWAP` (17-line clone per jscpd).
 * Two copies of the same time-conversion adapter were a regression hazard —
 * a fix in one would silently miss the other. Now `lib/crypto.ts` re-exports
 * the canonical version. The wrapper produces `{time, value}[]` for
 * lightweight-charts; both files import the math from canonical
 * `lib/quant/indicators.ts::vwapArray`.
 */
export { calcVWAP } from './quant/btc-indicators'

/**
 * What Bybit's formula gives while a perpetual's average premium is within 0.05% of it: not zero
 * but 0.03% a day. Measured 2026-12-25: 40 of 40 BTCUSDT payments follow
 * `premium + clamp(resting - premium, +/-FUNDING_CLAMP)` with 0.01% per 8 hours, and 325 of 395
 * contracts on 4 hours stood at 0.005%.
 */
const RESTING_FUNDING_PER_DAY = 0.0003
export const FUNDING_CLAMP = 0.0005

/**
 * Who pays at a perpetual funding rate, and what the rate comes to in a year: simple
 * arithmetic, not a forecast. Without the interval the last two are unknown.
 */
export function describeFunding(rate: number | null | undefined, intervalHours: number | null | undefined) {
  if (rate == null || !Number.isFinite(rate)) return { side: 'N/A', yearly: null, resting: null }
  const side = rate > 0 ? 'LONGS PAY' : rate < 0 ? 'SHORTS PAY' : 'NO PAYMENT'
  if (!intervalHours || !(intervalHours > 0)) return { side, yearly: null, resting: null }
  const perDay = 24 / intervalHours
  return { side, yearly: rate * perDay * 365, resting: RESTING_FUNDING_PER_DAY / perDay }
}
