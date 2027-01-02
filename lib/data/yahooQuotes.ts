/**
 * Q-185 — the one place a Yahoo quote row or chart is read.
 *
 * Library validation is off on purpose. Left on, one unexpected value in one row
 * rejects the WHOLE batch: on 2026-12-22 production answered 500 for
 * `?tickers=AAPL,BRK.B`, losing AAPL. With it off a row arrives either converted
 * (numbers, a Date) or exactly as Yahoo sent it, so each row is parsed here.
 *
 * Cannot catch: yahoo-finance2 runs parseFloat on text before returning it, so a
 * price of "1,234.56" would already be 1.
 */
import YahooFinance from 'yahoo-finance2'
import { yahooOptions } from '@/lib/data/yahooOptions'
import { z } from 'zod'
import { isMarketOpen } from '@/lib/api/marketHours'
import type { QuoteMarket } from '@/lib/data/freshness'
import type { ChartMeta, YahooChartRow } from '@/lib/data/yahooBars'
import { futuresRoot } from '@/lib/data/securityId'
import { parseQuoteTime, quotedInPoints } from '@/lib/format'
import { normalizedChangePercent } from '@/lib/yahooQuoteFields'

const yahoo = new YahooFinance(yahooOptions)

/** null is "Yahoo did not supply it", never 0. */
export interface YahooQuote extends QuoteMarket {
  ticker: string
  /** Finite and above 0. A row without one is not a quote. */
  price: number
  /** The unit the price is in. null: an index (points, not money), or Yahoo named none. */
  currency: string | null
  change: number | null
  /** Percent form: 1.6 means 1.6%. */
  changePct: number | null
  volume: number | null
  high52w: number | null
  low52w: number | null
  pe: number | null
  marketCap: number | null
  /** Yahoo's last trade (ISO), never our clock. */
  quoteTime: string | null
}

const optional = z.number().finite().nullable().catch(null)
const optionalSize = z.number().finite().nonnegative().nullable().catch(null)

/**
 * The unit of a Yahoo price, from the currency and instrument type of the same
 * answer (a quote row, or a chart's `meta`). Measured on 49 live symbols,
 * 2026-12-23: GBp, ZAc and ILA are hundredths, KWF thousandths and USX US cents,
 * while marketCap on GBp, ZAc, ILA and KWF rows was in the full unit. An INDEX
 * (^VIX, ^TNX, ^GSPC) says USD but is points or a percent, so it has no unit here;
 * nor has an index or bond future (ES=F, ZN=F).
 */
export function priceUnit(symbol: string, currency: unknown, instrumentType: unknown): string | null {
  return instrumentType !== 'INDEX' && !quotedInPoints(symbol) && typeof currency === 'string' && currency !== '' ? currency : null
}

/** Every state yahoo-finance2 documents. Another value is not known to be either. */
const OPEN_BY_STATE = new Map<unknown, boolean>([
  ['REGULAR', true], ['PRE', false], ['PREPRE', false], ['POST', false], ['POSTPOST', false], ['CLOSED', false],
])

/**
 * Yahoo's `market` of US stocks, funds and stock indices (except ^W5000, which it
 * files under London), of ^VIX and of ^TNX.
 * Futures are us24_market. The time zone cannot tell them apart: ^VIX is in
 * Chicago and gold futures in New York (37 live symbols, 2026-12-23).
 */
const US_SESSION_MARKETS = new Set<unknown>(['us_market', 'cboe_market', 'usir_market'])

/**
 * CME trades these around the clock, by its own notices: since 2026-05-29 its crypto futures, the
 * 1-ounce gold (1OZ) since 2026-07-24 and the 100-ounce silver (SIC) since 2026-09-11. Not here:
 * the spot-quoted ones (QBTC, QETH, QSOL, QXRP) and the euro ones (EBM, EEM), which never traded
 * on a weekend since then. The breaks are 2 minutes on weekdays and 2 hours on
 * Saturday. Yahoo gives them the state of the other
 * CME futures (CLOSED while they traded, 2026-12-25), so only a recent trade says that one is open.
 */
const TRADES_AROUND_THE_CLOCK = new Set<string | null>([
  'BTC', 'ETH', 'SOL', 'XRP', 'ADA', 'LNK', 'XLM', 'AVA', 'SUI',
  'MBT', 'MET', 'MSL', 'MXP', 'MCA', 'MLN', 'MXL', 'MAV', 'MSU',
  '1OZ', 'SIC',
])

/**
 * REGULAR alone does not show that a market is open. Yahoo says it for cattle and coffee
 * ten hours after their last trade, and on the half days of Paris, Sydney and Toronto until
 * the usual close (2026-12-24). A recent trade shows it. Of 34 foreign shares over five
 * sessions, with Yahoo's delay of 15 minutes counted in, 32 reach this age only in a lunch
 * break or for up to 1% of the time; two that hardly trade, for more than half of it.
 */
