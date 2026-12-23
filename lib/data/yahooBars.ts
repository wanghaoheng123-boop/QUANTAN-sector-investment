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
  /** YYYY-MM-DD at the exchange. */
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

/** The bar with this close, or null when any of its other prices is missing. */
function withClose(row: YahooChartRow, close: unknown, time: string): DailyCandle | null {
  const { open, high, low, volume } = row
  return isNumber(open) && isNumber(high) && isNumber(low) && isNumber(close)
    ? { time, open, high, low, close, volume: volume ?? 0 }
    : null
}

/**
 * Names the day at the exchange: Sydney opens on the UTC day before. A future keeps
 * the UTC day, because at its exchange two of Yahoo's bars share one date.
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
 * `lastTradeDay` is the exchange day of Yahoo's last trade, null when it names none.
 * The candles are behind when it is later than the last of them.
 */
export function dailyCandles(
  rows: ReadonlyArray<YahooChartRow>,
  meta: ChartMeta | undefined,
): { candles: DailyCandle[]; lastTradeDay: string | null } {
  const dayOf = dayNamer(meta)
  const tradedAt = parseQuoteTime(meta?.regularMarketTime)
  const lastTradeDay = tradedAt && dayOf(tradedAt)

  const candles = rows.flatMap((r) => withClose(r, r.close, dayOf(r.date)) ?? [])
  if (lastTradeDay && !candles.some((c) => c.time === lastTradeDay)) {
    const unfinished = rows.find((r) => dayOf(r.date) === lastTradeDay)
    const bar = unfinished && withClose(unfinished, meta?.regularMarketPrice, lastTradeDay)
    // Outside the bar's own range it is not this session's close.
    if (bar && bar.close >= bar.low * (1 - FLOAT32_TOLERANCE) && bar.close <= bar.high * (1 + FLOAT32_TOLERANCE)) {
      candles.push(bar)
    }
  }
  return { candles: sortChartCandles(candles), lastTradeDay }
}
