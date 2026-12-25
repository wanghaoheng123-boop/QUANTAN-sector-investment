/**
 * Canonical indicator implementations — single source of truth.
 *
 * All functions return full time-series arrays (oldest → newest).
 * Convenience "*Latest" wrappers return only the last valid value.
 *
 * Smoothing conventions (Phase 13 S2 — F2.3 documentation correction):
 *   - Wilder smoothing (alpha = 1/N) for RSI, ATR, ADX (Wilder 1978).
 *     Wilder smoothing ≠ EMA: it equals an EMA of span 2N-1, reacting more
 *     slowly than standard EMA(N). Use `wilderSmoothing()` (exported).
 *   - Standard EMA (alpha = 2/(N+1)) for MACD signal-line, multi-timeframe
 *     trend, and chart overlays. SMA-seeded for the first N values.
 *   - Sample variance (Bessel's correction, /(N-1)) for Bollinger and
 *     Sharpe/Sortino — unbiased estimator (Bacon 2008 p35).
 */

export interface OhlcBar {
  open: number
  high: number
  low: number
  close: number
}

export interface OhlcvBar extends OhlcBar {
  volume: number
}

// ─── Simple Moving Average ──────────────────────────────────────────────────

/** Rolling SMA returning full array. NaN for bars before `period`. */
export function smaArray(values: number[], period: number): number[] {
  const out = new Array<number>(values.length).fill(NaN)
  if (period <= 0 || values.length < period) return out
  let sum = 0
  for (let i = 0; i < period; i++) sum += values[i]
  out[period - 1] = sum / period
  for (let i = period; i < values.length; i++) {
    sum += values[i] - values[i - period]
    out[i] = sum / period
  }
  return out
}

/** SMA of the last `period` values, or null if insufficient data. */
export function smaLatest(values: number[], period: number): number | null {
  if (values.length < period) return null
  const slice = values.slice(-period)
  return slice.reduce((a, b) => a + b, 0) / period
}

/**
 * `smaLatest(values.slice(0, i + 1), period)` for EVERY index i, computed once
 * per series (Q-180) — null before the first full window, as smaLatest is.
 *
 * Each window is summed FRESH with smaLatest's own arithmetic: starting from
 * 0, adding left to right, then dividing by `period` — the operations of
 * `slice.reduce((a, b) => a + b, 0) / period`, in the same order, without the
 * slice. The rolling {@link smaArray} carries one running sum forward instead,
 * and that incremental arithmetic is not bit-identical to a fresh sum: on
 * full-precision prices the two differ in the last bits at most bars. The
 * backtest must reproduce its per-bar values exactly, so this pays
 * O(n·period), not O(n). Bit-identity with smaLatest on every prefix is
 * asserted on every fixture and on full-precision synthetic series
 * (`__tests__/quant/q180-causalIndicators.test.ts`).
 *
 * Causal: index i reads values[i − period + 1 .. i] and nothing later.
 *
 * @throws RangeError unless `period` is a positive integer — smaLatest's own
 *         behaviour below 1 is not a moving average, so there is nothing to match.
 */
export function smaLatestArray(values: readonly number[], period: number): (number | null)[] {
  if (!Number.isInteger(period) || period < 1) {
    throw new RangeError(`smaLatestArray: period must be a positive integer; received ${String(period)}`)
  }
  const out = new Array<number | null>(values.length).fill(null)
  for (let i = period - 1; i < values.length; i++) {
    let sum = 0
    for (let k = i - period + 1; k <= i; k++) sum += values[k]
    out[i] = sum / period
  }
  return out
}

/**
 * 200-SMA deviation of price, in percent. Canonical SSOT (F-6): re-exported by
 * lib/quant/technicals.ts (BtcQuantLab UI) and lib/backtest/signalHelpers.ts
 * (backtest engine) so the two paths can never drift.
 *
 * Rejects non-finite OR non-positive price/SMA: a negative or zero price yields a
 * mathematically-finite-but-meaningless deviation (e.g. price −50 vs SMA 100 →
 * −150%) that downstream regime classifiers would treat as an extreme CRASH_ZONE
 * signal and emit a real BUY/SELL from corrupted data.
 */
export function sma200DeviationPct(price: number, sma200: number): number | null {
  if (!Number.isFinite(sma200) || sma200 <= 0) return null
  if (!Number.isFinite(price) || price <= 0) return null
  return ((price - sma200) / sma200) * 100
}

/** sma200Slope compares today's 200-SMA with the one this many bars earlier. */
const SMA200_SLOPE_LAG_BARS = 20
/** Bars sma200Slope needs: a full 200-bar window ending LAG bars back, plus today. */
const SMA200_SLOPE_MIN_BARS = 200 + SMA200_SLOPE_LAG_BARS + 1

/**
 * 200-SMA slope — fractional change of the 200-SMA over the last 20 bars.
 * Positive = long-term uptrend. Canonical SSOT (F-6); see {@link sma200DeviationPct}.
 */
