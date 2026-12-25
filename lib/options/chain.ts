/**
 * Options chain fetcher — wraps yahoo-finance2 options() and enriches each
 * contract with Black-Scholes Greeks computed from the Yahoo IV.
 */

import YahooFinance from 'yahoo-finance2'
import { greeks } from './greeks'
import type { Greeks } from './greeks'
import { withRetry } from '@/lib/api/reliability'
import { sessionEndInstant } from '@/lib/api/marketHours'

// ─── Types ───────────────────────────────────────────────────────────────────

/** Normalised options contract from Yahoo Finance. */
export interface CallOrPut {
  contractSymbol: string
  strike: number
  currency?: string
  lastPrice: number
  change: number
  percentChange?: number
  volume?: number
  openInterest?: number
  bid?: number
  ask?: number
  contractSize: string
  /** The close of the expiry day in New York. */
  expiration: Date
  lastTradeDate: Date
  /** For the time really left. null when Yahoo has none that comes from a bid and an ask, or one outside MIN_IV to MAX_IV.
   *  In a chain the call and the put of a strike share one, and have none when the one out of the money has none. */
  impliedVolatility: number | null
  inTheMoney: boolean
}

/** The Greeks are null together, when an input to compute them from is missing. */
export interface EnrichedContract extends CallOrPut {
  delta: number | null
  gamma: number | null
  /** $/day */
  theta: number | null
  /** per 1 vol-point */
  vega: number | null
  rho: number | null
}

export interface EnrichedChain {
  ticker: string
  underlyingPrice: number
  expirationDates: Date[]
  currentExpiry: Date | null
  calls: EnrichedContract[]
  puts: EnrichedContract[]
}

// ─── Internals ────────────────────────────────────────────────────────────────

const yahooFinance = new YahooFinance()

// Phase 13 S2 (F1.4 partial) + Phase 15 Q-052-NEW (2026-05-24):
// Switched from the static OPTIONS_RFR_ANNUAL constant to the tenor-matched
// FRED-backed `getRiskFreeRateSync(daysToExpiry)`. When QUANTAN_FRED_PREWARM=1
// is set in the production env, the cache is warmed at module init and per-
// contract Greeks reflect the prevailing tenor-matched Treasury yield. When
// unset (tests, CI, canonical benchmark), the sync helper returns the static
// fallback (5.25% for ≤90d via OPTIONS_RFR_ANNUAL, 4.5% otherwise via
// BACKTEST_RFR_ANNUAL) — identical pre-Q-052 behaviour.
import { getRiskFreeRateSync } from '@/lib/quant/riskFreeRate'

function toDate(d: unknown): Date {
  if (d instanceof Date) return d
  return new Date((d as string | number | null) || NaN) // null would be 1970, an expiry long past
}

/**
 * Below 0.1% it is the lower end of Yahoo's search: the price is at or under the intrinsic
 * value, so no volatility fits it. Before the open on 2026-12-23, 5% of 7,821 contracts with
 * a bid and an ask had 0.00001.
 */
export const MIN_IV = 0.001
/** 500%: above it Yahoo's figure is taken for an error. */
export const MAX_IV = 5

/**
 * Yahoo's implied volatility (0.25 is 25%), or null when it does not come from a bid and an ask.
 *
 * Without either, Yahoo sends a placeholder: 0.00001, or 1, 1/2, 1/4 and so on, the steps of a
 * search that had no price (99% of 11,548 contracts, same morning). With an ask alone it takes
 * the middle of 0 and the ask, a price that nobody quoted.
 */
function impliedVolatilityOf(raw: Record<string, unknown>): number | null {
  const iv = Number(raw.impliedVolatility)
  if (!(Number(raw.bid) > 0 && Number(raw.ask) > 0) || !(iv >= MIN_IV)) return null
  // Q3-H-3 (Phase 14): above 500% it is most likely a percentage, which would
  // blow up every Greek. Logged, so that a change of Yahoo's format shows early.
  if (iv > MAX_IV) {
    console.warn(JSON.stringify({
      event: 'options.iv_out_of_range',
      symbol: String(raw.contractSymbol ?? ''),
      raw: iv,
    }))
    return null
  }
  return iv
}

/**
 * Yahoo counts the time to expiry in whole days, today included: an option that ends today has a
 * full day left, all session long. Measured on 2026-12-23 and 24 with volatilities of our own, from
 * the middle of bid and ask and the forward that put-call parity gives: 1.04, 4.86, 7.79 and 29.07
 * days for expiries 0, 4, 7 and 29 days ahead, over 1,000 contracts. Its day changes at midnight
 * UTC, in the evening of New York: from 23:50 to 00:20 UTC on 2026-12-25 each time fell by one day.
 *
 * A price fixes the volatility times the root of the time, so the volatility for the time that is
 * really left is Yahoo's times the root of Yahoo's time over ours: twice as high with six hours to go.
 */
function forTimeLeft(iv: number, expiry: Date, now: number, years: number): number {
  return iv * Math.sqrt(yahooYears(expiry, now) / years)
}

