/**
 * Yahoo's chart rows as one candle per exchange day, week or month.
 *
 * Measured on 49 live symbols, 2026-12-23: after most US and European closes the
 * newest row has its open, high, low and volume but no close, for hours, while the
 * same answer's `meta` already carries the session's last price. Dropping that row
 * left the chart a day behind the page header.
 */
import { isMarketOpen } from '@/lib/api/marketHours'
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

export interface ChartMeta {
  currency?: string | null
  exchangeTimezoneName?: unknown
  /** Seconds from UTC, now. */
  gmtoffset?: number
  instrumentType?: unknown
  regularMarketPrice?: unknown
  regularMarketTime?: unknown
  currentTradingPeriod?: { regular?: { start?: unknown; end?: unknown } }
  tradingPeriods?: unknown[] | DayParts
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
 * keeps the UTC day, because at its exchange two of Yahoo's bars share one date. Where the
 * time zone is missing or unknown here, its distance from UTC names the day (an hour off in
 * the other half of the year, which moves no session to another day), and without that UTC.
 */
function dayNamer(meta: ChartMeta | undefined): (date: YahooChartRow['date']) => string {
  const zone = meta?.exchangeTimezoneName
  const local = meta?.instrumentType !== 'FUTURE'
  if (local && typeof zone === 'string' && zone !== '') {
    try {
      const format = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' })
      return (date) => format.format(new Date(date))
    } catch {
      // A name this runtime does not know.
    }
  }
  const offset = local ? meta?.gmtoffset ?? 0 : 0
  return (date) => new Date(new Date(date).getTime() + offset * 1000).toISOString().slice(0, 10)
}

/** The payouts per share by ex-dividend day, named like the days of `dailyCandles`. */
export function payoutsByDay(dividends: ReadonlyArray<{ date: Date; amount: number }>, meta: ChartMeta | undefined): Map<string, number> {
  const dayOf = dayNamer(meta)
  const paid = new Map<string, number>()
  for (const { date, amount } of dividends) paid.set(dayOf(date), (paid.get(dayOf(date)) ?? 0) + amount)
  return paid
}

export type PaidInAYear = { ofPrice: number; days: number; from: string; to: string }

/**
 * The payouts of the year up to the newest ex-dividend day, as a share of the newest close, if that day is less than 390
 * days before it. A day after that close is not counted, because the price still holds the payout. These days drift, so
 * the last 365 days often hold one too many or too few. This does better, and is not exact either: two payouts of the
 * same kind less than 355 days apart both count. So whoever shows the sum also names `from` and `to`.
 */
export function paidInAYear(paid: ReadonlyMap<string, number>, last: { time: string; close: number }): PaidInAYear | null {
  const ago = (day: string) => (Date.parse(last.time) - Date.parse(day)) / 86_400_000
  const days = [...paid.keys()].filter((day) => ago(day) >= 0 && ago(day) < 390).sort()
  const to = days.at(-1)
  if (to === undefined) return null
  const year = days.filter((day) => ago(day) < ago(to) + 355)
  return { ofPrice: year.reduce((sum, day) => sum + (paid.get(day) ?? 0), 0) / last.close, days: year.length, from: year[0], to }
}

/** Without a date a row has no place on the chart. */
const withDays = (rows: ReadonlyArray<YahooChartRow>, dayOf: (date: YahooChartRow['date']) => string) =>
  rows.filter((r) => Number.isFinite(new Date(r.date).getTime())).map((row) => ({ row, day: dayOf(row.date) }))

/** The first day of the week (Monday) or month a day belongs to. */
const PERIOD_START = {
  '1wk': (day: string) => new Date(Date.parse(day) - ((new Date(day).getUTCDay() + 6) % 7) * 86_400_000).toISOString().slice(0, 10),
  '1mo': (day: string) => `${day.slice(0, 8)}01`,
}

/** A trade on Sunday evening opens Monday's session; Yahoo's own rows of a future file it there too. */
const mondayForSunday = (day: string) =>
  new Date(day).getUTCDay() === 0 ? new Date(Date.parse(day) + 86_400_000).toISOString().slice(0, 10) : day

/**
 * The row of the newest day. Its open, high and low can be wrong: zero, or a range without
 * its own close (seen on 8 symbols on 2026-12-24). Then only its close counts, and its
 * volume, which was the quote's own on the rows checked.
 */
function newestBar(row: YahooChartRow, time: string): DailyCandle | null {
  const { open, high, low, close } = row
  if (!isNumber(close) || close <= 0) return null
  const sound = isNumber(open) && isNumber(high) && isNumber(low) && open > 0 && low > 0 && close >= low && close <= high
  return withClose(sound ? row : { ...row, open: close, high: close, low: close }, close, time)
}

/** A finished row. A zero in it is no price: Yahoo sends one for the open, high and low of money market funds. */
function pricedBar(row: YahooChartRow, time: string): DailyCandle | null {
  const bar = withClose(row, row.close, time)
  if (!bar || bar.close === 0) return null
  const open = bar.open || bar.close
  return { ...bar, open, high: bar.high || Math.max(open, bar.close), low: bar.low || Math.min(open, bar.close) }
}

/**
 * A range holds its own open and close. Yahoo's need not: in thinly traded contracts (coffee, cocoa, cotton,
 * orange juice) the close is outside the day's few trades on 5 to 13% of the days (two years, 2026-12-31).
 */
const inItsRange = (bar: DailyCandle): DailyCandle =>
  ({ ...bar, high: Math.max(bar.open, bar.close, bar.high), low: Math.min(bar.open, bar.close, bar.low) })

/**
 * No fixed wait is right. Measured in the nights of 2026-12-24 and 28: a day was in the row of its week after 10 to
 * 17 hours (five symbols), in that of its month after 12.4 (the S&P 500) or not within 18.8 (14 symbols).
 */
const SETTLED_AFTER_MS = 12 * 60 * 60_000
/** Yahoo's settled volume can be lower than the one it gave after the close: by up to 5% on 2026-12-28. */
const SETTLED_VOLUME = 0.8

export interface PeriodCandle extends DailyCandle {
  /** The one day this bar holds, while Yahoo has no prices for the rest of its week or month. */
  day?: string
}

/**
 * Yahoo's weekly or monthly rows as one candle per period, named by its first day.
 *
 * Measured on 29 symbols, 2026-12-23: the newest day comes as a row of its own, stamped
 * with the last trade, and the row of its week or month stops at the session before. Once
 * Yahoo has settled that day it is in both rows, and its volume must not be added again. Then
 * both have the same close, and the row holds the day's range and volume. By chance that is so on
 * 0.1 to 0.2% of days (56 symbols, 5 years): then one day's volume is missing until Yahoo settles it.
 * To keep that out of the session, the last trade must also be `SETTLED_AFTER_MS` ago.
 *
 * Limit: after the US open Yahoo can empty the row of the session before for hours (seen on
 * 2026-12-23, not on the 24th), and the running week and month then lack that session too.
 * Do not ask for it on its own: with a `period2` before today Yahoo sends today's figures
 * under that session's date. The row of a month can lack a finished session longer: on 2026-12-29
 * that of December still ended with the 24th, for 13 of 14 symbols (Q-284).
 */
export function periodCandles(
  rows: ReadonlyArray<YahooChartRow>,
  meta: ChartMeta | undefined,
  interval: keyof typeof PERIOD_START,
  now = Date.now(),
): PeriodCandle[] {
  const lastTrade = parseQuoteTime(meta?.regularMarketTime)
  const canBeSettled = lastTrade !== null && now - Date.parse(lastTrade) >= SETTLED_AFTER_MS
  const periods = new Map<string, PeriodCandle>()
  for (const { row, day: ownDay } of withDays(rows, dayNamer(meta))) {
    const day = ROUND_THE_CLOCK.has(meta?.instrumentType) ? mondayForSunday(ownDay) : ownDay
    const time = PERIOD_START[interval](day)
    // A mutual fund has no row of the newest day: its last row is the period's.
    const isNewestDay = new Date(row.date).toISOString() === lastTrade
    const own = isNewestDay ? newestBar(row, time) : pricedBar(row, time)
    const bar = own && inItsRange(own)
    const sofar = periods.get(time)
    const isIn = bar && sofar && canBeSettled && sofar.close === bar.close && sofar.high >= bar.high && sofar.low <= bar.low && sofar.volume >= bar.volume * SETTLED_VOLUME
    if (bar && sofar) periods.set(time, {
      ...bar,
      open: sofar.open,
      high: Math.max(sofar.high, bar.high),
      low: Math.min(sofar.low, bar.low),
      volume: isIn ? sofar.volume : sofar.volume + bar.volume,
    })
    else if (bar) periods.set(time, isNewestDay ? { ...bar, day } : bar)
  }
  const candles = sortChartCandles([...periods.values()])
  return meta?.instrumentType === 'CURRENCY' && interval === '1mo' ? monthsAtTheirLastPrice(candles, meta.regularMarketPrice, lastTrade && dayNamer(meta)(lastTrade)) : candles
}

/** Two prices further apart are not both right, and mostly the odd one is a wrong price of Yahoo: 43 of 7,429 months, 3 of them real moves. */
const LAST_DAY_MOVE = 0.05

/** Without a row for its month, the newest day stands alone: is it the first one traded? On New Year's Day few pairs are. */
function opensItsMonth({ time, day = time }: PeriodCandle): boolean {
  for (let t = Date.parse(time); t < Date.parse(day); t += 86_400_000) {
    const before = new Date(t)
    if (before.getUTCDay() % 6 !== 0 && !before.toISOString().includes('-01-01T')) return false
  }
  return true
}

/**
 * Yahoo closes the month of a currency, like its day (see `closedByTheNextOpen`), at the price its last day
 * STARTED with; only when the month ends on a weekend is it near the end of Friday. The price it ended with is
 * the open of the next month or, without a trade since, the last price. Judged by the last hourly price of
 * 598 months (26 pairs, 2027-01-01), the median error falls from 17 to 4 basis points.
 *
 * Limit: in August 2008 Yahoo's prices begin on the 8th or the 26th, so that July closes too late.
 */
function monthsAtTheirLastPrice(months: PeriodCandle[], lastPrice: unknown, lastTradeDay: string | null): PeriodCandle[] {
  const monthOf = PERIOD_START['1mo']
  return months.map((month, i) => {
    const following = monthOf(new Date(Date.parse(month.time) + 32 * 86_400_000).toISOString().slice(0, 10))
    const next = months[i + 1]
    const ended = next?.time === following && opensItsMonth(next) ? next.open
      : lastTradeDay && monthOf(lastTradeDay) === month.time && isNumber(lastPrice) ? lastPrice : month.close
    const close = Math.abs(ended / month.close - 1) <= LAST_DAY_MOVE ? ended : month.close
    return { ...month, close, high: Math.max(month.high, close), low: Math.min(month.low, close) }
  })
}

/**
 * Yahoo closes the daily row of a currency at the price its day STARTED with: over 494 days
 * of five pairs 1 to 3 basis points from its first hour and 13 to 27 from its last. The open
 * of the next row is the price the day ended with (1 to 3). Open, high and low are the day's
 * own, and weekly rows are right: 2 to 11 in the median against the last hourly price of 103 weeks.
 *
 * Limit: a Friday gets Monday's open, so the move of the weekend lands in its candle. Its median error is
 * 7 to 11 basis points, on other days 1 to 3; with Yahoo's close it is 18 to 26 (five pairs, 99 Fridays,
 * against the last hourly price of the day, 2026-12-25).
 */
function closedByTheNextOpen(candles: DailyCandle[], lastPrice: unknown, lastTradeDay: string | null): DailyCandle[] {
  return candles.map((bar, i) => {
    const close = candles[i + 1]?.open ?? (bar.time === lastTradeDay && isNumber(lastPrice) ? lastPrice : bar.close)
    return { ...bar, close }
  })
}

/**
 * `lastTradeDay` is the day the newest candle should have: the day of Yahoo's last trade,
 * or null when it names none.
 *
 * `missingDay` is a day since the candle before the newest that Yahoo has no prices for, or
 * null. After the US open Yahoo can empty the row of the day before for US and Canadian symbols:
 * on 2026-12-23 from the open until after 22:00 UTC, on the 24th not at all. A request that ends
 * before today returns TODAY's open, high, low and volume in it, so the day cannot be had that way.
 * Yahoo also sends empty rows for days without a session, so only a day on which New York had one is
 * named, or any day of a cryptocurrency. Futures and currencies have holidays of their own: none.
 */
export function dailyCandles(
  rows: ReadonlyArray<YahooChartRow>,
  meta: ChartMeta | undefined,
): { candles: DailyCandle[]; lastTradeDay: string | null; missingDay: string | null } {
  const dayOf = dayNamer(meta)
  const days = withDays(rows, dayOf)
  const hadSession = (day: string) => meta?.instrumentType === 'CRYPTOCURRENCY' || isMarketOpen(new Date(`${day}T16:00Z`))
  const answer = (shown: DailyCandle[], lastTradeDay: string | null) => {
    const before = shown.at(-2)?.time ?? ''
    const missing = [...days.map(({ day }) => day), lastTradeDay ?? '']
      .filter((day) => day > before && day <= (lastTradeDay ?? '') && !shown.some((c) => c.time === day) && hadSession(day))
    return { candles: shown, lastTradeDay, missingDay: missing.sort().at(-1) ?? null }
  }
  const tradedAt = parseQuoteTime(meta?.regularMarketTime)
  let lastTradeDay = tradedAt && dayOf(tradedAt)
  const priced = sortChartCandles(days.flatMap(({ row, day }) => pricedBar(row, day) ?? []))
  const ended = meta?.instrumentType === 'CURRENCY' ? closedByTheNextOpen(priced, meta.regularMarketPrice, lastTradeDay) : priced
  const candles = ended.map(inItsRange)
  if (ROUND_THE_CLOCK.has(meta?.instrumentType)) return { candles, lastTradeDay: candles.at(-1)?.time ?? null, missingDay: null }

  const end = parseQuoteTime(meta?.currentTradingPeriod?.regular?.end)
  if (PRICED_ONCE.has(meta?.instrumentType) && tradedAt && end && lastTradeDay === dayOf(end) && Date.parse(tradedAt) < Date.parse(end)) {
    // Yahoo stamps the price of the evening before again in the morning.
    lastTradeDay = days.filter(({ day }) => day < dayOf(end)).at(-1)?.day ?? lastTradeDay
  }
  const unfinished = !candles.some((c) => c.time === lastTradeDay) && days.find(({ day }) => day === lastTradeDay)
  const bar = unfinished && withClose(unfinished.row, meta?.regularMarketPrice, unfinished.day)
  // Outside the bar's own range it is not this session's close.
  const isItsClose = bar && bar.close >= bar.low * (1 - FLOAT32_TOLERANCE) && bar.close <= bar.high * (1 + FLOAT32_TOLERANCE)
  return answer(isItsClose ? sortChartCandles([...candles, inItsRange(bar)]) : candles, lastTradeDay)
}

/**
 * The months of a future or a coin from its daily rows. Yahoo sends no monthly row for a month that begins on a
 * Sunday (47 of 317 for gold); where it does, its close is the same as here (14 futures, 2027-01-01). Its
 * month of a coin lacks the last day on the first days of the next month (BTC-USD and ETH-USD, 2027-01-01).
 *
 * A month holds its own open and close, but not each day's: a close outside the range of its day can be
 * a wrong price, such as one of the yen in December 2001 that is a tenth of the real one.
 */
export function monthsOfDays(rows: ReadonlyArray<YahooChartRow>, meta: ChartMeta | undefined): PeriodCandle[] {
  const lastTrade = parseQuoteTime(meta?.regularMarketTime)
  const months = new Map<string, PeriodCandle>()
  for (const { row, day: ownDay } of withDays(rows, dayNamer(meta))) {
    const day = meta?.instrumentType === 'FUTURE' ? mondayForSunday(ownDay) : ownDay
    const time = PERIOD_START['1mo'](day)
    const isNewestDay = new Date(row.date).toISOString() === lastTrade
    const bar = isNewestDay ? newestBar(row, time) : pricedBar(row, time)
    if (!bar) continue
    const sofar = months.get(time)
    months.set(time, sofar
      ? { ...bar, open: sofar.open, high: Math.max(sofar.high, bar.high), low: Math.min(sofar.low, bar.low), volume: sofar.volume + bar.volume }
      : { ...bar, day })
  }
  return sortChartCandles([...months.values()].map(({ day, ...bar }, i) =>
    ({ ...bar, ...(i === months.size - 1 && day ? { day } : {}), high: Math.max(bar.open, bar.close, bar.high), low: Math.min(bar.open, bar.close, bar.low) })))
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
 * Japan the same-day beta has the wrong sign. Currencies are out too: their day ends at
 * midnight in London.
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

const BAR_SECONDS: Readonly<Record<string, number>> = { '1m': 60, '5m': 300, '15m': 900, '1h': 3600 }
type Periods = Array<Array<{ start: Date; end: Date }>>
type DayParts = { pre?: Periods; regular?: Periods; post?: Periods }

/**
 * Yahoo can end a series with the last trade: a row without volume, at one price, stamped inside
 * the bar that runs. It becomes the close of that bar (Q-258).
 *
 * A bar looks the same in the moment it opens. Where Yahoo names the parts of the day (most US
 * shares), each part begins its own bars, so an hour can hold two: bar and trade must be of one
 * part. Elsewhere `periods` is a plain list of regular hours. There a bar can begin inside another
 * too, at 13:00 in New York on a US half-day for futures and the dollar index; it is taken for a
 * trade until it has volume or a second price.
 */
export function foldLastTrade<T extends { time: number | string; high: number; low: number; close: number; volume: number }>(
  bars: T[], interval: string, periods: ChartMeta['tradingPeriods'],
): T[] {
  const [bar, trade] = bars.slice(-2)
  if (!periods || !trade || trade.volume > 0 || trade.high !== trade.low) return bars
  const from = Number(bar.time)
  const to = Number(trade.time)
  if (!(to - from < BAR_SECONDS[interval])) return bars
  const together = Array.isArray(periods)
    ? periods.length > 0
    : [periods.pre, periods.regular, periods.post].flatMap((days) => days?.flat() ?? [])
      .some(({ start, end }) => +start / 1000 <= from && to < +end / 1000)
  if (!together) return bars
  return [...bars.slice(0, -2), { ...bar, high: Math.max(bar.high, trade.high), low: Math.min(bar.low, trade.low), close: trade.close }]
}

type TradedBar = { time: number; open: number; high: number; low: number; close: number; volume: number | null }

/** Bars that begin at the same time become one. Its volume is unknown only if that of each part is. */
export function joinBars(bars: ReadonlyArray<TradedBar>): TradedBar[] {
  const joined: TradedBar[] = []
  for (const bar of bars) {
    const sofar = joined.at(-1)
    if (sofar?.time !== bar.time) joined.push({ ...bar })
    else Object.assign(sofar, {
      high: Math.max(sofar.high, bar.high), low: Math.min(sofar.low, bar.low), close: bar.close,
      volume: sofar.volume === null && bar.volume === null ? null : (sofar.volume ?? 0) + (bar.volume ?? 0),
    })
  }
  return joined
}

/**
 * Names the session of a bar. No US future, except those on coins, trades from 17:00 to 18:00 in New York: what comes
 * after belongs to the next day.
 */
function sessionNamer(meta: ChartMeta | undefined): (time: number) => string {
  const future = meta?.instrumentType === 'FUTURE'
  const dayOf = dayNamer(future ? { exchangeTimezoneName: 'America/New_York' } : meta)
  return (time) => dayOf(time * 1000 + (future ? 6 * 3_600_000 : 0))
}

/**
 * Q-312 — Yahoo can put the volume of the whole session into the newest minute of a future that has a volume. On
 * Saturday 2027-01-02 our server got that for 25 of 51 futures, 1.0005 to 1.11 times the sum of the session's other
 * minutes, and another computer the true volumes. Above 0.9 times that sum a volume is taken for unknown. That hides 17
 * of 183,658 true minutes of these futures and 23 of 67,871 true bars of 3 minutes, each only while it is the newest.
 * Not for shares, whose closing auction can be that large, nor for longer bars, which had true volumes.
 *
 * Limits: the first ten bars of a session are not judged. While the market is open it has not been seen whether Yahoo
 * does the same.
 */
export function withoutDayVolume(bars: TradedBar[], meta: ChartMeta | undefined): TradedBar[] {
  const newest = bars.findLast((bar) => bar.volume)
  if (!newest?.volume || meta?.instrumentType !== 'FUTURE') return bars
  const { time, volume } = newest
  const sessionOf = sessionNamer(meta)
  const session = sessionOf(time)
  const others = bars.filter((bar) => bar.volume && bar.time < time && sessionOf(bar.time) === session)
  const sum = others.reduce((total, bar) => total + (bar.volume ?? 0), 0)
  return others.length >= 10 && volume > 0.9 * sum ? bars.map((bar) => (bar === newest ? { ...bar, volume: null } : bar)) : bars
}

/**
 * Bars of four hours from those of one hour. They are counted from the first bar that each part of the day has,
 * so an hour without trades at its start moves them. A part begins where a bar does not follow in whole hours: in
 * New York at 9:30 and at 16:00. So on a day that ends early the closing print, a row of its own at Yahoo, is a
 * bar of its own here too.
 */
export function fourHourBars(bars: ReadonlyArray<TradedBar>, meta: ChartMeta | undefined): TradedBar[] {
  const sessionOf = sessionNamer(meta)
  let day = ''
  let part = 0
  return joinBars(bars.map((bar) => {
    const ownDay = sessionOf(bar.time)
    if (ownDay !== day || (bar.time - part) % 3600 !== 0) [day, part] = [ownDay, bar.time]
    return { ...bar, time: part + Math.floor((bar.time - part) / 14_400) * 14_400 }
  }))
}