export function sma200Slope(closes: number[]): number | null {
  if (closes.length < SMA200_SLOPE_MIN_BARS) return null
  const now = smaLatest(closes, 200)
  const prev = smaLatest(closes.slice(0, closes.length - SMA200_SLOPE_LAG_BARS), 200)
  return smaSlope(now, prev)
}

/** The slope rule itself, shared by sma200Slope and sma200SlopeArray (Q-180). */
function smaSlope(now: number | null, prev: number | null): number | null {
  if (now == null || prev == null || prev === 0) return null
  return (now - prev) / prev
}

/**
 * `sma200Slope(closes.slice(0, i + 1))` for EVERY index i, computed once per
 * series (Q-180). Causal: index i reads the SMA-200 at bars i and i − 20 only.
 *
 * @param sma200 must be `smaLatestArray(closes, 200)` — pass it to reuse one
 *               already computed (the rolling smaArray is NOT a substitute;
 *               see smaLatestArray). Computed here when omitted.
 */
export function sma200SlopeArray(
  closes: readonly number[],
  sma200: readonly (number | null)[] = smaLatestArray(closes, 200),
): (number | null)[] {
  if (sma200.length !== closes.length) {
    throw new RangeError(`sma200SlopeArray: sma200 has ${sma200.length} values for ${closes.length} closes`)
  }
  const out = new Array<number | null>(closes.length).fill(null)
  for (let i = SMA200_SLOPE_MIN_BARS - 1; i < closes.length; i++) {
    out[i] = smaSlope(sma200[i], sma200[i - SMA200_SLOPE_LAG_BARS])
  }
  return out
}

// ─── Exponential Moving Average ─────────────────────────────────────────────

/**
 * EMA seeded with SMA of the first `period` values.
 *
 * @deprecated F2.8 (Phase 13 S2): use {@link emaFull} which returns a
 * full-length NaN-padded array. This shorter-array variant is a footgun
 * — callers indexing `ema(values, n)[i]` get a different value than
 * `emaFull(values, n)[i]` for the same i. The dual API caused at least
 * one subtle bug (the F-NEW MACD signal-line offset). Internal callers
 * should migrate to `emaFull`; this export is retained for backward
 * compatibility and will be removed in a future phase.
 *
 * Returns array of length `values.length - period + 1` (first valid at
 * index 0 corresponds to bar index `period - 1` of the input).
 */
export function ema(values: number[], period: number): number[] {
  if (period <= 0 || values.length < period) return []
  const k = 2 / (period + 1)
  const out: number[] = []
  let prev = values.slice(0, period).reduce((a, b) => a + b, 0) / period
  out.push(prev)
  for (let i = period; i < values.length; i++) {
    prev = values[i] * k + prev * (1 - k)
    out.push(prev)
  }
  return out
}

/**
 * EMA returning a full-length array (NaN-padded before period-1).
 * Index alignment: emaFull[i] corresponds to values[i].
 */
export function emaFull(values: number[], period: number): number[] {
  const out = new Array<number>(values.length).fill(NaN)
  if (period <= 0 || values.length < period) return out
  const k = 2 / (period + 1)
  let prev = values.slice(0, period).reduce((a, b) => a + b, 0) / period
  out[period - 1] = prev
  for (let i = period; i < values.length; i++) {
    prev = values[i] * k + prev * (1 - k)
    out[i] = prev
  }
  return out
}

// ─── Relative Strength Index (Wilder) ───────────────────────────────────────

/** Wilder's gains over losses. Until the price has moved once there are neither, so no RSI (Q-214). */
const rsiOf = (avgGain: number, avgLoss: number): number =>
  avgLoss === 0 ? (avgGain === 0 ? NaN : 100) : 100 - 100 / (1 + avgGain / avgLoss)

/**
 * Wilder RSI returning full-length array (NaN before period).
 * Uses first `period` changes for initialization, then recursive Wilder smoothing.
 */
export function rsiArray(closes: number[], period = 14): number[] {
  const out = new Array<number>(closes.length).fill(NaN)
  if (period <= 0 || closes.length < period + 1) return out
  let avgGain = 0
  let avgLoss = 0
  for (let i = 1; i <= period; i++) {
    const d = closes[i] - closes[i - 1]
    if (d >= 0) avgGain += d
    else avgLoss -= d
  }
  avgGain /= period
  avgLoss /= period
  out[period] = rsiOf(avgGain, avgLoss)
  for (let i = period + 1; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1]
    avgGain = (avgGain * (period - 1) + Math.max(0, d)) / period
    avgLoss = (avgLoss * (period - 1) + Math.max(0, -d)) / period
    out[i] = rsiOf(avgGain, avgLoss)
  }
  return out
}

/** RSI of the last bar only, or null if insufficient data. */
export function rsiLatest(closes: number[], period = 14): number | null {
  if (closes.length < period + 1) return null
  let avgGain = 0
  let avgLoss = 0
  for (let i = 1; i <= period; i++) {
    const ch = closes[i] - closes[i - 1]
    if (ch >= 0) avgGain += ch
    else avgLoss -= ch
  }
  avgGain /= period
  avgLoss /= period
  for (let i = period + 1; i < closes.length; i++) {
    const ch = closes[i] - closes[i - 1]
    avgGain = (avgGain * (period - 1) + Math.max(0, ch)) / period
    avgLoss = (avgLoss * (period - 1) + Math.max(0, -ch)) / period
  }
  const value = rsiOf(avgGain, avgLoss)
  return Number.isNaN(value) ? null : value
}

