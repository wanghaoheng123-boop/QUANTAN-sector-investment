/**
 * Options chain fetcher — wraps yahoo-finance2 options(), takes the volatility of each strike
 * from its bid and ask, and enriches each contract with Black-Scholes Greeks.
 */

import YahooFinance from 'yahoo-finance2'
import { yahooOptions } from '@/lib/data/yahooOptions'
import { blackScholesPrice, greeks, impliedVolatility } from './greeks'
import type { Greeks } from './greeks'
import { withRetry } from '@/lib/api/reliability'
import { lastSessionDateYmd, lastSessionMoment, nyDateYmd, sessionEndInstant } from '@/lib/api/marketHours'

// ─── Types ───────────────────────────────────────────────────────────────────

/** Normalised options contract from Yahoo Finance. */
export interface CallOrPut {
  contractSymbol: string
  strike: number
  currency?: string
  lastPrice: number
  /** Q-156: null when the vendor gives none — never a measured-looking 0. */
  change: number | null
  percentChange?: number
  /** Contracts traded in the latest session; missing when the vendor gives none, or no day of the last trade. */
  volume?: number
  openInterest?: number
  bid?: number
  ask?: number
  contractSize: string
  /** The close of the expiry day in New York. */
  expiration: Date
  /** When `lastPrice` was paid. */
  lastTradeDate: Date | null
  /** Not known to have traded in the latest session: `lastPrice` is older. */
  idle: boolean
  /** One for the call and the put of a strike, for the time left: see volatilityByStrike. */
  impliedVolatility: number | null
  /** Its quotes also fit a volatility a tenth lower: see volatilityByStrike. */
  roughVolatility: boolean
  inTheMoney: boolean
}

type Quote = { strike: number; bid: number; ask: number }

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

const yahooFinance = new YahooFinance(yahooOptions)

// Phase 13 S2 (F1.4 partial) + Phase 15 Q-052-NEW (2026-05-24):
// Switched from the static OPTIONS_RFR_ANNUAL constant to the tenor-matched
// FRED-backed `getRiskFreeRateSync(daysToExpiry)`. When QUANTAN_FRED_PREWARM=1
// is set in the production env, the cache is warmed at module init and per-
// contract Greeks reflect the prevailing tenor-matched Treasury yield. When
// unset (tests, CI, canonical benchmark), the sync helper returns the static
// fallback (5.25% for ≤90d via OPTIONS_RFR_ANNUAL, 4.5% otherwise via
// BACKTEST_RFR_ANNUAL) — identical pre-Q-052 behaviour.
import { getRiskFreeRateSync } from '@/lib/quant/riskFreeRate'
import { finiteNumber } from '@/lib/vendorNumber'

function toDate(d: unknown): Date {
  if (d instanceof Date) return d
  return new Date((d as string | number | null) || NaN) // null would be 1970, an expiry long past
}

/**
 * Yahoo's dividend yield as a fraction (0.03 is 3%), 0 when it names none.
 *
 * `dividendYield` is in percent. Compared on 2026-12-23 with the dividends of the last 365 days, it
 * was close for ordinary shares, receipts and funds, and far too low for some option-income funds
 * (SPYI, QQQI, XDTE, QDTE, SVOL, QYLD). `trailingAnnualDividendYield` was 0 for these too, and wrong
 * for receipts such as TSM and NVO. A yield above 100% counts as 100%.
 */
function dividendYieldOf(quote: Record<string, unknown> | undefined): number {
  const y = Number(quote?.dividendYield) / 100
  return y > 0 ? Math.min(y, 1) : 0
}

const bothQuoted = (c?: Quote): c is Quote => c !== undefined && c.bid > 0 && c.ask >= c.bid
const middle = (c: Quote) => (c.bid + c.ask) / 2

/** A volatility is rough when the quotes it comes from also fit one this much lower. */
const ROUGH_BELOW = 0.1

/**
 * The volatility of each strike of one expiry, from the quotes alone.
 *
 * A call and a put of one strike have one volatility (put-call parity: Hull 2017, ch. 20). The contract
 * out of the money says what it is: the price of the other one is mostly its value on exercise. What is
 * out of the money is measured from the forward, not from the share price, which is up to 15 minutes
 * newer than the quotes. The forward comes from the strike at which the call and the put cost most
 * nearly the same (Cboe, "Volatility Index Methodology", step 1). Half of both spreads is added to
 * that difference, so that the empty quotes of an illiquid strike do not win by chance.
 *
 * No volatility: when that contract lacks a usable bid and ask, when no strike has all four quotes, when
 * the expiry is over, and when no volatility up to MAX_IV gives the price. The vendor's own figure is
 * not used: its count of the time left can only be guessed. Converted to the time left, as this page
 * did, it lay between the volatility of the bid and that of the ask for 213 of 566 strikes within half
 * a standard deviation of the forward (14 securities, one fetch, 2026-12-31).
 *
 * It is rough when the quotes also fit a volatility a tenth lower: at that volatility the contract would
 * still cost more than its bid, with the forward as far off as the bids and asks of the pair allow. One
 * pair sets the forward of the whole expiry, so a wide pair makes the strikes near the forward rough
 * first. Measured before the limit was set (18 securities, 87 expiries, one fetch, 2026-12-31): 388 of
 * 4,624 strikes. Within a standard deviation of the forward 63 of 1,470: none of SPY, QQQ, IWM, TSLA,
 * AAPL, NVDA, JPM, TLT and GLD, all 18 of SPYI, 21 of 60 of XLE. No strike fitted a volatility a tenth
 * higher and not one a tenth lower, so the ask is not asked.
 *
 * Limit: American options are priced like European ones. The right to exercise early makes the put of
 * the pair dearer, which lowers the forward: without a dividend a volatility is up to 0.3 points off at
 * 90 days, 1.0 at a year and 1.7 at two (compared with an 800-step tree), and 10 points at 30 days
 * where borrowing the share costs 150% a year.
 */
