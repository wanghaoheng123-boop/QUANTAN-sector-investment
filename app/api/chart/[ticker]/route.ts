import { NextRequest, NextResponse } from 'next/server'
import { dailyCandles, foldLastTrade, fourHourBars, joinBars, monthsOfDays, payoutsByDay, periodCandles, type YahooChartRow } from '@/lib/data/yahooBars'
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
const CHART_CACHE_MAX_SIZE = 500

/** Without the expired answers, and the oldest ones where there are too many. An answer holds up to 150 KB. */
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

/**
 * Older bars that go along with those of the range, for the lines of the chart alone. Without them RSI, ATR
 * and the averages of one and the same day changed with the range button (Q-308). The long averages need most:
 * that of 250 bars starts from the mean of its first 250, which fades slowly. Against 20 years of days and 50 of
 * weeks (16 instruments, 2027-01-02) it was off by up to 7% and 23% with 250 older bars, and by 0.02% with 1000.
 */
const BEFORE = 1000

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
 * request, those of 5 and 15 minutes for 60 days back, those of an hour for 730.
 */
const FROM_NEWEST_BAR = new Map<string, { interval: '1m' | '5m' | '15m' | '1h'; days: number; ask: number }>([
  ['1m', { interval: '1m', days: 2, ask: 7 }],
  ['3m', { interval: '1m', days: Infinity, ask: 7 }], // joined by threes
  ['5m', { interval: '5m', days: 2, ask: 28 }],
  ['15m', { interval: '15m', days: 3, ask: 58 }],
  ['1H', { interval: '1h', days: 5, ask: 250 }],
  ['4H', { interval: '1h', days: 15, ask: 720 }],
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
    const period1 = new Date()
    let interval: YahooInterval = '1d'

    switch (range) {
      case '1D':
        period1.setDate(period1.getDate() - 14)
        interval = '1d'
        break
      case '1W':
        period1.setDate(period1.getDate() - 30)
        interval = '1d'
        break
      case '1M':
        period1.setMonth(period1.getMonth() - 1)
        interval = '1d'
        break
      case '3M':
        period1.setMonth(period1.getMonth() - 3)
        interval = '1d'
        break
      case '6M':
        period1.setMonth(period1.getMonth() - 6)
        interval = '1d'
        break
      case '1Y':
        period1.setFullYear(period1.getFullYear() - 1)
        interval = '1d'
        break
      case '2Y':
        period1.setFullYear(period1.getFullYear() - 2)
        interval = '1wk'
        break
      case '5Y':
        period1.setFullYear(period1.getFullYear() - 5)
        interval = '1wk'
        break
      case 'ALL':
        period1.setFullYear(1970)
        interval = '1mo'
        break
      default:
        period1.setFullYear(period1.getFullYear() - 1)
        interval = '1d'
        break
    }

    const recent = FROM_NEWEST_BAR.get(range)
    if (recent) {
      period1.setTime(now - recent.ask * DAY_S * 1000)
      interval = recent.interval
    }

    if (interval === '1wk') {
      // Yahoo cuts the first week off at the day asked for: ask from its Monday on.
      period1.setUTCDate(period1.getUTCDate() - ((period1.getUTCDay() + 6) % 7))
      period1.setUTCHours(0, 0, 0, 0)
    }

    /** The first day that is drawn. Before it come the bars for the lines. */
    const firstDay = period1.toISOString().slice(0, 10)
    if (interval === '1d') period1.setUTCDate(period1.getUTCDate() - 1.55 * BEFORE) // the exchanges with most holidays have 242 sessions a year
    if (interval === '1wk') period1.setUTCDate(period1.getUTCDate() - 7 * BEFORE)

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
      const bars = intraday().map((c) => ({ ...c, volume: c.volume || null }))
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
    const firstDrawn = recent ? startOfLastDays(all, recent.days) : interval === '1mo' ? 0 : all.findIndex((c) => String(c.time) >= firstDay)
    if (firstDrawn < 0) return NextResponse.json({ error: 'No historical data found for ticker' }, { status: 404 })
    const candles = all.slice(firstDrawn)
    const before = all.slice(Math.max(0, firstDrawn - BEFORE), firstDrawn)
    const served = range === '3m' ? '3m (from 1m)' : range === '4H' ? '4h (from 1h)' : interval
    const currency = priceUnit(ticker, result.meta?.currency, result.meta?.instrumentType)
    const newest = candles[candles.length - 1].time
    const payouts = typeof newest === 'string' ? [...payoutsByDay(result.dividends, result.meta)].filter(([day]) => day >= newest) : []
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