// ─── MACD ───────────────────────────────────────────────────────────────────

export interface MacdResult {
  line: number[]
  signal: number[]
  histogram: number[]
}

/** MACD returning full-length arrays (NaN-padded). */
export function macdArray(
  closes: number[],
  fast = 12,
  slow = 26,
  sig = 9,
): MacdResult {
  const nanArr = () => new Array<number>(closes.length).fill(NaN)
  const line = nanArr()
  const signal = nanArr()
  const histogram = nanArr()
  // Phase 13 S2 (F2.7): MACD signal line requires slow+sig-1 bars to be valid.
  // Previously only `closes.length < slow` was checked, which left signal/histogram
  // silently NaN when slow ≤ length < slow+sig-1 — caller saw a populated MACD line
  // with an empty signal and no diagnostic.
  if (
    fast <= 0 ||
    slow <= 0 ||
    sig <= 0 ||
    closes.length < slow + sig - 1
  ) {
    return { line, signal, histogram }
  }

  const emaFastArr = emaFull(closes, fast)
  const emaSlowArr = emaFull(closes, slow)

  // MACD line = fast EMA - slow EMA
  for (let i = 0; i < closes.length; i++) {
    if (Number.isFinite(emaFastArr[i]) && Number.isFinite(emaSlowArr[i])) {
      line[i] = emaFastArr[i] - emaSlowArr[i]
    }
  }

  // Signal line = EMA of valid MACD line values.
  //
  // F-NEW (Phase 13 S2 fix): the previous version placed sigEma[i] at
  // signal[i + slow - 1], which is OFF BY (sig - 1) BARS. `ema()` returns
  // a shorter array of length `validLine.length - sig + 1`, so the loop
  // only filled signal[slow-1 .. closes.length - sig], leaving the most
  // recent sig-1 bars (≈8 for default sig=9) as NaN. As a result, the
  // signal layer's `macdHist` was effectively NaN forever and the MACD
  // weight (0.15-0.20) silently contributed 0 to the weighted score.
  //
  // Correct anchoring: sigEma[k] is the EMA value computed using the first
  // (k+sig) values of validLine. Anchored at validLine index (k + sig - 1),
  // i.e., line index (k + slow + sig - 2). Place it at signal[k + slow + sig - 2].
  const validLine = line.slice(slow - 1)
  const sigEma = ema(validLine, sig)
  for (let i = 0; i < sigEma.length; i++) {
    signal[i + slow + sig - 2] = sigEma[i]
  }

  // Histogram = line - signal
  for (let i = 0; i < closes.length; i++) {
    if (Number.isFinite(line[i]) && Number.isFinite(signal[i])) {
      histogram[i] = line[i] - signal[i]
    }
  }

  return { line, signal, histogram }
}

/** MACD latest values only. */
export function macdLatest(closes: number[]): {
  line: number | null
  signal: number | null
  histogram: number | null
} {
  if (closes.length < 35) return { line: null, signal: null, histogram: null }
  const { line, signal } = macdArray(closes)
  const i = closes.length - 1
  const l = Number.isFinite(line[i]) ? line[i] : null
  const s = Number.isFinite(signal[i]) ? signal[i] : null
  const h = l != null && s != null ? l - s : null
  return { line: l, signal: s, histogram: h }
}

// ─── Bollinger Bands ────────────────────────────────────────────────────────

export interface BollingerResult {
  mid: number[]
  upper: number[]
  lower: number[]
  pctB: number[]
}

/** Bollinger Bands returning full-length arrays (sample variance, N-1). */
export function bollingerArray(
  closes: number[],
  period = 20,
  mult = 2,
): BollingerResult {
  const nanArr = () => new Array<number>(closes.length).fill(NaN)
  const mid = nanArr()
  const upper = nanArr()
  const lower = nanArr()
  const pctB = nanArr()
  // Phase 13 S2 (F2.9): Bollinger period must be ≥ 2 — at period=1 sample
  // variance is identically 0 and the bands collapse to the price line.
  if (closes.length < period || period < 2) return { mid, upper, lower, pctB }

  for (let i = period - 1; i < closes.length; i++) {
    const slice = closes.slice(i - period + 1, i + 1)
    const m = slice.reduce((a, b) => a + b, 0) / period
    const variance = slice.reduce((s, x) => s + (x - m) ** 2, 0) / Math.max(1, period - 1)
    const sd = Math.sqrt(Math.max(variance, 0))
    mid[i] = m
    upper[i] = m + mult * sd
    lower[i] = m - mult * sd
    if (upper[i] !== lower[i]) {
      pctB[i] = (closes[i] - lower[i]) / (upper[i] - lower[i])
    }
  }
  return { mid, upper, lower, pctB }
}

