import { NextRequest, NextResponse } from 'next/server'
import YahooFinance from 'yahoo-finance2'
import { yahooOptions } from '@/lib/data/yahooOptions'
import { aggregateMinuteQuotesToN } from '@/lib/chartYahoo'
import { dailyCandles, foldLastTrade, futureMonths, periodCandles, type YahooChartRow } from '@/lib/data/yahooBars'
import { priceUnit } from '@/lib/data/yahooQuotes'
import { futuresRoot } from '@/lib/data/securityId'
import { sortChartCandles } from '@/lib/sortChartCandles'
import { applyRateLimit } from '@/lib/api/rateLimit'
import { normalizeTicker, sanitizeError } from '@/lib/api/sanitize'
import { withRetry } from '@/lib/api/reliability'

const yahooFinance = new YahooFinance(yahooOptions)

/** A candle as this route serves it. */
interface ServedCandle {
  time: number | string
  open: number
  high: number
  low: number
  close: number
  volume: number
  /** Set on a weekly or monthly bar that holds one day so far, see `PeriodCandle`. */
  day?: string
}

const _chartCache = new Map<
  string,
  { candles: ServedCandle[]; currency: string | null; missingDay: string | null; expiresAt: number; range: string; interval: string }
>()
const CHART_CACHE_TTL_MS = 30_000
const CHART_CACHE_MAX_SIZE = 500

/** Evict oldest entries when cache exceeds max size (simple LRU via insertion order). */
function evictCacheIfNeeded() {
  while (_chartCache.size > CHART_CACHE_MAX_SIZE) {
    const firstKey = _chartCache.keys().next().value
    if (firstKey === undefined) break
    _chartCache.delete(firstKey)
  }
}

const DAY_S = 86_400

/**
 * The bars of the last `days` days before the newest one; all of them without `days`. Every full
 * 24 hours without a bar does not count: a weekend is as long as a night, so Monday's first bar
 * has Friday's before it (Q-257).
 */
function lastDays(candles: ServedCandle[], days = Infinity): ServedCandle[] {
  let left = days * DAY_S
  let first = Math.max(0, candles.length - 1)
  while (first > 0) {
    left -= (Number(candles[first].time) - Number(candles[first - 1].time)) % DAY_S
    if (left <= 0) break
    first--
  }
  return candles.slice(first)
}

/** Yahoo chart `interval` values we use (library accepts string). */
type YahooInterval = '1m' | '2m' | '5m' | '15m' | '1h' | '2h' | '4h' | '1d' | '1wk' | '1mo'

/**
 * Charts that show the last `days` days up to the newest bar, not up to now: after a weekend
 * or holidays nothing was traded in the days before now (Q-257). `ask` has room for these days
 * and the closed ones. Yahoo gives one-minute bars for at most 8 days a request.
 */
