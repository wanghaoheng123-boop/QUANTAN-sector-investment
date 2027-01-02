import { NextRequest, NextResponse } from 'next/server'
import { dailyCandles, foldLastTrade, fourHourBars, joinBars, monthsOfDays, payoutsByDay, periodCandles, type YahooChartRow, withoutDayVolume } from '@/lib/data/yahooBars'
import { fetchYahooChart, isNoChartData, priceUnit, type YahooInterval } from '@/lib/data/yahooQuotes'
import { futuresRoot, isCoinPair } from '@/lib/data/securityId'
import { sortChartCandles } from '@/lib/sortChartCandles'
import { applyRateLimit } from '@/lib/api/rateLimit'
import { volumeUnit } from '@/lib/format'
import { normalizeTicker, sanitizeError } from '@/lib/api/sanitize'
import { withRetry } from '@/lib/api/reliability'

/** A candle as this route serves it. */
interface ServedCandle {
  time: number | string
  open: number
  high: number
  low: number
  close: number
  /** Null where Yahoo gives none: for a currency pair, or for the hours of a US share before and after the session. */
  volume: number | null
  /** Set on a weekly or monthly bar that holds one day so far, see `PeriodCandle`. */
  day?: string
}

/** What this route answers, beside the symbol. */
interface ChartAnswer {
  candles: ServedCandle[]
  /** Older bars, see `BEFORE`. */
  before: ServedCandle[]
  currency: string | null
  volumeUnit: string | null
  /** Dividends per share since the beginning of the newest bar. Null without one, and for minutes and hours. */
  paidOut: number | null
  missingDay: string | null
  range: string
  interval: string
}

const _chartCache = new Map<string, { answer: ChartAnswer; expiresAt: number }>()
const CHART_CACHE_TTL_MS = 30_000
const CHART_CACHE_MAX_SIZE = 100

/** Without the expired answers, and the oldest ones where there are too many. An answer holds 100 to 500 KB. */
function evictAnswers(now: number) {
  for (const [key, { expiresAt }] of _chartCache) {
    if (expiresAt <= now || _chartCache.size >= CHART_CACHE_MAX_SIZE) _chartCache.delete(key)
  }
}

/** The CDN and the browser may keep an answer, whether it is fresh or a stored copy. */
const ANSWER_HEADERS = {
  'Cache-Control': 'public, max-age=30, stale-while-revalidate=60',
  'CDN-Cache-Control': 'public, max-age=30, stale-while-revalidate=60',
}

const DAY_S = 86_400

/** The start of the week in UTC. */
const mondayOf = (date: Date): Date =>
  new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() - ((date.getUTCDay() + 6) % 7)))

/**
 * Older bars that go along with those of the range, for the lines of the chart alone. Without them RSI, ATR
 * and the averages of one and the same day changed with the range button (Q-308). The long averages need most:
 * that of 250 bars starts from the mean of its first 250, which fades slowly. Against 20 years of days and 50 of
 * weeks (16 instruments, 2027-01-02) it was off by up to 7% and 23% with 250 older bars, and by 0.02% with 1000.
 */
const BEFORE = 1000

/**
 * All bars of a chart of days or of weeks, whatever its range: `BEFORE` and a year of a coin, the most that one
 * draws. An average depends on the bar that it begins with, for a security that fell to a small part of its price
 * even after 1000 bars (UVIX: 18%). Counted from the newest bar, each range begins with the same one.
 */
const WITH_BEFORE = BEFORE + 366

/**
 * The index of the first bar of the last `days` days before the newest one. Every full 24 hours
 * without a bar does not count: a weekend is as long as a night, so Monday's first bar has
 * Friday's before it (Q-257). A fund has one bar a day, always at the same time: that is a day.
 */
function startOfLastDays(candles: ServedCandle[], days: number): number {
  let left = days * DAY_S
  let first = Math.max(0, candles.length - 1)
  while (first > 0) {
    left -= (Number(candles[first].time) - Number(candles[first - 1].time)) % DAY_S || DAY_S
    if (left <= 0) break
    first--
  }
  return first
}

/**
 * Charts that show the last `days` days up to the newest bar, not up to now: after a weekend
 * or holidays nothing was traded in the days before now (Q-257). `ask` has room for these days
 * and the closed ones, and for `BEFORE` where Yahoo's limits allow: one-minute bars for at most 8 days a
 * request, those of 5 and 15 minutes for 60 days back, those of an hour for 730. On a Saturday it had no
 * minutes of any future for 7 days, and all of them for 7.01 (2027-01-02).
 */