/** Bollinger latest values only. */
export function bollingerLatest(closes: number[], period = 20, mult = 2): {
  mid: number | null
  upper: number | null
  lower: number | null
  pctB: number | null
} {
  if (closes.length < period) return { mid: null, upper: null, lower: null, pctB: null }
  const slice = closes.slice(-period)
  const mid = slice.reduce((a, b) => a + b, 0) / period
  const variance = slice.reduce((s, x) => s + (x - mid) ** 2, 0) / Math.max(1, period - 1)
  const sd = Math.sqrt(Math.max(variance, 0))
  const upper = mid + mult * sd
  const lower = mid - mult * sd
  const last = closes[closes.length - 1]
  const pctB = upper !== lower ? (last - lower) / (upper - lower) : null
  return { mid, upper, lower, pctB }
}

// ─── Average True Range (Wilder) ────────────────────────────────────────────

/** True Range series (length = bars.length, first bar uses H-L). */
export function trueRange(bars: OhlcBar[]): number[] {
  return bars.map((b, i) => {
    if (i === 0) return b.high - b.low
    const prev = bars[i - 1]
    return Math.max(
      b.high - b.low,
      Math.abs(b.high - prev.close),
      Math.abs(b.low - prev.close),
    )
  })
}

/** ATR returning full-length array (Wilder smoothing, NaN before period). */
export function atrArray(bars: OhlcBar[], period = 14): number[] {
  const out = new Array<number>(bars.length).fill(NaN)
  if (bars.length < period + 1 || period <= 0) return out
  const trs: number[] = []
  for (let i = 1; i < bars.length; i++) {
    trs.push(Math.max(
      bars[i].high - bars[i].low,
      Math.abs(bars[i].high - bars[i - 1].close),
      Math.abs(bars[i].low - bars[i - 1].close),
    ))
  }
  let avg = trs.slice(0, period).reduce((a, b) => a + b, 0) / period
  out[period] = avg
  for (let i = period; i < trs.length; i++) {
    avg = (avg * (period - 1) + trs[i]) / period
    out[i + 1] = avg
  }
  return out
}

/** ATR latest value only. */
export function atrLatest(bars: OhlcBar[], period = 14): number | null {
  if (bars.length < period + 1) return null
  const trs: number[] = []
  for (let i = 1; i < bars.length; i++) {
    trs.push(Math.max(
      bars[i].high - bars[i].low,
      Math.abs(bars[i].high - bars[i - 1].close),
      Math.abs(bars[i].low - bars[i - 1].close),
    ))
  }
  let avg = trs.slice(0, period).reduce((a, b) => a + b, 0) / period
  for (let i = period; i < trs.length; i++) {
    avg = (avg * (period - 1) + trs[i]) / period
  }
  return avg
}

// ─── Additional indicators (from btc-indicators) ───────────────────────────

/**
 * On-Balance Volume.
 *
 * Phase 13 S2 (F2.6): silent length-mismatch fallback removed. Mismatched
 * input is now an explicit error — silent truncation hid alignment bugs.
 *
 * @throws Error when closes.length !== volumes.length.
 */
export function obvArray(closes: number[], volumes: number[]): number[] {
  if (closes.length !== volumes.length) {
    throw new Error(
      `obvArray: closes (${closes.length}) and volumes (${volumes.length}) length mismatch`,
    )
  }
  if (closes.length === 0) return []
  let cum = 0
  return closes.map((c, i) => {
    if (i === 0) return 0
    if (c > closes[i - 1]) cum += volumes[i]
    else if (c < closes[i - 1]) cum -= volumes[i]
    return cum
  })
}

/**
 * Volume-Weighted Average Price (cumulative from `anchorIndex`).
 *
 * Phase 13 S2 (F2.4): added optional `anchorIndex` to support **anchored
 * VWAP** — the typical use-case in trading (anchored to a prior low,
 * earnings event, session open, etc.). Cumulative-from-start (default
 * anchor=0) is preserved for backward compat but is statistically
 * meaningless for daily-bar series spanning more than ~6 months because
 * long-tail accumulation dwarfs the recent prices.
 *
 * Reference:
 *   - Berkowitz, S. A., Logue, D. E., Noser, E. A. (1988). "The Total Cost
 *     of Transactions on the NYSE." Journal of Finance 43, p97-112.
 *   - Pruitt, S. W. & White, R. E. (1988). Anchored-VWAP variant
 *     used by the CRISMA trading system (Journal of Portfolio Management
 *     14(3), p55-58).
 *
 * @param anchorIndex   Bar index from which accumulation starts.
 *                      Defaults to 0 (legacy cumulative behaviour).
 *                      Returns NaN for bars before the anchor.
 */
export function vwapArray(
  highs: number[],
  lows: number[],
  closes: number[],
  volumes: number[],
  anchorIndex = 0,
): number[] {
  const out: number[] = new Array(closes.length).fill(NaN)
  if (anchorIndex < 0 || anchorIndex >= closes.length) return out
  let cumTPV = 0
  let cumVol = 0
  for (let i = anchorIndex; i < closes.length; i++) {
    const tp = (highs[i] + lows[i] + closes[i]) / 3
    cumTPV += tp * volumes[i]
    cumVol += volumes[i]
    out[i] = cumVol > 0 ? cumTPV / cumVol : NaN
  }
  return out
}

