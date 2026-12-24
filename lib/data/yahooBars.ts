/**
 * Yahoo's daily chart rows as one candle per exchange day.
 *
 * Measured on 49 live symbols, 2026-12-23: after most US and European closes the
 * newest row has its open, high, low and volume but no close, for hours, while the
 * same answer's `meta` already carries the session's last price. Dropping that row
 * left the chart a day behind the page header.
 */
import { parseQuoteTime } from '@/lib/format'
import { sortChartCandles } from '@/lib/sortChartCandles'

/** One row of yahoo-finance2's chart() quotes, as we read it (Q-093: was `any`). */
export interface YahooChartRow {
  date: Date | string | number
  open?: number | null
  high?: number | null
  low?: number | null
  close?: number | null
  volume?: number | null
}

export interface DailyCandle {
  /** YYYY-MM-DD, see `dayNamer`. */
  time: string
  open: number
  high: number
  low: number
  close: number
  volume: number
}

interface ChartMeta {
  exchangeTimezoneName?: unknown
  instrumentType?: unknown
  regularMarketPrice?: unknown
  regularMarketTime?: unknown
  currentTradingPeriod?: { regular?: { start?: unknown; end?: unknown } }
}

/** Yahoo stores bars as 32-bit floats and `meta` prices as 64-bit: a low of 490.1 arrives as 490.1000061. */
const FLOAT32_TOLERANCE = 1e-6

const isNumber = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x)

/** The bar with this close, or null when any of its other prices is missing. */
function withClose(row: YahooChartRow, close: unknown, time: string): DailyCandle | null {
  const { open, high, low, volume } = row
  return isNumber(open) && isNumber(high) && isNumber(low) && isNumber(close)
    ? { time, open, high, low, close, volume: volume ?? 0 }
    : null
}

/** These trade through the night: a trade's day need not be its session's, and no price is the close. */
const ROUND_THE_CLOCK: ReadonlySet<unknown> = new Set(['FUTURE', 'CURRENCY'])

/** These have one price a day, set after the close. */
const PRICED_ONCE: ReadonlySet<unknown> = new Set(['MUTUALFUND', 'MONEYMARKET'])

/**
 * Names the day at the exchange: in summer Sydney opens on the UTC day before. A future
 * keeps the UTC day, because at its exchange two of Yahoo's bars share one date. So does
 * an exchange whose time zone is missing or unknown here.
 */
function dayNamer(meta: ChartMeta | undefined): (date: YahooChartRow['date']) => string {
  const zone = meta?.exchangeTimezoneName
  let timeZone = 'UTC'
  if (typeof zone === 'string' && zone !== '' && meta?.instrumentType !== 'FUTURE') {
    try {
      timeZone = new Intl.DateTimeFormat('en-CA', { timeZone: zone }).resolvedOptions().timeZone
    } catch {
      // A name this runtime does not know: keep UTC.
    }
  }
  const format = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' })
  return (date) => format.format(new Date(date))
}

/**
 * `lastTradeDay` is the day the newest candle should have: the day of Yahoo's last trade,
 * or null when it names none.
 *
 * `missingDay` is a day since the candle before the newest that Yahoo has no prices for, or
 * null. After the US open Yahoo can empty the row of the day before for US and Canadian symbols:
 * on 2026-12-23 from the open until after 22:00 UTC, on the 24th not at all. A request that ends
 * before today returns TODAY's open, high, low and volume in it, so the day cannot be had that way.
 * Yahoo also sends an empty row for a day without a session, so a weekend counts only for a symbol
 * that has prices on one. Futures and currencies have holidays of their own: theirs are not named.
 */