function yahooYears(expiry: Date, now: number): number {
  return (Math.floor(expiry.getTime() / DAY_MS) - Math.floor(now / DAY_MS) + 1) / 365
}

function normaliseContract(raw: Record<string, unknown>): CallOrPut {
  return {
    contractSymbol: String(raw.contractSymbol ?? ''),
    strike: Number(raw.strike ?? 0),
    currency: raw.currency != null ? String(raw.currency) : undefined,
    lastPrice: Number(raw.lastPrice ?? 0),
    change: Number(raw.change ?? 0),
    percentChange: raw.percentChange != null ? Number(raw.percentChange) : undefined,
    volume: raw.volume != null ? Number(raw.volume) : undefined,
    openInterest: raw.openInterest != null ? Number(raw.openInterest) : undefined,
    bid: raw.bid != null ? Number(raw.bid) : undefined,
    ask: raw.ask != null ? Number(raw.ask) : undefined,
    contractSize: String(raw.contractSize ?? 'REGULAR'),
    expiration: sessionEndInstant(toDate(raw.expiration)),
    lastTradeDate: toDate(raw.lastTradeDate ?? raw.expiration),
    impliedVolatility: impliedVolatilityOf(raw),
    inTheMoney: Boolean(raw.inTheMoney),
  }
}

/**
 * Day-count convention (F3.7 — Phase 13 S2 documentation):
 * ────────────────────────────────────────────────────────
 *   Time-to-expiry is computed in CALENDAR DAYS / 365 (ACT/365). Theta is
 *   subsequently divided by 365 in `greeks()` to produce per-calendar-day
 *   theta. This matches Hull (2017) op cit. p385 and Bloomberg defaults.
 *
 *   Alternative conventions in use elsewhere:
 *     • Trading-day basis (252)   — used by some venues for theta annualisation
 *     • Business-day basis (≈252) — used by some IRS / OIS desks
 *
 *   Switching conventions changes theta by ~30% (252 vs 365 → 0.69× factor)
 *   so any platform reading our theta values must use ACT/365.
 *
 * Dividend yield (Merton 1973 — Phase 13 S2 gap close):
 * ──────────────────────────────────────────────────────
 *   The `greeks()` function was extended earlier in this phase to accept
 *   `q` (continuous dividend yield). Without `q`, BS-1973 prices puts
 *   too low and calls too high for any dividend-paying underlying. This
 *   function now forwards a caller-supplied `q` (default 0 for
 *   back-compat). The `fetchOptionsChain` API takes a `dividendYield`
 *   parameter that flows through here.
 */
function enrichContract(
  contract: CallOrPut,
  spot: number,
  today: number,
  type: 'call' | 'put',
  q = 0,
): EnrichedContract {
  const T = Math.max(0, (contract.expiration.getTime() - today) / (365 * 24 * 60 * 60 * 1000))
  const iv = contract.impliedVolatility
  const sigma = iv !== null && T > 0 ? forTimeLeft(iv, contract.expiration, today, T) : iv

  // Q-052-NEW: tenor-matched risk-free rate. T is in years; convert to days
  // for the seriesId lookup (DGS3MO / DGS1 / DGS2 / DGS10). When the FRED
  // cache is cold, this returns the static OPTIONS_RFR_ANNUAL / BACKTEST_
  // RFR_ANNUAL fallback so behaviour matches pre-Q-052 in tests / CI.
  const daysToExpiry = T * 365
  const RISK_FREE_RATE = getRiskFreeRateSync(daysToExpiry)

  // After its close a contract is worth its intrinsic value, whatever its volatility was:
  // greeks() gives a delta of 0 or ±1 there and zero for the rest (Hull 2017, p. 373).
  if (!(spot > 0 && contract.strike > 0 && (T === 0 || (T > 0 && sigma !== null)))) {
    return { ...contract, impliedVolatility: sigma, delta: null, gamma: null, theta: null, vega: null, rho: null }
  }
  const g: Greeks = greeks(spot, contract.strike, T, RISK_FREE_RATE, sigma ?? 0, type, q)

  return { ...contract, impliedVolatility: sigma, ...g }
}

// ─── Public API ───────────────────────────────────────────────────────────────

const DAY_MS = 24 * 60 * 60_000

/** In its last hour an option's gamma says little: at the strike it grows without limit. */
const LAST_HOUR_MS = 60 * 60_000

/**
 * Fetches an enriched options chain for `symbol`.
 *
 * @param symbol  Yahoo-normalized ticker (e.g. 'AAPL', '^SPX').
 * @param date    Optional target expiration. If omitted, returns the first
 *                one with more than an hour left until its close.
 * @param dividendYield  Optional continuous dividend yield (e.g. 0.014 for
 *                       SPY's 1.4%). Forwarded to greeks() for Merton-
 *                       extended pricing. Defaults to 0 for back-compat —
 *                       callers should supply this whenever the underlying
 *                       is known to yield. The yahoo-finance2 quote
 *                       response includes `trailingAnnualDividendYield`
 *                       which can be passed by the API route.
 *
 * The route reads Yahoo's quote first to extract dividendYield, then
 * passes it here. This keeps fetchOptionsChain a pure function over
 * its inputs.
 */