/**
 * Convenience wrapper: VWAP anchored to the last `n` bars (sliding-window).
 * Useful for "session VWAP" on intraday bars or "20-day anchored VWAP" on
 * daily bars without managing the anchor index manually.
 */
export function vwapArrayWindow(
  highs: number[],
  lows: number[],
  closes: number[],
  volumes: number[],
  windowBars: number,
): number[] {
  if (windowBars <= 0 || closes.length === 0) {
    return new Array(closes.length).fill(NaN)
  }
  const anchor = Math.max(0, closes.length - windowBars)
  return vwapArray(highs, lows, closes, volumes, anchor)
}

/**
 * Stochastic RSI returning K and D lines (full-length, NaN-padded).
 *
 * Phase 13 S2 (F2.5): added optional `smoothing` param to choose between
 * SMA (Chande & Kroll 1994 original convention; matches TradingView /
 * ThinkOrSwim defaults) and EMA (legacy default for backward compat).
 *
 * SMA-smoothed StochRSI signals fire ~1-2 bars later than EMA-smoothed,
 * trading earlier action for fewer false signals.
 *
 * Reference: Chande, T. S. & Kroll, S. (1994). The New Technical Trader.
 *            Wiley. p93-104.
 */
export function stochRsiArray(
  closes: number[],
  rsiPeriod = 14,
  kSmooth = 3,
  dSmooth = 3,
  smoothing: 'ema' | 'sma' = 'ema',
): { k: number[]; d: number[] } {
  const rsi = rsiArray(closes, rsiPeriod)
  const stoch = new Array<number>(closes.length).fill(NaN)
  if (rsiPeriod <= 0 || kSmooth <= 0 || dSmooth <= 0 || closes.length < rsiPeriod * 2) return { k: stoch, d: stoch }
  for (let i = rsiPeriod; i < closes.length; i++) {
    const window = rsi.slice(i - rsiPeriod + 1, i + 1)
    const min = Math.min(...window)
    const max = Math.max(...window)
    stoch[i] = max - min > 0 ? ((rsi[i] - min) / (max - min)) * 100 : 50
  }
  const smoothFn = smoothing === 'sma' ? smaArray : emaFull
  // NaN-prefix-safe smoothing. The stoch series is NaN through the RSI
  // warmup, and emaFull seeds its EMA from the mean of the FIRST `period`
  // values — NaN here — which propagated NaN through the ENTIRE k/d output:
  // the default-EMA StochRSI returned all-NaN for every input (found
  // 2026-07-16 via Q-074 direct tests; the prior test only asserted array
  // lengths). k itself is NaN-padded by its own smoothing warmup, so d needs
  // the same treatment. Smooth the finite tail only and re-pad. The SMA path
  // is unchanged by this (its windows already cleared the NaN prefix at the
  // same offset).
  const smoothFinite = (values: number[], period: number): number[] => {
    const out = new Array<number>(values.length).fill(NaN)
    const first = values.findIndex(Number.isFinite)
    if (first < 0) return out
    const tail = smoothFn(values.slice(first), period)
    for (let i = 0; i < tail.length; i++) out[first + i] = tail[i]
    return out
  }
  const k = smoothFinite(stoch, kSmooth)
  const d = smoothFinite(k, dSmooth)
  return { k, d }
}

/**
 * Wilder smoothing — alpha = 1/period (equivalent to an EMA with span 2N-1).
 *
 * This is the smoothing scheme Wilder defined for ADX, ATR, and RSI in
 * "New Concepts in Technical Trading Systems" (1978). It is *not* the same as
 * standard EMA (alpha = 2/(N+1)) — Wilder's reacts more slowly. TA-Lib (the
 * de facto reference) uses Wilder smoothing for ADX/ATR/RSI; charting
 * platforms generally follow.
 *
 * Returns full-length array, NaN before index `period - 1`.
 */
export function wilderSmoothing(values: number[], period: number): number[] {
  const out = new Array<number>(values.length).fill(NaN)
  if (period <= 0 || values.length < period) return out
  // SMA seed for the first `period` values.
  let sum = 0
  for (let i = 0; i < period; i++) sum += values[i]
  let prev = sum / period
  out[period - 1] = prev
  // Recursive Wilder smoothing: prev = prev + (current - prev) / period
  //                          = prev * (1 - 1/period) + current * (1/period)
  for (let i = period; i < values.length; i++) {
    prev = prev + (values[i] - prev) / period
    out[i] = prev
  }
  return out
}

/**
 * ADX (Average Directional Index) returning full-length arrays.
 *
 * Phase 13 S2 fix (F2.2): smoothing now uses Wilder's method per the
 * original 1978 specification. Previously used standard EMA (alpha=2/(N+1)),
 * which produces faster-reacting (more noisy) ADX values that disagree with
 * TA-Lib and charting platforms.
 */