export function dailyCandles(
  rows: ReadonlyArray<YahooChartRow>,
  meta: ChartMeta | undefined,
): { candles: DailyCandle[]; lastTradeDay: string | null; missingDay: string | null } {
  const dayOf = dayNamer(meta)
  // Without a date a row has no place on the chart.
  const days = rows.filter((r) => Number.isFinite(new Date(r.date).getTime())).map((row) => ({ row, day: dayOf(row.date) }))
  const candles = sortChartCandles(days.flatMap(({ row, day }) => withClose(row, row.close, day) ?? []))
  const weekday = (day: string) => new Date(day).getUTCDay()
  const hasSessions = (day: string) => weekday(day) % 6 !== 0 || candles.some((c) => weekday(c.time) === weekday(day))
  const answer = (shown: DailyCandle[], lastTradeDay: string | null) => {
    const before = shown.at(-2)?.time ?? ''
    const missing = [...days.map(({ day }) => day), lastTradeDay ?? '']
      .filter((day) => day > before && day <= (lastTradeDay ?? '') && !shown.some((c) => c.time === day) && hasSessions(day))
    return { candles: shown, lastTradeDay, missingDay: missing.sort().at(-1) ?? null }
  }
  if (ROUND_THE_CLOCK.has(meta?.instrumentType)) return { candles, lastTradeDay: candles.at(-1)?.time ?? null, missingDay: null }

  const tradedAt = parseQuoteTime(meta?.regularMarketTime)
  let lastTradeDay = tradedAt && dayOf(tradedAt)
  const end = parseQuoteTime(meta?.currentTradingPeriod?.regular?.end)
  if (PRICED_ONCE.has(meta?.instrumentType) && tradedAt && end && lastTradeDay === dayOf(end) && Date.parse(tradedAt) < Date.parse(end)) {
    // Yahoo stamps the price of the evening before again in the morning.
    lastTradeDay = days.filter(({ day }) => day < dayOf(end)).at(-1)?.day ?? lastTradeDay
  }
  const unfinished = !candles.some((c) => c.time === lastTradeDay) && days.find(({ day }) => day === lastTradeDay)
  const bar = unfinished && withClose(unfinished.row, meta?.regularMarketPrice, unfinished.day)
  // Outside the bar's own range it is not this session's close.
  const isItsClose = bar && bar.close >= bar.low * (1 - FLOAT32_TOLERANCE) && bar.close <= bar.high * (1 + FLOAT32_TOLERANCE)
  return answer(isItsClose ? sortChartCandles([...candles, bar]) : candles, lastTradeDay)
}

export interface DayTiming {
  /** The newest day may still be trading, so its high, low and close can change. */
  running: boolean
  /** The day ends within about an hour of New York's, or holds all of New York's session. */
  endsWithNewYork: boolean
}

/**
 * How long after `regular.end` a session's prices can still change. Measured in the
 * Americas and Asia on 2026-12-23: Sao Paulo, Mexico and Buenos Aires traded for up to
 * 66 minutes after the end Yahoo states, Seoul for 30, and prices reach us up to 20
 * minutes late.
 */
const SETTLE_MS = 2 * 60 * 60_000

/**
 * When the newest candle's day ends. What we cannot tell reads as still running and as
 * not ending with New York.
 *
 * `endsWithNewYork` goes by the exchange's time zone. Measured over two years on 28
 * symbols, 2026-12-23: for exchanges in the Americas and for Bitcoin the SPY return of
 * the day before adds next to nothing to beta (gold, which settles at 13:30 in New York,
 * loses a little). For most European shares it raises beta by half or more, and for
 * Japan the same-day beta has the wrong sign. Currencies are out too: Yahoo's daily
 * close of a currency is its price at the start of that day.
 */
export function dayTiming(newestDay: string | undefined, meta: ChartMeta | undefined, now = Date.now()): DayTiming {
  const dayOf = dayNamer(meta)
  const start = parseQuoteTime(meta?.currentTradingPeriod?.regular?.start)
  const end = parseQuoteTime(meta?.currentTradingPeriod?.regular?.end)
  const current = dayOf(start && end ? start : now)
  const over = start !== null && end !== null && now >= Date.parse(end) + SETTLE_MS
  return {
    running: newestDay !== undefined && (newestDay > current || (newestDay === current && !over)),
    endsWithNewYork: meta?.instrumentType === 'CRYPTOCURRENCY' || String(meta?.exchangeTimezoneName).startsWith('America/'),
  }
}