export async function fetchOptionsChain(
  symbol: string,
  date?: Date,
  dividendYield = 0,
): Promise<EnrichedChain> {
  // Use validateResult: false to tolerate Yahoo schema drift.
  // Wrapped in withRetry to apply a per-call timeout and one retry,
  // matching the pattern used by /api/prices and /api/fundamentals.
  const ask = (expiry?: Date) => withRetry(
    () =>
      (yahooFinance as unknown as {
        options(
          symbol: string,
          queryOptions?: { date?: Date },
          moduleOptions?: { validateResult: boolean },
        ): Promise<Record<string, unknown>>
      }).options(symbol, expiry ? { date: expiry } : {}, { validateResult: false }),
    { attempts: 2, timeoutMs: 7000, retryLabel: `options chain ${symbol}` },
  )
  const blockOf = (answer: Record<string, unknown>) =>
    (answer.options as { calls?: Record<string, unknown>[]; puts?: Record<string, unknown>[]; expirationDate?: unknown }[] | undefined)?.[0]
  const hasTime = (expiry: Date) => sessionEndInstant(expiry).getTime() - Date.now() > LAST_HOUR_MS

  const first = await ask(date)
  let raw = first
  const expirationDates = ((raw.expirationDates as unknown[]) ?? []).map(toDate)
  // An answer holds the contracts of one expiry, the first when none was asked for. Once
  // that one is as good as over, the next one is worth showing, and has to be asked for.
  const front = blockOf(first)
  if (!date && front && !hasTime(toDate(front.expirationDate))) {
    const next = expirationDates.find(hasTime)
    // A failed second answer, or one without contracts or expiry, is no reason to lose the first.
    const later = next && await ask(next).catch((err: unknown) => {
      console.warn('[options chain] next expiry failed for', symbol, err)
      return undefined
    })
    const held = later && blockOf(later)
    if (later && held?.expirationDate != null && (held.calls?.length || held.puts?.length)) raw = later
  }

  const block = blockOf(raw) ?? {}
  const priceIn = (answer: Record<string, unknown>) => Number((answer.quote as Record<string, unknown> | undefined)?.regularMarketPrice ?? 0)
  const spot = priceIn(raw) || priceIn(first)
  const today = Date.now()

  // Defensive clamp: dividend yield outside [0, 0.20] is almost certainly
  // a misreading (REIT yields top out around 12%; energy MLPs ~10%).
  // Clamp to prevent absurd pricing from a corrupted upstream value.
  const q = Number.isFinite(dividendYield) && dividendYield >= 0 && dividendYield <= 0.20
    ? dividendYield : 0

  // A call and a put of one strike have one volatility (put-call parity: Hull 2017, ch. 20). Yahoo gives
  // two, because it sets quotes that are 15 minutes old against a newer share price, and leaves out
  // interest and dividends. That moves the volatility of the call by -(delta of the call) and that of
  // the put by +(1 - delta of the call), both over vega. So each one is weighted with the size of the
  // delta of the other, and the error cancels to first order. Far from the price that leaves the
  // contract out of the money, whose quote is the one that says something about volatility: without
  // it there is none. Limit: a price error can push the contract in the money below its intrinsic
  // value. Yahoo then sends its floor, the other one stands alone, and nothing cancels (5 of 43
  // strikes near the price on an expiry day, 6 of 153 four to seven days out, none after 20 days).
  const calls = (block.calls ?? []).map(normaliseContract)
  const puts = (block.puts ?? []).map(normaliseContract)
  const quoted = (side: CallOrPut[]) => new Map(side.filter((c) => c.impliedVolatility !== null).map((c) => [c.strike, c.impliedVolatility]))
  const ofCall = quoted(calls)
  const ofPut = quoted(puts)
  const volatility = (strike: number, expiry: Date): number | null => {
    const call = ofCall.get(strike) ?? null
    const put = ofPut.get(strike) ?? null
    const outOfTheMoney = strike < spot ? put : call
    if (outOfTheMoney === null || call === null || put === null) return outOfTheMoney
    const delta = greeks(spot, strike, yahooYears(expiry, today), 0, outOfTheMoney, 'call').delta
    return (1 - delta) * call + delta * put
  }
  const shared = (c: CallOrPut): CallOrPut => ({ ...c, impliedVolatility: volatility(c.strike, c.expiration) })

  return {
    ticker: String(raw.underlyingSymbol ?? symbol),
    underlyingPrice: spot,
    expirationDates,
    currentExpiry: block.expirationDate != null ? toDate(block.expirationDate) : null,
    calls: calls.map((c) => enrichContract(shared(c), spot, today, 'call', q)),
    puts: puts.map((p) => enrichContract(shared(p), spot, today, 'put', q)),
  }
}