export function adxArray(bars: OhlcBar[], period = 14): {
  adx: number[]
  plusDI: number[]
  minusDI: number[]
} {
  const nanArr = () => new Array<number>(bars.length).fill(NaN)
  if (bars.length < period + 1 || period <= 0) return { adx: nanArr(), plusDI: nanArr(), minusDI: nanArr() }

  const plusDM: number[] = []
  const minusDM: number[] = []
  const tr: number[] = []

  for (let i = 1; i < bars.length; i++) {
    const hl = bars[i].high - bars[i].low
    const hPH = Math.abs(bars[i].high - bars[i - 1].close)
    const lPC = Math.abs(bars[i].low - bars[i - 1].close)
    tr.push(Math.max(hl, hPH, lPC))

    const upMove = bars[i].high - bars[i - 1].high
    const downMove = bars[i - 1].low - bars[i].low
    plusDM.push(upMove > downMove && upMove > 0 ? upMove : 0)
    minusDM.push(downMove > upMove && downMove > 0 ? downMove : 0)
  }

  const trSmooth = wilderSmoothing(tr, period)
  const plusDISmooth = wilderSmoothing(plusDM, period)
  const minusDISmooth = wilderSmoothing(minusDM, period)

  const adxRaw = new Array<number>(bars.length).fill(NaN)
  const plusDIOut = new Array<number>(bars.length).fill(NaN)
  const minusDIOut = new Array<number>(bars.length).fill(NaN)

  for (let i = period; i < bars.length; i++) {
    const trVal = trSmooth[i - 1] // offset by 1 since tr starts at bar 1
    const pdi = trVal > 0 ? (plusDISmooth[i - 1] / trVal) * 100 : 0
    const mdi = trVal > 0 ? (minusDISmooth[i - 1] / trVal) * 100 : 0
    plusDIOut[i] = pdi
    minusDIOut[i] = mdi
    adxRaw[i] = pdi + mdi > 0 ? (Math.abs(pdi - mdi) / (pdi + mdi)) * 100 : 0
  }

  // Smooth the per-bar DX (in adxRaw) with Wilder smoothing → ADX. F2.2 fix.
  const validAdx = adxRaw.slice(period)
  const adxSmoothed = wilderSmoothing(validAdx, period)
  const adxOut = new Array<number>(bars.length).fill(NaN)
  for (let i = 0; i < adxSmoothed.length; i++) {
    adxOut[i + period] = adxSmoothed[i]
  }

  return { adx: adxOut, plusDI: plusDIOut, minusDI: minusDIOut }
}

// ─── Utility: daily returns, max drawdown, Sharpe, Sortino ─────────────────

/**
 * Simple daily returns: r_i = close_i / close_{i-1} - 1.
 *
 * Convention (F2.10 — Phase 13 S2 documentation):
 *   We use SIMPLE returns throughout. Tsay (2010) op cit. p3-7 covers the
 *   tradeoffs vs LOG returns:
 *     • Simple returns aggregate naturally across portfolios (weighted sum).
 *     • Log returns aggregate naturally across time (additive).
 *     • For typical daily moves (|r| < 5%), simple ≈ log to second-order.
 *   Sharpe/Sortino computations that follow are based on simple returns,
 *   matching most institutional reporting conventions (e.g., Bacon 2008
 *   uses simple returns for performance attribution).
 *
 *   For log-return computations (e.g., volatility annualisation), see
 *   `realizedVol` in `lib/quant/regimeDetection.ts` and `logReturns` in
 *   `lib/quant/relativeStrength.ts` which explicitly use Math.log(c/c_prev).
 */
export function dailyReturns(closes: number[]): number[] {
  const r: number[] = []
  for (let i = 1; i < closes.length; i++) {
    if (closes[i - 1] > 0) r.push(closes[i] / closes[i - 1] - 1)
  }
  return r
}

export function maxDrawdown(closes: number[]): { maxDd: number; maxDdPct: number } | null {
  if (closes.length < 2) return null
  let peak = closes[0]
  let maxDd = 0
  let maxDdPct = 0
  for (const c of closes) {
    if (c > peak) peak = c
    const dd = peak - c
    if (dd > maxDd) maxDd = dd
    // The PERCENTAGE drawdown must be measured against the peak that was
    // standing WHEN IT HAPPENED, and tracked independently of the absolute one.
    //
    // The previous version divided the largest absolute drop by the FINAL
    // running peak, so any series that fell and then made a new high reported a
    // fraction of its real risk — and it could only ever err downward. Measured
    // on this repo's own fixtures before the fix:
    //
    //   NVDA  reported 23.4%  true 66.4%   (understated by 43.0pp)
    //   META  reported 37.1%  true 76.7%   (understated by 39.6pp)
    //   AMZN  reported 36.3%  true 55.7%   (understated by 19.5pp)
    //
    // That is the modal case for a 2021-2026 window: crash in 2022, recover by
    // 2026. A risk number that is systematically reassuring is worse than no
    // risk number, which is the PRIME DIRECTIVE's whole point.
    //
    // `maxDd` and `maxDdPct` may now come from DIFFERENT points in the series.
    // That is correct: "largest dollar fall" and "largest proportional fall"
    // are different questions and a low-priced peak can win the second without
    // winning the first.
    const ddPct = peak > 0 ? dd / peak : 0
    if (ddPct > maxDdPct) maxDdPct = ddPct
  }
  return { maxDd, maxDdPct }
}

