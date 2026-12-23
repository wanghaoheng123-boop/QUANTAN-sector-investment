/**
 * GET /api/darkpool/[ticker]
 *
 * Off-exchange / dark pool analytics sourced from Yahoo Finance.
 *
 * Yahoo Finance provides:
 *   • `marketStore`  — Finra BATS/OTCQX off-exchange % via quoteSummary.defaultKeyStatistics
 *   • `analysisModules` → "Major Holders" module with holder breakdown
 *   • `quoteType`  → `marketStore` boolean (is this OTCQX etc.)
 *   • Price/volume from regular Yahoo quote
 *
 * The offExchangeShares / totalShares ratio gives the genuine
 * "dark pool / off-exchange" trading volume percentage — the same
 * metric shown on Yahoo Finance's "Major Holders" page under
 * "Trading Statistics".
 *
 * No API key required (yfinance uses public endpoints).
 */

import { NextRequest, NextResponse } from 'next/server'
import YahooFinance from 'yahoo-finance2'
import { quoteMarket } from '@/lib/data/yahooQuotes'
import { parseQuoteTime } from '@/lib/format'
import { applyRateLimit } from '@/lib/api/rateLimit'
import { DEGRADED_CACHE_CONTROL } from '@/lib/api/reliability'
import { normalizeTicker, sanitizeError } from '@/lib/api/sanitize'
import type { DarkPoolAnalysis, PricePoint } from '@/lib/darkpool'

const yahooFinance = new YahooFinance({ suppressNotices: ['yahooSurvey'] })

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'




function safeNum(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v
  return null
}

