import { NextResponse } from 'next/server'
import YahooFinance from 'yahoo-finance2'
import { yahooOptions } from '@/lib/data/yahooOptions'
import { dailyReturns } from '@/lib/quant/technicals'
import {
  alignCloses, logReturns, correlation, betaWithDayBefore, whyNoSpyFigures, flatPrice, currencyGap,
  BETA_WITH_DAY_BEFORE, NO_BETA_ABROAD, SPY_DAY_MISMATCH,
} from '@/lib/quant/relativeStrength'
import { dailyCandles, dayTiming, paidInAYear, payoutsByDay } from '@/lib/data/yahooBars'
import { withPayouts } from '@/lib/quant/totalReturn'
import { fetchYahooChart, isNoChartData } from '@/lib/data/yahooQuotes'
import { volumeUnit } from '@/lib/format'
import { errorResponse, withRetry } from '@/lib/api/reliability'
import { normalizeTicker, sanitizeError } from '@/lib/api/sanitize'
import { applyRateLimit } from '@/lib/api/rateLimit'

const yahooFinance = new YahooFinance(yahooOptions)

// D4-3 (inspection 2026-05-30): this route fans out 3 Yahoo calls per request
// with no in-process cache. Cap per-IP request rate so a single caller cannot
// drive sustained upstream fan-out. 30 req / 60s mirrors the other Yahoo routes.
const ANALYTICS_RATE_LIMIT = { maxRequests: 30, windowSeconds: 60 }

// Phase 14 wave 24 (Pattern C): finite-or-null helper at the API boundary.
// typeof v === 'number' is true for NaN — without Number.isFinite the JSON
// emits NaN→null and the UI crashes on .toFixed; or emits Infinity which
// shows as a meaningless huge number.
const finiteOrNull = (v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v) ? v : null

/** Returns that a stock and SPY must share before a beta is shown. */
const MIN_BETA_RETURNS = 120

/**
 * The payouts themselves, and not Yahoo's `dividendYield` (in percent): that was 0.5% for SPYI where 12.6% had been paid,
 * and 2.5% for HSBA.L instead of 4.6% (2027-01-02). But its list had ended in 2025 for 17 New York receipts that still pay,
 * and lacked single payouts of others. So a yield far above the list is named too: for 37 of 631 securities with a yield.
 * `last` is the newest daily bar. A day after it is not counted, because that price still holds the payout.
 */
function payoutsOfAYear(paid: ReadonlyMap<string, number>, last: { time: string; close: number }, quote: { dividendYield?: number } | null) {
  // 15 days: the longest holiday in five years of some 690 price histories had 13. After that the share is suspended or gone.
  if (Date.now() - Date.parse(last.time) > 15 * 86_400_000) return { year: null, newest: null, yahooYield: null, noQuote: false, noPriceSince: last.time }
  const year = paidInAYear(paid, last.time)
  const ofPrice = year ? year.perShare / last.close : 0
  const stated = (quote?.dividendYield ?? 0) / 100
  return {
    year: year && { from: year.from, to: year.to, days: year.days, ofPrice },
    newest: [...paid.keys()].sort().at(-1) ?? null,
    yahooYield: stated > 1.25 * ofPrice ? stated : null,
    noQuote: quote === null,
    noPriceSince: null,
  }
}