/**
 * A standard deviation this small is a series without spread, not a denominator: equal returns less
 * a rate leave a rounding error of about 1e-20, and a Sharpe of minus three quadrillion (Q-214).
 */
export const FLAT_SD = 1e-10

/**
 * Sample Sharpe (daily), annualized.
 *
 * Phase 13 S2 fix (F1.6): annualization is now configurable. Default 252 for
 * US equities; pass 365 for crypto (24/7 trading). Previously hardcoded 252,
 * which understated crypto Sharpe by sqrt(252/365) ≈ 17%.
 *
 * @param returns        Daily returns series (decimal, e.g. 0.01 = 1%).
 * @param rfAnnual       Annualized risk-free rate; default 4%.
 * @param annualization  Trading periods per year; default 252.
 */
export function sharpeRatio(
  returns: number[],
  rfAnnual = 0.04,
  annualization = 252,
): number | null {
  // Q110-Q4f (2026-09-06) — this parameter is ANNUAL and its sibling
  // `sortinoRatio`'s is DAILY. Two functions in this file, adjacent in the
  // source, taking the same concept in different units, both typed `number`.
  // I passed the daily rate to both while delegating `benchmark-enhanced.ts` to
  // this SSOT: it silently set the risk-free rate to 0.045/252 ≈ 1.8e-4 and
  // typecheck was clean. Nothing in the type system can see it, so this makes
  // the mistake LOUD instead. No real annual risk-free rate is under 5 bps,
  // while a daily one is ~2 bps, so the two are cleanly separable.
  if (rfAnnual !== 0 && rfAnnual > 0 && rfAnnual < 0.0005) {
    throw new Error(
      `sharpeRatio: rfAnnual=${rfAnnual} is implausibly small for an ANNUAL rate — ` +
        'this parameter is annual and is divided by `annualization` internally. ' +
        'Did you pass a DAILY rate? (sortinoRatio takes a daily MAR; this does not.)',
    )
  }
  if (returns.length < 20) return null
  const rfD = rfAnnual / annualization
  const excess = returns.map((x) => x - rfD)
  const mean = excess.reduce((a, b) => a + b, 0) / excess.length
  const v = excess.reduce((s, x) => s + (x - mean) ** 2, 0) / Math.max(1, excess.length - 1)
  const sd = Math.sqrt(Math.max(v, 0))
  if (sd < FLAT_SD) return null
  return (mean / sd) * Math.sqrt(annualization)
}

