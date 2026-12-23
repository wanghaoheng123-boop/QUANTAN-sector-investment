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
}

/** Yahoo stores bars as 32-bit floats and `meta` prices as 64-bit: a low of 490.1 arrives as 490.1000061. */
const FLOAT32_TOLERANCE = 1e-6

const isNumber = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x)

/** The bar with this close, or null when any of its prices is missing or the close is not above 0. */
function withClose(row: YahooChartRow, close: unknown, time: string): DailyCandle | null {
  const { open, high, low, volume } = row
  return isNumber(open) && isNumber(high) && isNumber(low) && isNumber(close) && close > 0
    ? { time, open, high, low, close, volume: volume ?? 0 }
    : null
}

/** These trade through the night: a trade's day need not be its session's, and no price is the close. */
const ROUND_THE_CLOCK: ReadonlySet<unknown> = new Set(['FUTURE', 'CURRENCY'])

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
 * or null when it names none. The candles are behind when it is later than the last of them.
 */
export function dailyCandles(
  rows: ReadonlyArray<YahooChartRow>,
  meta: ChartMeta | undefined,
): { candles: DailyCandle[]; lastTradeDay: string | null } {
  const dayOf = dayNamer(meta)
  // Without a date a row has no place on the chart.
  const days = rows.filter((r) => Number.isFinite(new Date(r.date).getTime())).map((row) => ({ row, day: dayOf(row.date) }))
  const candles = sortChartCandles(days.flatMap(({ row, day }) => withClose(row, row.close, day) ?? []))
  if (ROUND_THE_CLOCK.has(meta?.instrumentType)) return { candles, lastTradeDay: candles.at(-1)?.time ?? null }

  const tradedAt = parseQuoteTime(meta?.regularMarketTime)
  const lastTradeDay = tradedAt && dayOf(tradedAt)
  const unfinished = !candles.some((c) => c.time === lastTradeDay) && days.find(({ day }) => day === lastTradeDay)
  const bar = unfinished && withClose(unfinished.row, meta?.regularMarketPrice, unfinished.day)
  // Outside the bar's own range it is not this session's close.
  const isItsClose = bar && bar.close >= bar.low * (1 - FLOAT32_TOLERANCE) && bar.close <= bar.high * (1 + FLOAT32_TOLERANCE)
  return { candles: isItsClose ? sortChartCandles([...candles, bar]) : candles, lastTradeDay }
}