const OPEN_PROOF_MS = 45 * 60_000

/**
 * The last weekday before Christmas or New Year. Outside the US many exchanges close early
 * then, and some still publish their index until the usual close: on 2026-12-24 at least 8
 * of 27 did (Paris, Amsterdam, Brussels, Lisbon, Dublin, Sydney twice, Mexico). A UTC date
 * is enough.
 */
function isHolidayEve(now: number): boolean {
  const date = new Date(now)
  const toHoliday = date.getUTCMonth() === 11 ? [24, 31].map((eve) => eve - date.getUTCDate()) : []
  return toHoliday.includes(0) || (date.getUTCDay() === 5 && (toHoliday.includes(1) || toHoliday.includes(2)))
}

/**
 * The market a Yahoo quote row trades on. REGULAR without a recent trade: a US market
 * follows our clock, which knows its half days; of any other the state is not known.
 */
export function quoteMarket(
  row: { symbol?: unknown; marketState?: unknown; market?: unknown; quoteType?: unknown; exchangeTimezoneName?: unknown; regularMarketTime?: unknown },
  now: number = Date.now(),
): QuoteMarket {
  const zone = row.exchangeTimezoneName
  const calendar = US_SESSION_MARKETS.has(row.market) ? 'us-equity' : 'unknown'
  const open = TRADES_AROUND_THE_CLOCK.has(futuresRoot(String(row.symbol))) || (OPEN_BY_STATE.get(row.marketState) ?? null)
  const traded = lastTrade(row.regularMarketTime, now)
  // An index is published, not traded: on a half day its stamp proves nothing.
  const published = row.quoteType === 'INDEX' && isHolidayEve(now)
  const proven = traded !== null && !published && now - Date.parse(traded) < OPEN_PROOF_MS
  const unproven = calendar === 'us-equity' ? isMarketOpen(new Date(now)) : null
  return {
    marketOpen: open && !proven ? unproven : open,
    calendar,
    timeZone: typeof zone === 'string' && zone !== '' ? zone : null,
  }
}

/**
 * Only the symbol and the price can make a row unreadable. An ABSENT price is
 * Yahoo saying it has none; a price that is present but not a number is not.
 */
const VendorRow = z.object({
  symbol: z.string().min(1),
  regularMarketPrice: z.number().finite().optional(),
  currency: z.unknown(),
  quoteType: z.unknown(),
  regularMarketChange: optional,
  regularMarketChangePercent: optional,
  regularMarketVolume: optionalSize,
  fiftyTwoWeekHigh: optional,
  fiftyTwoWeekLow: optional,
  trailingPE: optional,
  marketCap: optionalSize,
  regularMarketTime: z.unknown(),
  marketState: z.unknown(),
  market: z.unknown(),
  exchangeTimezoneName: z.unknown(),
})

/**
 * Allowance for a trade time ahead of our clock. Measured on 63 live quotes
 * (2026-12-22, market open): the closest was 0.7 s behind. A stamp in
 * milliseconds reads as the year 58761, which a freshness badge shows as "live".
 */
const MAX_AHEAD_MS = 5 * 60_000

function lastTrade(stamp: unknown, now: number): string | null {
  const iso = parseQuoteTime(stamp)
  if (iso === null) return null
  const ms = Date.parse(iso)
  return ms > 0 && ms <= now + MAX_AHEAD_MS ? iso : null
}

function nameOf(row: unknown): string {
  const symbol = row !== null && typeof row === 'object' && 'symbol' in row ? row.symbol : undefined
  return typeof symbol === 'string' && symbol ? symbol : 'a row with no symbol'
}

/**
 * Priced quotes by ticker, in the order Yahoo sent them. `unusable` names rows
 * that were unreadable, or for a symbol nobody asked for: those are refused, so
 * one security's price is never shown under another's name.
 *
 * @throws when rows came back and none could be read: a broken feed, not an
 *   empty answer. Rows that simply carry no price do not throw.
 */