export function volatilityByStrike(
  calls: Quote[], puts: Quote[], years: number, rate: number,
): Map<number, Pick<CallOrPut, 'impliedVolatility' | 'roughVolatility'>> {
  const callAt = new Map(calls.filter(bothQuoted).map((c) => [c.strike, c]))
  const putAt = new Map(puts.filter(bothQuoted).map((p) => [p.strike, p]))
  const discount = Math.exp(-rate * years)
  const result = new Map<number, { impliedVolatility: number; roughVolatility: boolean }>()
  let least = Infinity
  let pair: { call: Quote; put: Quote } | undefined
  for (const [strike, call] of callAt) {
    const put = putAt.get(strike)
    if (!put) continue
    const doubt = Math.abs(middle(call) - middle(put)) + (call.ask - call.bid + put.ask - put.bid) / 2
    if (doubt < least) {
      least = doubt
      pair = { call, put }
    }
  }
  if (!pair) return result
  const { call, put } = pair
  const forwardAt = (callPrice: number, putPrice: number) => call.strike + (callPrice - putPrice) / discount
  const forward = forwardAt(middle(call), middle(put))
  const highest = forwardAt(call.ask, put.bid)
  const lowest = forwardAt(call.bid, put.ask)
  for (const [side, quotes] of [['call', callAt], ['put', putAt]] as const) {
    for (const [strike, quote] of quotes) {
      if (side === 'call' ? strike < forward : strike >= forward) continue
      const volatility = impliedVolatility(middle(quote), forward * discount, strike, years, rate, side)
      if (volatility === null) continue
      // The pair's own contract cannot be at its bid here and at its ask in the forward.
      const dearestAt = strike === call.strike ? forwardAt(call.bid, put.bid) : side === 'call' ? highest : lowest
      const atLower = blackScholesPrice(dearestAt * discount, strike, years, rate, volatility * (1 - ROUGH_BELOW), side)
      result.set(strike, { impliedVolatility: volatility, roughVolatility: atLower > quote.bid })
    }
  }
  return result
}

/** How late Yahoo's option quotes are, as the answer of /api/options says too. */
const QUOTE_DELAY_MS = 15 * 60_000

/**
 * The time of the quotes of a chain, which carry none themselves: 15 minutes ago while options trade,
 * else the last close. Counted from our clock instead, the time left shrank while the quotes stood still:
 * on the holiday of 2027-01-01 every volatility for Monday was 12% too high, and on a Monday before the
 * open it would be twice as high (Q-305). A trade in the chain that is newer shows that the quotes are.
 */
function timeOfQuotes(contracts: CallOrPut[], now: number): number {
  const trades = contracts.map((c) => c.lastTradeDate?.getTime() ?? 0).filter((t) => t <= now)
  return Math.max(lastSessionMoment(new Date(now - QUOTE_DELAY_MS)).getTime(), ...trades)
}

/**
 * Yahoo leaves the volume of a contract standing until it trades again, for weeks. Measured on 27 chains
 * on 2027-01-01: 1,202 of 3,037 contracts had not traded in the last session, and the put/call ratio of
 * HYG was 1.14 instead of 0.13 (Q-305).
 */
function inSession(contract: CallOrPut, session: number): CallOrPut {
  if (contract.lastTradeDate === null) return { ...contract, volume: undefined, idle: true }
  return nyDateYmd(contract.lastTradeDate) >= session ? contract : { ...contract, volume: 0, idle: true }
}

const quoteOf = (c: CallOrPut): Quote => ({ strike: c.strike, bid: c.bid ?? 0, ask: c.ask ?? 0 })