/**
 * Sortino ratio — canonical single-source-of-truth implementation.
 *
 * Phase 13 S2 fix (F2.1 + F1.16): Three divergent Sortino implementations existed
 * (engine.ts, portfolioBacktest.ts, indicators.ts) — this is now the canonical one.
 * Other call-sites import from here.
 *
 * Formula (target semideviation — the square root of the second lower partial
 * moment, Fishburn 1977 / Bawa 1975, as used by Sortino & van der Meer 1991):
 *   downsideDeviation = sqrt( sum( min(0, r - MAR)^2 ) / N )
 *   Sortino           = ((mean - MAR) / downsideDeviation) * sqrt(annualization)
 *
 * Key choices:
 *   - Denominator is N (ALL observations), not n_d (the count below target).
 *
 *     MIGRATION NOTE — Q110-Q4b (2026-09-06). This divided by n_d until today,
 *     and the docstring here defended it with "Using N understates downside
 *     deviation, inflating Sortino by sqrt(N/n_d)" — a sentence that PRESUMED
 *     ITS OWN CONCLUSION. The arithmetic was right; the normative direction was
 *     backwards.
 *
 *     `LPM₂(τ) = E[min(0, R − τ)²]` is an expectation over the FULL distribution
 *     of R. The integrand vanishes above τ; the MEASURE does not. The sample
 *     analogue of an expectation divides by N. Dividing by n_d instead computes
 *
 *         E[(R−τ)² | R < τ] = LPM₂(τ) / F(τ)
 *
 *     — the CONDITIONAL shortfall severity, a different functional. Identically
 *     `dsd_nd = dsd_N / sqrt(F(τ))` with `F(τ) ≈ n_d/N`, so against the standard
 *     estimand the n_d form was biased UPWARD by `1/sqrt(F(τ))`.
 *
 *     The structural objection is the stronger of the two and needs no citation:
 *     under n_d the statistic is INVARIANT TO HOW OFTEN YOU LOSE. Two strategies
 *     with identical loss magnitudes, one losing 10% of the time and one 90%,
 *     scored the same. Risk is frequency × severity; a measure that discards
 *     frequency is not measuring risk.
 *
 *     MEASURED EFFECT, and it is a RESCALE, not an improvement. The factor is
 *     `1/sqrt(F(τ))`, which magnifies in BOTH directions:
 *
 *       price-return path (MAR=0, continuously invested), N/n_d ≈ 2.08:
 *         AAPL   0.6529 →  0.9556      AVGO   1.2774 →  1.8600
 *         AMT   −0.2268 → −0.3225      APD    0.1999 →  0.2846
 *       backtest path (MAR=rfDaily, mostly-flat curve), N/n_d ≈ 1.00–1.10:
 *         mean factor 1.0199 on values that are NEGATIVE — i.e. slightly worse.
 *
 *     Applied because it is correct, not because it helps — the same standard
 *     `Q-084` set when it moved DSR 0.0723 → 0.3439. The precondition
 *     `quant-validator` attached to this change was removing the unsourced
 *     ">1.5 indicates good downside management" band from `lib/metricGlossary.ts`,
 *     since AVGO crosses it on the definitional change alone; that band was
 *     struck by `Q110-Q4c` before this landed.
 *
 *   - Minimum n_d ≥ 30 for statistically stable estimate (Bacon 2008 p107).
 *     NOTE: measured 2026-09-05, this gate has ZERO firing instances on any live
 *     path — n_d ≈ N on the backtest path and ≈ 0.47N on the price path. It
 *     nulls instruments only under MAR = 0 on a strategy curve, a combination no
 *     production call site produces. Its unit test exercises that signature.
 *   - MAR (Minimum Acceptable Return) is configurable as a daily rate. Pass
 *     `marDaily = rfAnnual / annualization` to use risk-free rate as MAR.
 *   - Numerator uses (mean - MAR), matching the MAR used in the denominator.
 *
 * Returns null when:
 *   - returns.length < 30
 *   - n_d (negative excess returns) < 30
 *   - the RETURN SERIES has no dispersion (Q110-Q4) — matching `sharpeRatio`
 *   - downsideDeviation is degenerate (zero or non-finite)
 *
 * @param returns        Daily return series (decimal, e.g. 0.01 = 1%).
 * @param marDaily       Minimum Acceptable Return as a daily rate. Default 0
 *                       (any negative return counts as downside).
 * @param annualization  Trading periods per year (252 equities, 365 crypto).
 */
export function sortinoRatio(
  returns: number[],
  marDaily = 0,
  annualization = 252,
): number | null {
  // Q110-Q4f — the mirror of the guard in `sharpeRatio`. This parameter is a
  // DAILY target return; an annual one (~0.045) passed here would be a MAR of
  // 4.5% PER DAY and would silently make every observation a shortfall.
  if (marDaily > 0.01) {
    throw new Error(
      `sortinoRatio: marDaily=${marDaily} exceeds 1% PER DAY — ` +
        'this parameter is a daily target return, not an annual one. ' +
        'Pass `rfAnnual / annualization`. (sharpeRatio takes the annual rate; this does not.)',
    )
  }
  if (returns.length < 30) return null
  const negDevs = returns
    .map((x) => Math.min(0, x - marDaily))
    .filter((x) => x < 0)
  if (negDevs.length < 30) return null

  // Q110-Q4 (2026-09-05) — A RATIO NEEDS DISPERSION IN THE RETURNS, NOT MERELY
  // AN OFFSET FROM MAR. `sharpeRatio` above guards the same way and
  // returns null on a constant series. This function's own degeneracy guard
  // below CANNOT fire in the same situation: with MAR = m > 0 and every return
  // equal, each deviation is exactly −m, so `dsd = m`, comfortably above any
  // epsilon. The whole expression then collapses to a constant:
  //
  //     Sortino = (0 − m)/m × sqrt(ann) = −sqrt(ann),  for ANY instrument
  //
  // Measured on the committed fixtures: TWENTY of 56 instruments returned
  // −15.874507866387 — that is −sqrt(252) to floating-point accumulation — and
  // ALL TWENTY had `totalTrades === 0`. A constant encoding "never opened a
  // position" was rendered as an instrument-specific risk-adjusted return, in
  // `AnalysisTab` beside a Sharpe that correctly showed `—` on the same row.
  //
  // The guard is deliberately the SAME test Sharpe uses, on the same series, so
  // the two metrics can no longer disagree about whether a series is gradeable.
  const mean = returns.reduce((a, b) => a + b, 0) / returns.length
  const spread = Math.sqrt(
    returns.reduce((s, x) => s + (x - mean) ** 2, 0) / Math.max(1, returns.length - 1),
  )
  if (!Number.isFinite(spread) || spread < FLAT_SD) return null

  // Q110-Q4b: divide by N, not by negDevs.length. See the migration note above.
  const downsideVariance =
    negDevs.reduce((s, x) => s + x * x, 0) / returns.length
  const dsd = Math.sqrt(downsideVariance)
  if (!Number.isFinite(dsd) || dsd < 1e-12) return null

  const ratio = ((mean - marDaily) / dsd) * Math.sqrt(annualization)
  return Number.isFinite(ratio) ? ratio : null
}