export function parseYahooQuotes(raw: unknown, tickers: readonly string[], now: number): {
  quotes: ReadonlyMap<string, YahooQuote>
  unusable: string[]
} {
  if (!Array.isArray(raw)) throw new Error('Yahoo quote answer is not a list')
  const quotes = new Map<string, YahooQuote>()
  const unusable: string[] = []
  let unreadable = 0
  for (const item of raw as unknown[]) {
    const parsed = VendorRow.safeParse(item)
    if (!parsed.success) unreadable++
    if (!parsed.success || !tickers.includes(parsed.data.symbol)) {
      unusable.push(nameOf(item))
      continue
    }
    const row = parsed.data
    const price = row.regularMarketPrice
    if (price === undefined || price <= 0) continue
    quotes.set(row.symbol, {
      ticker: row.symbol,
      price,
      currency: priceUnit(row.symbol, row.currency, row.quoteType),
      change: row.regularMarketChange,
      changePct: normalizedChangePercent(row.regularMarketChangePercent, row.regularMarketChange, price),
      volume: row.regularMarketVolume,
      high52w: row.fiftyTwoWeekHigh,
      low52w: row.fiftyTwoWeekLow,
      pe: row.trailingPE,
      marketCap: row.marketCap,
      quoteTime: lastTrade(row.regularMarketTime, now),
      ...quoteMarket(row, now),
    })
  }
  if (quotes.size === 0 && unreadable > 0) throw new Error(`Yahoo sent no readable quote: ${unusable.join(', ')}`)
  return { quotes, unusable }
}

/** One request for all tickers. A ticker Yahoo did not price is absent. The caller owns retry and timeout. */
export async function fetchYahooQuotes(tickers: readonly string[]): Promise<ReadonlyMap<string, YahooQuote>> {
  const raw: unknown = await yahoo.quote([...tickers], undefined, { validateResult: false })
  const { quotes, unusable } = parseYahooQuotes(raw, tickers, Date.now())
  if (unusable.length > 0) console.warn('[yahoo quotes] unusable rows:', unusable.join(', '))
  return quotes
}

export type YahooInterval = '1m' | '5m' | '15m' | '1h' | '1d' | '1wk' | '1mo'

const ChartRow = z.object({ date: z.date(), open: optional, high: optional, low: optional, close: optional, volume: optional })
const Periods = z.array(z.array(z.object({ start: z.date(), end: z.date() }))).optional()
/** What the bar rules read beside the prices. A field in another shape counts as missing. */
const Meta = z.object({
  currency: z.string().nullish().catch(null),
  exchangeTimezoneName: z.unknown(),
  gmtoffset: z.number().min(-43_200).max(50_400).optional().catch(undefined),
  instrumentType: z.unknown(),
  regularMarketPrice: z.unknown(),
  regularMarketTime: z.unknown(),
  currentTradingPeriod: z.object({ regular: z.object({ start: z.unknown(), end: z.unknown() }).partial().optional() }).optional().catch(undefined),
  tradingPeriods: z.union([z.array(z.unknown()), z.object({ pre: Periods, regular: Periods, post: Periods })]).optional().catch(undefined),
}).partial().optional().catch(undefined)

/** A dividend or fund payout per share, in the unit of the closes, also for pence and cents (38 symbols, 2027-01-01). */
const Payout = z.object({ date: z.date(), amount: z.number().finite().positive() })
const Events = z.object({ dividends: z.array(z.unknown()).catch([]) }).partial().optional().catch(undefined)

const NO_DATA = 'No data found'

/** Yahoo has no bars, or does not know the symbol. Once in a while it says so of a good symbol too. */
export const isNoChartData = (err: unknown): boolean => err instanceof Error && err.message.includes(NO_DATA)

/**
 * The bars of one symbol from a moment on, and what Yahoo says beside them. The caller owns retry and
 * timeout. Without bars and without a last price it throws, so that no caller takes a failed load for an
 * empty chart and stores it.
 *
 * With its check on, the library throws the whole chart away when one of 15 fields beside the prices is
 * missing. On 2027-01-01 the server in Singapore got the Euro Stoxx 50 that way, so its chart failed
 * there, and was answered in full elsewhere (Q-299).
 */
export async function fetchYahooChart(
  symbol: string, from: Date, interval: YahooInterval,
): Promise<{ quotes: YahooChartRow[]; meta: ChartMeta | undefined; dividends: z.infer<typeof Payout>[] }> {
  const answer = z.object({ quotes: z.array(z.unknown()).catch([]), meta: Meta, events: Events })
    .parse(await yahoo.chart(symbol, { period1: from, interval }, { validateResult: false }))
  const quotes = answer.quotes.map((row) => ChartRow.safeParse(row)).flatMap((row) => (row.success ? [row.data] : []))
  if (quotes.length === 0 && typeof answer.meta?.regularMarketPrice !== 'number') throw new Error(`${NO_DATA}: neither bars nor a price`)
  const paid = answer.events?.dividends ?? []
  const dividends = paid.map((row) => Payout.safeParse(row)).flatMap((row) => (row.success ? [row.data] : []))
  if (dividends.length < paid.length) console.warn('[yahoo chart] unreadable payouts of', symbol, paid.length - dividends.length)
  // Yahoo calls cotton "ALTSYMBOL", as the only one of 50 futures (2027-01-02).
  const meta = answer.meta && futuresRoot(symbol) !== null ? { ...answer.meta, instrumentType: 'FUTURE' } : answer.meta
  return { quotes, meta, dividends }
}