function normaliseContract(raw: Record<string, unknown>): CallOrPut {
  const lastTrade = toDate(raw.lastTradeDate)
  return {
    contractSymbol: String(raw.contractSymbol ?? ''),
    strike: Number(raw.strike ?? 0),
    currency: raw.currency != null ? String(raw.currency) : undefined,
    lastPrice: Number(raw.lastPrice ?? 0),
    change: finiteNumber(raw.change),
    percentChange: finiteNumber(raw.percentChange) ?? undefined,
    volume: raw.volume != null ? Number(raw.volume) : undefined,
    openInterest: raw.openInterest != null ? Number(raw.openInterest) : undefined,
    bid: raw.bid != null ? Number(raw.bid) : undefined,
    ask: raw.ask != null ? Number(raw.ask) : undefined,
    contractSize: String(raw.contractSize ?? 'REGULAR'),
    expiration: sessionEndInstant(toDate(raw.expiration)),
    lastTradeDate: Number.isNaN(lastTrade.getTime()) ? null : lastTrade,
    idle: false,
    impliedVolatility: null, // set for the whole expiry at once
    roughVolatility: false,
    inTheMoney: Boolean(raw.inTheMoney),
  }
}

const yearsTo = (expiry: Date, from: number) => Math.max(0, (expiry.getTime() - from) / (365 * DAY_MS))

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
 *   Without the yield `q`, BS-1973 prices puts too low and calls too high
 *   for any dividend-paying underlying.
 *
 * Why not the forward that the volatility rests on (Q-290): it belongs to the time of the quotes, the
 * share price is up to 15 minutes newer, and the Greeks are for the price shown. Measured on the 87
 * expiries named at volatilityByStrike, for deltas between 0.1 and 0.9: with that forward the delta
 * differs by 0.01 or less in the middle from one day on, and for nine in ten by at most 0.022; on the
 * expiry day by 0.03 in the middle and 0.10 at most. One fund differs by up to 0.2 at 78 days and 0.25 at
 * 386, SPYI, mostly because Yahoo's yield for it is far too low (see dividendYieldOf).
 */
function enrichContract(
  contract: CallOrPut,
  spot: number,
  asOf: number,
  type: 'call' | 'put',
  q: number,
): EnrichedContract {
  const T = yearsTo(contract.expiration, asOf)
  const sigma = contract.impliedVolatility

  // Q-052-NEW: tenor-matched risk-free rate. T is in years; convert to days
  // for the seriesId lookup (DGS3MO / DGS1 / DGS2 / DGS10). When the FRED
  // cache is cold, this returns the static OPTIONS_RFR_ANNUAL / BACKTEST_
  // RFR_ANNUAL fallback so behaviour matches pre-Q-052 in tests / CI.
  const daysToExpiry = T * 365
  const RISK_FREE_RATE = getRiskFreeRateSync(daysToExpiry)

  // After its close a contract is worth its intrinsic value, whatever its volatility was:
  // greeks() gives a delta of 0 or ±1 there and zero for the rest (Hull 2017, p. 373).
  if (!(spot > 0 && contract.strike > 0 && (T === 0 || (T > 0 && sigma !== null)))) {
    return { ...contract, delta: null, gamma: null, theta: null, vega: null, rho: null }
  }
  const g: Greeks = greeks(spot, contract.strike, T, RISK_FREE_RATE, sigma ?? 0, type, q)

  return { ...contract, ...g }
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
 */
export async function fetchOptionsChain(
  symbol: string,
  date?: Date,
): Promise<EnrichedChain & {
  /** The one its Greeks were computed with, as a fraction. */
  dividendYield: number
  /** The moment from which the time left is counted, in ms: see timeOfQuotes. */
  asOf: number
}> {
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
  const quote = [raw, first].map((answer) => answer.quote as Record<string, unknown> | undefined)
    .find((q) => Number(q?.regularMarketPrice) > 0)
  const spot = Number(quote?.regularMarketPrice ?? 0)
  const q = dividendYieldOf(quote)

  const contracts = [block.calls, block.puts].map((side) => (side ?? []).map(normaliseContract))
  const close = sessionEndInstant(toDate(block.expirationDate))
  const now = Date.now()
  // An expiry that is over has no time left, whatever the time of its quotes.
  const asOf = close.getTime() <= now ? now : timeOfQuotes(contracts.flat(), now)
  const session = lastSessionDateYmd(new Date(asOf))
  const [calls, puts] = contracts.map((side) => side.map((c) => inSession(c, session)))
  const years = yearsTo(close, asOf)
  const volatility = volatilityByStrike(calls.map(quoteOf), puts.map(quoteOf), years, getRiskFreeRateSync(years * 365))
  const shared = (c: CallOrPut): CallOrPut => ({ ...c, ...volatility.get(c.strike) })

  return {
    ticker: String(raw.underlyingSymbol ?? symbol),
    underlyingPrice: spot,
    dividendYield: q,
    asOf,
    expirationDates,
    currentExpiry: block.expirationDate != null ? toDate(block.expirationDate) : date ?? null,
    calls: calls.map((c) => enrichContract(shared(c), spot, asOf, 'call', q)),
    puts: puts.map((p) => enrichContract(shared(p), spot, asOf, 'put', q)),
  }
}