/** Extra analytics (win rate, up/down days, beta proxy) — complements `/api/fundamentals`. */
export async function GET(req: Request, { params }: { params: Promise<{ ticker: string }> }) {
  const { ticker: tickerParam } = await params
  const rateLimited = await applyRateLimit(req, 'analytics', ANALYTICS_RATE_LIMIT)
  if (rateLimited) return rateLimited

  // Phase 16 audit (2026-05-24): strict ticker validation via SSOT
  // normalizeTicker (was permissive yahooSymbolFromParam — F7.3 risk).
  const symbol = normalizeTicker(tickerParam)
  if (!symbol) {
    return NextResponse.json({ error: 'Invalid ticker symbol' }, { status: 400 })
  }
  if (symbol.startsWith('^')) {
    return NextResponse.json({ error: 'Use a stock/ETF symbol for analytics.' }, { status: 422 })
  }

  const period1 = new Date()
  period1.setFullYear(period1.getFullYear() - 5)

  try {
    const [chart, spyChart, quote] = await Promise.all([
      withRetry(() => fetchYahooChart(symbol, period1, '1d'), { attempts: 2, timeoutMs: 9000, retryLabel: 'analytics chart' })
        .catch((err) => { if (isNoChartData(err)) return null; throw err }),
      withRetry(() => fetchYahooChart('SPY', period1, '1d'), { attempts: 2, timeoutMs: 9000, retryLabel: 'spy chart' }),
      withRetry(() => yahooFinance.quote(symbol), { attempts: 2, timeoutMs: 6000, retryLabel: 'analytics quote' })
        .catch((err) => {
          // Phase 14 wave 24: log instead of silent null suppression so a
          // chronically failing quote endpoint is diagnosable.
          console.warn(JSON.stringify({ event: 'analytics.quote_fetch_failed', ticker: symbol, message: (err as Error)?.message }))
          return null
        }),
    ])

    if (!chart) {
      if (quote?.regularMarketPrice) console.warn(JSON.stringify({ event: 'analytics.priced_without_bars', ticker: symbol }))
      return NextResponse.json({ error: `No price history found for ${symbol}` }, { status: 404 })
    }
    const candles = dailyCandles(chart.quotes, chart.meta).candles.filter((c) => c.close > 0)
    const dates = candles.map((c) => c.time)
    const payouts = payoutsByDay(chart.dividends, chart.meta)
    /** With every payout put back: each figure below is about returns. */
    const closes = withPayouts(candles.map((c) => c.close), dates, payouts)

    const spy = dailyCandles(spyChart?.quotes ?? [], spyChart?.meta).candles.filter((c) => c.close > 0)
    const spyDates = spy.map((c) => c.time)
    const spyCloses = withPayouts(spy.map((c) => c.close), spyDates, payoutsByDay(spyChart.dividends, spyChart.meta))

    const rets = dailyReturns(closes)
    const slice252 = rets.length >= 5 ? rets.slice(-Math.min(252, rets.length)) : []
    const winRate252 =
      slice252.length > 0 ? slice252.filter((x) => x > 0).length / slice252.length : null
    const avgDailyRet = rets.length ? rets.reduce((a, b) => a + b, 0) / rets.length : null

    const aligned = alignCloses(dates, closes, spyDates, spyCloses)
    const lrA = logReturns(aligned.a)
    const lrB = logReturns(aligned.b)
    const n = Math.min(lrA.length, lrB.length)
    const { endsWithNewYork } = dayTiming(dates.at(-1), chart?.meta)
    const abroad = !endsWithNewYork && !!chart?.meta?.exchangeTimezoneName && chart.meta.instrumentType === 'EQUITY'
    const refusal = whyNoSpyFigures({ own: closes.length, spy: spyCloses.length }, n, endsWithNewYork || abroad)
    let betaProxy: number | null = null
    let betaStandardError: number | null = null
    if (!refusal && abroad && n >= MIN_BETA_RETURNS) {
      const fit = betaWithDayBefore(lrA.slice(-253), lrB.slice(-253))
      betaProxy = fit?.beta ?? null
      betaStandardError = fit?.standardError ?? null
    } else if (!refusal && n >= MIN_BETA_RETURNS) {
      const xa = lrA.slice(-252)
      const xb = lrB.slice(-252)
      const m = Math.min(xa.length, xb.length)
      const a = xa.slice(-m)
      const b = xb.slice(-m)
      const meanA = a.reduce((x, y) => x + y, 0) / m
      const meanB = b.reduce((x, y) => x + y, 0) / m
      let cov = 0
      let varB = 0
      for (let i = 0; i < m; i++) {
        const da = a[i] - meanA
        const db = b[i] - meanB
        cov += da * db
        varB += db * db
      }
      betaProxy = varB > 0 ? cov / varB : null
    }

    const corr1y = refusal || abroad ? null : correlation(lrA.slice(-252), lrB.slice(-252))

    const q = quote as { dividendYield?: number; averageDailyVolume3Month?: number; quoteType?: string; currency?: string } | null

    return NextResponse.json(
      {
        symbol,
        fetchedAt: new Date().toISOString(),
        historyDays: closes.length,
        // Phase 14 wave 24: all numeric outputs gated by finiteOrNull. The
        // computed values (winRate, beta, correlation) can produce NaN under
        // degenerate inputs (zero-variance series); typeof guards alone
        // accept NaN.
        winRate252d: finiteOrNull(winRate252),
        avgDailyReturn: finiteOrNull(avgDailyRet),
        betaVsSpyLogReturns: finiteOrNull(betaProxy),
        /** Only for shares outside the Americas. */
        betaStandardError: finiteOrNull(betaStandardError),
        correlationVsSpy1y: finiteOrNull(corr1y),
        payouts: candles.length > 0 ? payoutsOfAYear(payouts, candles[candles.length - 1], q) : null,
        // Yahoo sends 0 for currencies and mutual funds, which have no volume.
        avgVolume3m: finiteOrNull(q?.averageDailyVolume3Month) || null,
        volumeUnit: volumeUnit(q?.quoteType, q?.currency),
        note: (refusal === SPY_DAY_MISMATCH ? `${NO_BETA_ABROAD} ${refusal}` : refusal) ?? [[
          n < MIN_BETA_RETURNS && `No beta to SPY: it needs at least ${MIN_BETA_RETURNS} shared daily returns, and there are ${n}.`,
          abroad && n >= MIN_BETA_RETURNS && (betaProxy === null ? flatPrice(Math.min(252, n - 1), 'beta') : BETA_WITH_DAY_BEFORE),
          corr1y === null && (abroad ? SPY_DAY_MISMATCH : flatPrice(Math.min(252, n))),
        ].filter(Boolean).join(' ')
          || 'Beta is a quick OLS slope on overlapping log returns vs SPY (~1y window when available), not Bloomberg-adjusted beta.',
          (betaProxy !== null || corr1y !== null) && currencyGap(chart?.meta?.currency),
        ].filter(Boolean).join(' '),
      },
      { headers: { 'Cache-Control': 's-maxage=300, stale-while-revalidate=600' } }
    )
  } catch (e) {
    // Phase 14 wave 24: route raw error through sanitizeError instead of
    // String(e) so stack traces / internal hostnames don't leak in production.
    console.error('[Analytics API]', symbol, e)
    return errorResponse('analytics_failed', 'Analytics failed', sanitizeError(e) ?? 'analytics_failed', 502)
  }
}