function buildAnalysis(
  ticker: string,
  quote: PricePoint,
  keyStats: Record<string, unknown>,
  financialData: Record<string, unknown> | null,
  // Top-level quote fields that also contain relevant metrics
  avgDailyVolumeFromQuote: number | null
): DarkPoolAnalysis {
  const sharesOutstanding = safeNum(keyStats?.sharesOutstanding ?? financialData?.sharesOutstanding)
  const sharesFloat = safeNum(keyStats?.ordinarySharesNumber ?? financialData?.sharesOutstanding)

  // Phase 14 (R4-H-4): silent null fallback hid Yahoo schema drift. When
  // the quote came back populated but sharesFloat resolved to null, the
  // route used to return null silently — operators never saw it, so a
  // Yahoo field rename or coverage gap could degrade the float-based
  // ratios across the user base without detection. Emit a single
  // structured warn so log aggregation can alert on drift. Behavior is
  // unchanged: downstream still treats null as "unknown" and proceeds.
  const quoteHasPrice = quote.price != null && quote.price > 0
  if (quoteHasPrice && sharesFloat === null) {
    console.warn(JSON.stringify({
      event: 'darkpool.shares_float_missing',
      ticker,
      keyStatsHasOrdinaryShares: keyStats?.ordinarySharesNumber !== undefined,
      keyStatsHasSharesOutstanding: keyStats?.sharesOutstanding !== undefined,
      financialDataHasSharesOutstanding: financialData?.sharesOutstanding !== undefined,
      fetchedAt: new Date().toISOString(),
    }))
  }

  // Yahoo Finance does not publish per-ticker off-exchange share counts via public API.
  // offExchangePct would require Finra ADF aggregate data which is not accessible without a
  // dedicated data vendor (Bloomberg BVAL, Refinitiv, or Finra itself).
  // We still try the field in case it surfaces for some tickers.
  const offExchangeShares = safeNum(keyStats?.offExchangeShares ?? keyStats?.marketStore)
  const totalShares = sharesOutstanding ?? sharesFloat

  let offExchangePct: number | null = null
  let onExchangePct: number | null = null

  if (offExchangeShares != null && totalShares != null && totalShares > 0) {
    // Phase 13 S2 defensive clamp: Yahoo occasionally returns inconsistent
    // shares-outstanding vs shares-trading numbers (data error or stale
    // float). Cap percentages to [0, 100] so UI charts don't display
    // negative on-exchange% or > 100 % off-exchange.
    const rawPct = (offExchangeShares / totalShares) * 100
    offExchangePct = Math.max(0, Math.min(100, rawPct))
    onExchangePct = 100 - offExchangePct
  }

  // Yahoo field names verified via live API inspection:
  //   sharesShort        (defaultKeyStatistics) — shares currently sold short
  //   averageDailyVolume10Day (top-level quote) — 10-day average daily volume
  const sharesShorted = safeNum(keyStats?.sharesShort)
  const avgDailyVolume = safeNum(
    keyStats?.averageDailyVolume10Day ??
    keyStats?.averageDailyVolume ??
    avgDailyVolumeFromQuote
  )
  const shortFloatPct = safeNum(keyStats?.shortPercentOfFloat)
  const daysToCover = safeNum(keyStats?.shortRatio)

  const hasRealData =
    offExchangePct !== null ||
    sharesShorted !== null ||
    shortFloatPct !== null ||
    avgDailyVolume !== null

  // Red-team L9: this used to say "not available for this security type (ETF,
  // ADR, or OTC)" for EVERY all-letter ticker — AAPL included. The route does
  // not know the security type, so it says only what it observed.
  const statusNote: string | null = hasRealData
    ? null
    : 'Yahoo Finance reported no off-exchange trading data for this ticker.'

  return {
    ticker,
    fetchedAt: new Date().toISOString(),
    quote,
    metrics: {
      offExchangePct,
      onExchangePct,
      offExchangeShares,
      totalShares,
      sharesShorted,
      shortFloatPct,
      daysToCover,
      avgDailyVolume,
      sharesOutstanding,
      sharesFloat,
    },
    hasRealData,
    statusNote,
  }
}

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ ticker: string }> }
): Promise<NextResponse<DarkPoolAnalysis | { error: string }>> {
  // Phase 13 S2: rate-limit + canonical ticker validation.
  const rateLimitResponse = await applyRateLimit(req, 'darkpool', {
    maxRequests: 30,
    windowSeconds: 60,
  })
  if (rateLimitResponse) return rateLimitResponse as unknown as NextResponse<{ error: string }>

  const { ticker: tickerParam } = await params
  const ticker = normalizeTicker(tickerParam || '')
  if (!ticker) {
    return NextResponse.json({ error: 'Invalid ticker symbol' }, { status: 400 })
  }

  try {
    // Parallel fetch: quote + quoteSummary
    const [quoteResult, summaryResult] = await Promise.allSettled([
      yahooFinance.quote(ticker),
      yahooFinance.quoteSummary(ticker, {
        modules: ['defaultKeyStatistics', 'financialData', 'quoteType'],
      }),
    ]) as [
      PromiseSettledResult<unknown>,
      PromiseSettledResult<unknown>,
    ]

    // ── Price ────────────────────────────────────────────
    const q =
      quoteResult.status === 'fulfilled'
        ? (quoteResult.value as Record<string, unknown>)
        : {}

    const rawPrice = safeNum(q.regularMarketPrice ?? q.currentPrice)
    const rawChange = safeNum(q.regularMarketChange)
    const rawChangePct = safeNum(
      (q as Record<string, unknown>).regularMarketChangePercent
    )

    // Phase 14 wave 24 (Pattern C): every numeric field emitted to the UI must
    // be finite. Q-140: a missing value is null, not 0 — the old "explicit 0"
    // fallback put a measured-looking zero on the wire. Consumers guard with
    // Number.isFinite / != null.
    const finiteOrNull = (v: unknown): number | null =>
      typeof v === 'number' && Number.isFinite(v) ? v : null

    const price: PricePoint =
      rawPrice != null && Number.isFinite(rawPrice) && rawPrice > 0
        ? {
            price: rawPrice,
            change: finiteOrNull(rawChange),
            changePct: Number.isFinite(rawChangePct)
              ? (rawChangePct as number)
              : Number.isFinite(rawChange) && rawPrice > 0
                ? (100 * (rawChange as number)) / rawPrice
                : null,
            quoteTime: parseQuoteTime(q.regularMarketTime),
            ...quoteMarket(q),
          }
        : {
            price: null,
            change: null,
            changePct: null,
            quoteTime: null,
            ...quoteMarket({}),
          }

    // ── Summary modules ───────────────────────────────────
    const summary =
      summaryResult.status === 'fulfilled'
        ? (summaryResult.value as Record<string, unknown>)
        : {}

    const keyStats = (
      (summary.defaultKeyStatistics as Record<string, unknown>) ??
      {}
    ) as Record<string, unknown>

    const financialData = (
      (summary.financialData as unknown as Record<string, unknown>) ??
      null
    ) as Record<string, unknown> | null

    const avgDailyVolumeFromQuote =
      safeNum((q as Record<string, unknown>).averageDailyVolume10Day as number) ??
      safeNum((q as Record<string, unknown>).averageDailyVolume as number)
    const analysis = buildAnalysis(ticker, price, keyStats, financialData, avgDailyVolumeFromQuote)

    // Q-140 (I2): a FAILED fetch is not "no data for this security type". With
    // Yahoo down this used to say "Dark pool metrics are not available for this
    // security type (ETF, ADR, or OTC)" — a wrong explanation for an outage.
    const quoteFailed = quoteResult.status === 'rejected'
    const summaryFailed = summaryResult.status === 'rejected'
    if (quoteFailed || summaryFailed) {
      analysis.degraded = true
      analysis.statusNote = quoteFailed && summaryFailed
        ? 'The market-data feed failed for this ticker; try again shortly.'
        : quoteFailed
          ? 'The price quote failed to load; the off-exchange statistics below are shown without it.'
          : 'The off-exchange statistics failed to load; try again shortly.'
    }

    return NextResponse.json(analysis, {
      headers: {
        'Cache-Control': analysis.degraded ? DEGRADED_CACHE_CONTROL : 's-maxage=60, stale-while-revalidate=300',
      },
    })
  } catch (err) {
    console.error(`[DarkPool API] ${ticker}:`, err)
    // Phase 13 S2 fix (F4.8): never leak raw error in production response.
    const details = sanitizeError(err)
    return NextResponse.json(
      {
        error: 'Failed to fetch dark pool data',
        ...(details ? { details } : {}),
      } as unknown as DarkPoolAnalysis,
      { status: 502 }
    )
  }
}
