import { currencyOf } from '@/lib/format'
import { pearsonCorrelation } from './correlation'

/** Why a price whose day ends at another time than SPY's has no correlation to it (Q-203). */
export const SPY_DAY_MISMATCH =
  "No correlation to SPY: it needs daily closes from about New York's closing time. We show it only for exchanges in the Americas and for crypto."

/** How the beta of a share outside the Americas is made (Q-205). */
export const BETA_WITH_DAY_BEFORE =
  'Most exchanges outside the Americas close before New York, so beta adds up what the price does with SPY on the same day and with SPY the day before (Dimson 1979), over up to one year. After ± stands one standard error: the true value lies within two of them about 95% of the time.'

/** Outside the Americas the method is tested on shares only. */
export const NO_BETA_ABROAD = 'No beta to SPY: outside the Americas we show one only for what Yahoo lists as a share.'

/** Returns that two series must share before a correlation is shown. */
const MIN_SHARED_RETURNS = 30

/** Why a price that did not move over these returns has no correlation, or no beta outside the Americas. */
export const flatPrice = (returns: number, figure = 'correlation') => `No ${figure} to SPY: the price did not change in the last ${returns} sessions.`

/** Why a stock has neither beta nor correlation to SPY; null when it can have them. What a reload cannot cure comes before what it can. */
export function whyNoSpyFigures(days: { own: number; spy: number }, sharedReturns: number, endsWithNewYork: boolean): string | null {
  const notLoaded = (name: string) => `No beta or correlation to SPY: the price history of ${name} did not load.`
  if (!days.own) return notLoaded('this symbol')
  if (!endsWithNewYork) return SPY_DAY_MISMATCH
  if (!days.spy) return notLoaded('SPY')
  return sharedReturns < MIN_SHARED_RETURNS
    ? `No beta or correlation to SPY: they need at least ${MIN_SHARED_RETURNS} shared daily returns, and there are ${sharedReturns}.`
    : null
}

/**
 * What every comparison with SPY leaves out when the price is not in US dollars; null when
 * nothing (Q-208). Measured on eight companies listed both ways, three years: the 60-day
 * figure differs by 1.6 to 3.6 points (median) and has the other sign in 3% to 12% of windows.
 */
export function currencyGap(priceUnit: string | null | undefined): string | null {
  const currency = currencyOf(priceUnit)
  if (currency === 'USD') return null
  return currency
    ? `Quoted in ${currency}, SPY in US dollars; the change of the exchange rate is left out.`
    : 'Yahoo did not say which currency this price is in. If it is not US dollars, the change of the exchange rate is left out.'
}

/** Align two close series by trading day key (YYYY-MM-DD). */
export function alignCloses(
  datesA: string[],
  closesA: number[],
  datesB: string[],
  closesB: number[]
): { a: number[]; b: number[] } {
  const mapB = new Map<string, number>()
  for (let i = 0; i < datesB.length; i++) mapB.set(datesB[i], closesB[i])
  const a: number[] = []
  const b: number[] = []
  for (let i = 0; i < datesA.length; i++) {
    const d = datesA[i]
    const ca = closesA[i]
    const cb = mapB.get(d)
    if (cb != null && ca > 0 && cb > 0) {
      a.push(ca)
      b.push(cb)
    }
  }
  return { a, b }
}

/**
 * Per-bar LOG returns r_i = ln(c_i / c_{i-1}).
 *
 * Convention (Phase 14 Q2-M-1 doc'd): used here because the consumers are
 * Pearson correlation and other time-series statistics. Log returns are
 * additive over time and have a more symmetric distribution, which makes
 * the standard correlation/covariance moments better-behaved (especially
 * at long horizons).
 *
 * Reference: Tsay (2010) "Analysis of Financial Time Series" pp 3–7 —
 * "log returns aggregate over time, simple returns aggregate across
 * portfolios." Sister conventions:
 *   • `lib/quant/volatility.ts`, `lib/quant/regimeDetection.ts` — log
 *     returns (time-aggregation problem).
 *   • `lib/quant/indicators.ts::dailyReturns`, `trailingReturn` below —
 *     simple returns (portfolio-aggregation / cumulative-performance).
 */