const FROM_NEWEST_BAR = new Map<string, { interval: '1m' | '5m' | '15m' | '1h'; days: number; ask: number }>([
  ['1m', { interval: '1m', days: 2, ask: 7.5 }],
  ['3m', { interval: '1m', days: Infinity, ask: 7.5 }], // joined by threes
  ['5m', { interval: '5m', days: 2, ask: 28 }],
  ['15m', { interval: '15m', days: 3, ask: 58 }],
  ['1H', { interval: '1h', days: 5, ask: 250 }],
  ['4H', { interval: '1h', days: 15, ask: 720 }],
])
/** With its newest bar older than this, such a chart has nothing to show. Shanghai rests for up to eleven days. */
const STALE_DAYS = 15

/** Charts of days and weeks: how far back from now they draw. */
const FROM_A_DAY = new Map<string, { interval: '1d' | '1wk'; days?: number; months?: number }>([
  ['1D', { interval: '1d', days: 14 }],
  ['1W', { interval: '1d', days: 30 }],
  ['1M', { interval: '1d', months: 1 }],
  ['3M', { interval: '1d', months: 3 }],
  ['6M', { interval: '1d', months: 6 }],
  ['1Y', { interval: '1d', months: 12 }],
  ['2Y', { interval: '1wk', months: 24 }],
  ['5Y', { interval: '1wk', months: 60 }],
])

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ ticker: string }> }
) {
  const { ticker: tickerParam } = await params
  // Rate limit: 60 req/min per IP
  const rateLimitResponse = await applyRateLimit(req, 'chart', { maxRequests: 60, windowSeconds: 60 })
  if (rateLimitResponse) return rateLimitResponse

  // Phase 13 S2 fix (F4.10 + F7.3): full US-index whitelist + strict ticker
  // character validation. Previously only VIX was auto-prefixed and there was
  // no character whitelist, allowing arbitrary user input through to yahoo.
  const normalized = normalizeTicker(tickerParam)
  if (!normalized) {
    return NextResponse.json({ error: 'Invalid ticker symbol' }, { status: 400 })
  }
  const ticker = normalized
  const { searchParams } = new URL(req.url)
  const range = searchParams.get('range') || '1Y'
  const cacheKey = `${ticker}:${range}`
  const now = Date.now()

  const cached = _chartCache.get(cacheKey)
  if (cached && now < cached.expiresAt) {
    return NextResponse.json({ ticker, ...cached.answer, _cached: true }, { headers: ANSWER_HEADERS })
  }

  try {
    const recent = FROM_NEWEST_BAR.get(range)
    const back = FROM_A_DAY.get(range) ?? { interval: '1d', months: 12 }
    const interval: YahooInterval = range === 'ALL' ? '1mo' : (recent ?? back).interval

    const from = new Date(now)
    from.setUTCMonth(from.getUTCMonth() - (back.months ?? 0), from.getUTCDate() - (back.days ?? 0))
    /** The first day that is drawn. Before it come the bars for the lines. */
    const firstDay = (interval === '1wk' ? mondayOf(from) : from).toISOString().slice(0, 10)
    const period1 = recent ? new Date(now - recent.ask * DAY_S * 1000)
      : interval === '1mo' ? new Date(0)
        // Yahoo cuts the first week off at the day asked for: ask from its Monday on.
        : interval === '1wk' ? mondayOf(new Date(now - 7 * WITH_BEFORE * DAY_S * 1000))
          // 1.55: the exchanges with most holidays have some 236 sessions a year.
          : new Date(now - 1.55 * WITH_BEFORE * DAY_S * 1000)

    const monthsFromDays = interval === '1mo' && (futuresRoot(ticker) !== null || isCoinPair(ticker))
    const result = await withRetry(
      () => fetchYahooChart(ticker, period1, monthsFromDays ? '1d' : interval),
      { attempts: 2, timeoutMs: 7000, retryLabel: `chart ${ticker}` },
    )
    if (result.quotes.length === 0) {
      return NextResponse.json({ error: 'No historical data found for ticker' }, { status: 404 })
    }

    // Phase 13 S2 hardening:
    //   1. Filter ALL non-finite closes — `c.close !== null` previously
    //      let undefined / NaN / Infinity through, which serialise to
    //      JSON `null` (or are dropped entirely for undefined) and break
    //      downstream chart-rendering math (line breaks in series).
    //   2. Defensive Date coercion — Yahoo occasionally returns a number
    //      or string for `c.date` (older library versions, schema drift).
    //      Use new Date(...) which accepts Date | number | string.
    const intraday = () => foldLastTrade(sortChartCandles(
      result.quotes
        .filter(
          (c: YahooChartRow) =>
            Number.isFinite(c?.open) &&
            Number.isFinite(c?.high) &&
            Number.isFinite(c?.low) &&
            Number.isFinite(c?.close),
        )
        .map((c: YahooChartRow) => {
          const d = c.date instanceof Date ? c.date : new Date(c.date)
          return {
            time: Math.floor(d.getTime() / 1000),
            // Finite by the filter above.
            open: c.open as number,
            high: c.high as number,
            low: c.low as number,
            close: c.close as number,
            volume: c.volume ?? 0,
          }
        }),
    ), interval, result.meta?.tradingPeriods)

    /** A bar stands for trades, so a volume of 0 is one that Yahoo does not give. */
    const tradedBars = (): ServedCandle[] => {
      const known = intraday().map((c) => ({ ...c, volume: c.volume || null }))
      const bars = interval === '1m' && result.meta?.instrumentType === 'FUTURE' ? withoutDayVolume(known) : known
      return range === '3m' ? joinBars(bars.map((c) => ({ ...c, time: Math.floor(c.time / 180) * 180 })))
        : range === '4H' ? fourHourBars(bars, result.meta) : bars
    }

    // Only daily bars are sessions; a weekly bar has no day to complete or to be behind.
    const { candles: bars, missingDay }: { candles: ServedCandle[]; missingDay: string | null } =
      monthsFromDays ? { candles: monthsOfDays(result.quotes, result.meta), missingDay: dailyCandles(result.quotes, result.meta).missingDay }
        : interval === '1d' ? dailyCandles(result.quotes, result.meta)
        : { candles: interval === '1wk' || interval === '1mo' ? periodCandles(result.quotes, result.meta, interval) : tradedBars(), missingDay: null }
    // For ^VIX, a currency pair or a fund, Yahoo says 0 in every bar.
    const all = bars.some((c) => c.volume) ? bars : bars.map((c) => ({ ...c, volume: null }))
    const newest = all.at(-1)
    const firstDrawn = recent ? startOfLastDays(all, recent.days) : interval === '1mo' ? 0 : all.findIndex((c) => String(c.time) >= firstDay)
    if (!newest || firstDrawn < 0 || (recent && now / 1000 - Number(newest.time) > STALE_DAYS * DAY_S)) {
      return NextResponse.json({ error: 'No historical data found for ticker' }, { status: 404 })
    }
    const candles = all.slice(firstDrawn)
    const before = all.slice(Math.max(0, recent ? firstDrawn - BEFORE : all.length - WITH_BEFORE), firstDrawn)
    const served = range === '3m' ? '3m (from 1m)' : range === '4H' ? '4h (from 1h)' : interval
    const currency = priceUnit(ticker, result.meta?.currency, result.meta?.instrumentType)
    const since = newest.time
    const payouts = typeof since === 'string' ? [...payoutsByDay(result.dividends, result.meta)].filter(([day]) => day >= since) : []
    const paidOut = payouts.reduce((sum, [, amount]) => sum + amount, 0) || null
    const answer: ChartAnswer = { candles, before, currency, paidOut, volumeUnit: volumeUnit(result.meta?.instrumentType, currency), missingDay, range, interval: served }
    evictAnswers(now)
    _chartCache.set(cacheKey, { answer, expiresAt: now + CHART_CACHE_TTL_MS })
    return NextResponse.json({ ticker, ...answer, _cached: false }, { headers: ANSWER_HEADERS })
  } catch (error) {
    if (isNoChartData(error)) return NextResponse.json({ error: 'No historical data found for ticker' }, { status: 404 })
    console.error(`[Chart API] Error fetching historical data for ${ticker}:`, error)
    // Phase 13 S2 fix (F4.8): sanitize error for production response.
    return NextResponse.json(
      {
        error: 'Failed to fetch historical data',
        ...(sanitizeError(error) ? { details: sanitizeError(error) } : {}),
      },
      { status: 500 },
    )
  }
}