const FROM_NEWEST_BAR = new Map<string, { interval: '1m' | '5m' | '15m' | '1h'; days: number; ask: number }>([
  ['1m', { interval: '1m', days: 2, ask: 7 }],
  ['5m', { interval: '5m', days: 2, ask: 14 }],
  ['15m', { interval: '15m', days: 3, ask: 14 }],
  ['1H', { interval: '1h', days: 5, ask: 14 }],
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
    return NextResponse.json(
      {
        ticker,
        candles: cached.candles,
        currency: cached.currency,
        missingDay: cached.missingDay,
        range: cached.range,
        interval: cached.interval,
        _cached: true,
      },
      {
        // A3-L3 (2026-07-06): mirror the fresh-response branch's CDN directive —
        // cached hits previously dropped CDN-Cache-Control, losing the intended
        // edge-cache behavior for exactly the responses that are cheapest to cache.
        headers: {
          'Cache-Control': 'public, max-age=30, stale-while-revalidate=60',
          'CDN-Cache-Control': 'public, max-age=30, stale-while-revalidate=60',
        },
      }
    )
  }

  try {
    const period1 = new Date()
    let interval: YahooInterval = '1d'

    switch (range) {
      case '3m': {
        period1.setDate(period1.getDate() - 7) // Yahoo gives one-minute bars for at most 8 days a request
        const result3 = await yahooFinance.chart(ticker, { period1, interval: '1m' })
        if (!result3?.quotes?.length) {
          return NextResponse.json({ error: 'No historical data found for ticker' }, { status: 404 })
        }
        // Phase 14 wave 29: replace blanket `as any` with a narrowed cast to the
        // helper's expected YahooQuote shape. yahoo-finance2's typings list
        // chart-quote fields as required, but the runtime payload can have
        // null OHLC on holiday minutes — the helper handles those. Cast to
        // `unknown` first to escape the structural-narrowing check, then to
        // the helper's input type.
        const agg = aggregateMinuteQuotesToN(
          result3.quotes as unknown as Parameters<typeof aggregateMinuteQuotesToN>[0],
          3,
        )
        const candles = sortChartCandles(
          agg.map((c) => ({
            time: c.time,
            open: c.open,
            high: c.high,
            low: c.low,
            close: c.close,
            volume: c.volume,
          })),
        )
        const currency = priceUnit(ticker, result3.meta?.currency, result3.meta?.instrumentType)
        evictCacheIfNeeded()
        _chartCache.set(cacheKey, {
          candles,
          currency,
          missingDay: null,
          expiresAt: now + CHART_CACHE_TTL_MS,
          range,
          interval: '3m (from 1m)',
        })
        return NextResponse.json(
          { ticker, candles, currency, missingDay: null, range, interval: '3m (from 1m)', _cached: false },
          {
            headers: {
              'Cache-Control': 'public, max-age=30, stale-while-revalidate=60',
              'CDN-Cache-Control': 'public, max-age=30, stale-while-revalidate=60',
            },
          }
        )
      }
      case '4H':
        period1.setDate(period1.getDate() - 15)
        interval = '1h'
        break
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

    const monthsFromDays = interval === '1mo' && futuresRoot(ticker) !== null
    const result = await withRetry(
      () => yahooFinance.chart(ticker, { period1, interval: monthsFromDays ? '1d' : interval }),
      { attempts: 2, timeoutMs: 7000, retryLabel: `chart ${ticker}` },
    )

    if (!result || !result.quotes || result.quotes.length === 0) {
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
    const intraday = (): ServedCandle[] => foldLastTrade(sortChartCandles(
      result.quotes
        .filter(
          (c: YahooChartRow) =>
            Number.isFinite(c?.open) &&
            Number.isFinite(c?.high) &&
            Number.isFinite(c?.low) &&
            Number.isFinite(c?.close),
        )
        .map((c: YahooChartRow): ServedCandle => {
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

    // Only daily bars are sessions; a weekly bar has no day to complete or to be behind.
    const { candles, missingDay }: { candles: ServedCandle[]; missingDay: string | null } =
      monthsFromDays ? { candles: futureMonths(result.quotes, result.meta), missingDay: null }
        : interval === '1d' ? dailyCandles(result.quotes, result.meta)
        : { candles: interval === '1wk' || interval === '1mo' ? periodCandles(result.quotes, result.meta, interval) : lastDays(intraday(), recent?.days), missingDay: null }
    const currency = priceUnit(ticker, result.meta?.currency, result.meta?.instrumentType)
    evictCacheIfNeeded()
    _chartCache.set(cacheKey, {
      candles,
      currency,
      missingDay,
      expiresAt: now + CHART_CACHE_TTL_MS,
      range,
      interval,
    })

    return NextResponse.json(
      { ticker, candles, currency, missingDay, range, interval, _cached: false },
      {
        headers: {
          'Cache-Control': 'public, max-age=30, stale-while-revalidate=60',
          'CDN-Cache-Control': 'public, max-age=30, stale-while-revalidate=60',
        },
      }
    )
  } catch (error) {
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