export function logReturns(closes: number[]): number[] {
  const r: number[] = []
  for (let i = 1; i < closes.length; i++) {
    if (closes[i - 1] > 0 && closes[i] > 0) r.push(Math.log(closes[i] / closes[i - 1]))
  }
  return r
}

/**
 * Pearson correlation with tail-aligned, length-tolerant inputs and a
 * minimum-sample gate (n ≥ 10) suitable for time-series usage.
 *
 * Phase 13 S2 fix: delegates to canonical `pearsonCorrelation` in
 * `lib/quant/correlation.ts` (which adds zero-variance + non-finite
 * guards). Previously this file had a separate inline implementation —
 * a single source-of-truth violation.
 */
export function correlation(x: number[], y: number[]): number | null {
  const n = Math.min(x.length, y.length)
  if (n < 10) return null
  return pearsonCorrelation(x.slice(-n), y.slice(-n))
}

/** What is left of `y` when a constant and `x` have explained what they can. */
function residuals(y: number[], x: number[]): number[] {
  const mean = (v: number[]) => v.reduce((sum, value) => sum + value, 0) / v.length
  const [my, mx] = [mean(y), mean(x)]
  const slope = x.reduce((sum, v, i) => sum + (v - mx) * (y[i] - my), 0) / x.reduce((sum, v) => sum + (v - mx) ** 2, 0)
  return y.map((v, i) => v - my - slope * (x[i] - mx))
}

/**
 * Beta of a share whose day ends before New York's, null for a price that never moves: the sum of its slopes on SPY's return of the same day and of the
 * trading day before (Dimson 1979, one lag), with the standard error of that sum (White 1980, HC1). Why this method,
 * and how it was tested: reviews/q205-beta-other-hours-2027-01-01.md.
 *
 * Both series hold the returns of the same days, oldest first. With a = same day and b = day before,
 * β₁a + β₂b = (β₁ + β₂)b + β₁(a − b), so the sum is the slope on b beside a − b (Frisch and Waugh 1933).
 */
export function betaWithDayBefore(stock: number[], spy: number[]): { beta: number; standardError: number } | null {
  const before = spy.slice(0, -1)
  const change = before.map((b, i) => spy[i + 1] - b)
  const own = residuals(before, change)
  const rest = residuals(stock.slice(1), change)
  const spread = own.reduce((sum, v) => sum + v * v, 0)
  const beta = own.reduce((sum, v, i) => sum + v * rest[i], 0) / spread
  const noise = own.reduce((sum, v, i) => sum + (v * (rest[i] - beta * v)) ** 2, 0)
  const standardError = Math.sqrt((own.length / (own.length - 3)) * noise) / spread
  return Number.isFinite(beta) && standardError > 0 ? { beta, standardError } : null
}

/**
 * Total SIMPLE return over the last `days` trading sessions:
 *   r = c_last / c_{last-days} - 1
 *
 * Convention (Phase 14 Q2-M-1 doc'd): simple returns are correct here
 * because the consumers (relative-strength ranking, leadership analysis,
 * `excessReturn` below) are cumulative-performance measures that need to
 * compose multiplicatively across instruments / weights — i.e. the
 * portfolio-aggregation case in Tsay (2010) pp 3–7. Using log returns
 * here would silently distort percentile rankings whenever moves are
 * large (a +10% simple return is 0.0953 in log space — small at the bar
 * level, but the ordering of multi-month winners can flip).
 */
export function trailingReturn(closes: number[], days: number): number | null {
  if (closes.length < days + 1) return null
  const old = closes[closes.length - 1 - days]
  const last = closes[closes.length - 1]
  if (old <= 0) return null
  return last / old - 1
}

/** Stock return minus benchmark return (same window). */
export function excessReturn(
  stockCloses: number[],
  benchCloses: number[],
  days: number
): number | null {
  const rs = trailingReturn(stockCloses, days)
  const rb = trailingReturn(benchCloses, days)
  if (rs == null || rb == null) return null
  return rs - rb
}


