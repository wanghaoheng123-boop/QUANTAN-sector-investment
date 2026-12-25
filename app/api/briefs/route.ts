/**
 * GET /api/briefs
 *
 * Live financial news sourced from Yahoo Finance across all 11 GICS sectors.
 * Aggregates top holdings news per sector, deduplicates, and returns fresh headlines.
 *
 * Yahoo Finance provides real-time news via `yf.search()` for each sector's top holdings.
 * Falls back gracefully if Yahoo returns no results or an error.
 */

import { NextResponse } from 'next/server'
import { DEGRADED_CACHE_CONTROL } from '@/lib/api/reliability'
import YahooFinance from 'yahoo-finance2'
import { yahooOptions } from '@/lib/data/yahooOptions'
import { applyRateLimit } from '@/lib/api/rateLimit'
import { sanitizeError } from '@/lib/api/sanitize'
import { isSafeHttpUrl } from '@/lib/security/urlValidation'
import { newsPublishTime } from '@/lib/news/publishTime'
import { newsBriefId } from '@/lib/api/briefId'
import { SECTOR_COLORS_BY_SLUG, DEFAULT_SECTOR_COLOR } from '@/lib/sectorColors'

const yahooFinance = new YahooFinance(yahooOptions)

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// Map sector slugs to their primary ETF ticker + top holdings for news search.
//
// Colors are NOT stored here. Phase 14 (R5-M-2) created lib/sectorColors.ts as
// the color SSOT precisely because this table and app/backtest/page.tsx had
// drifted apart — and that module's own docstring names this route as a
// consumer of SECTOR_COLORS_BY_SLUG. Only the backtest page was actually
// migrated; this table kept its literals and kept drifting. By 2026-08-14 four
// were wrong (Materials #14b8a6 vs #84cc16, Utilities #22c55e vs #06b6d4,
// Consumer Staples #06b6d4 vs #34d399, Real Estate #f59e0b vs #a78bfa) — and
// Real Estate had landed on Energy's exact amber, rendering two sectors
// identically in the briefs list. Deriving from the SSOT ends the class:
// there is now no second place for a sector color to live.
const SECTOR_QUERY_MAP: Record<string, { name: string; tickers: string[] }> = {
  'technology':        { name: 'Technology',        tickers: ['AAPL', 'MSFT', 'NVDA', 'AVGO', 'AMD'] },
  'energy':            { name: 'Energy',             tickers: ['XOM', 'CVX', 'COP', 'EOG', 'SLB'] },
  'financials':        { name: 'Financials',         tickers: ['JPM', 'BAC', 'WFC', 'GS', 'MS'] },
  'healthcare':        { name: 'Healthcare',         tickers: ['LLY', 'UNH', 'JNJ', 'ABBV', 'MRK'] },
  'consumer-discretionary': { name: 'Consumer Disc.',  tickers: ['AMZN', 'TSLA', 'HD', 'MCD', 'NKE'] },
  'industrials':       { name: 'Industrials',       tickers: ['GE', 'CAT', 'RTX', 'UNP', 'HON'] },
  'communication':     { name: 'Communication',     tickers: ['META', 'GOOGL', 'NFLX', 'DIS', 'T'] },
  'materials':         { name: 'Materials',          tickers: ['FCX', 'LIN', 'APD', 'NEM', 'DOW'] },
  'utilities':         { name: 'Utilities',          tickers: ['NEE', 'SO', 'DUK', 'AEP', 'PCG'] },
  'real-estate':       { name: 'Real Estate',        tickers: ['PLD', 'AMT', 'EQIX', 'WELL', 'SPG'] },
  'consumer-staples':  { name: 'Consumer Staples',  tickers: ['PG', 'COST', 'WMT', 'PEP', 'KO'] },
}

export interface NewsBrief {
  id: string
  title: string
  summary: string
  sector: string
  sectorName: string
  sectorColor: string
  timestamp: string | null
  readTime: number
  tags: string[]
  link: string
  publisher: string
  tickers: string[]
}

function estimateReadTime(text: string): number {
  const words = text.split(/\s+/).length
  return Math.max(1, Math.round(words / 200))
}

// Phase 14 (R4-H-2): per-call timeout for the Yahoo search fan-out. A
// single slow upstream ticker could otherwise stall the entire 33-call
// briefs payload (11 sectors × 3 tickers). 4s caps the worst-case wait;
// Yahoo p99 search latency is typically <1s.
const NEWS_FETCH_TIMEOUT_MS = 4000

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms)
    promise.then(
      (v) => { clearTimeout(t); resolve(v) },
      (e) => { clearTimeout(t); reject(e) },
    )
  })
}

async function fetchNewsForTicker(ticker: string): Promise<NewsBrief[]> {
  const results: NewsBrief[] = []
  try {
    const searchResult = await withTimeout(
      // validateResult:false — tolerate Yahoo's drifted SearchResult schema (see
      // /api/briefs/[sector]); news is display-only + null-guarded downstream.
      yahooFinance.search(ticker, { newsCount: 5 }, { validateResult: false }),
      NEWS_FETCH_TIMEOUT_MS,
      `briefs.search(${ticker})`,
    ) as { news?: unknown[] }  // untyped result (validateResult:false); news is guarded below
    // Red-team M1: no news array is schema drift, a failure — not a quiet day.
    if (!searchResult?.news || !Array.isArray(searchResult.news)) throw new Error(`news_schema_drift (${ticker})`)

    for (const item of searchResult.news as Record<string, unknown>[]) {
      const link = String(item.link ?? '')
      // Reject non-http(s) URLs entirely — see isSafeHttpUrl doc-comment.
      if (!isSafeHttpUrl(link)) continue

      const title = String(item.title ?? '')
      const snippet = item.summary ? String(item.summary).slice(0, 300) : title
      const publishedAt = newsPublishTime(item)
      const relatedTickers: string[] = Array.isArray(item.relatedTickers)
        ? (item.relatedTickers as string[]).slice(0, 5)
        : []

      results.push({
        // B-1: full-link base64url id (collision-free); see lib/api/briefId.ts.
        id: newsBriefId(link),
        title,
        summary: snippet,
        sector: '',
        sectorName: '',
        sectorColor: '',
        timestamp: publishedAt,
        readTime: estimateReadTime(snippet),
        tags: relatedTickers.slice(0, 4),
        link,
        // Red-team R2-242-4: a missing publisher is unknown, not 'Yahoo Finance'
        // (which then read "Yahoo Finance via Yahoo Finance").
        publisher: typeof item.publisher === 'string' && item.publisher.trim() ? item.publisher : 'Unknown publisher',
        tickers: relatedTickers,
      })
    }
  } catch (err) {
    // Phase 13 S2: previously silent. Per-ticker failures don't block other
    // results, but operators need a trail when news fetch is degraded.
    console.warn('[briefs] news fetch failed for', ticker, err)
    // Q-140 (I2): this used to RESOLVE with [] — so the caller's
    // Promise.allSettled counted every failure as a success, `failedCalls`
    // stayed 0, and the `degraded` threshold below could never fire. A full
    // outage returned {briefs: []} as a quiet news day. Rejecting lets the
    // existing counter see it.
    throw err
  }
  return results
}

export async function GET(request: Request): Promise<NextResponse<{
  briefs: NewsBrief[]
  fetchedAt: string
  sectorCount: number
  source: string
  degraded?: boolean
  error?: { code: string; message: string }
} | { error: string }>> {
  // Phase 13 S2: rate-limit. This route fans out to ~33 yahoo search() calls
  // per request (11 sectors × 3 tickers each). Tighter limit to prevent
  // amplification of upstream load.
  const rateLimitResponse = await applyRateLimit(request, 'briefs', {
    maxRequests: 6,
    windowSeconds: 60,
  })
  if (rateLimitResponse) return rateLimitResponse as unknown as NextResponse<{ error: string }>

  try {
    const seenLinks = new Set<string>()
    const allBriefs: NewsBrief[] = []

    // Phase 14 (R4-H-2): fan-out amplification mitigation.
    //   • Promise.allSettled (not Promise.all) so a single timeout or
    //     reject doesn't poison the whole batch.
    //   • Per-call timeout via withTimeout() above caps tail latency.
    //   • Track per-ticker failures; if more than half of the 33 calls
    //     failed, surface `degraded: true` so clients can warn the user
    //     and refetch later instead of caching an impoverished payload
    //     for 5 minutes via the CDN.
    const sectorEntries = Object.entries(SECTOR_QUERY_MAP)
    let totalCalls = 0
    let failedCalls = 0
    // Fix (api-resilience): outer Promise.all → Promise.allSettled so a single
    // sector's runtime throw (e.g. Yahoo 503 mid-batch) does not reject the
    // whole payload and return a 502. Fulfilled sectors are still returned;
    // rejected ones are counted against the degraded threshold.
    const sectorResults = await Promise.allSettled(
      sectorEntries.map(async ([slug, config]) => {
        const targetTickers = config.tickers.slice(0, 3)
        const settled = await Promise.allSettled(
          targetTickers.map(t => fetchNewsForTicker(t))
        )
        const sectorNews: NewsBrief[] = []
        for (const r of settled) {
          totalCalls++
          if (r.status === 'fulfilled') {
            sectorNews.push(...r.value)
          } else {
            failedCalls++
            console.warn('[briefs] sector ticker fetch failed', slug, r.reason)
          }
        }

        // Tag each brief with sector info
        return sectorNews.map(brief => ({
          ...brief,
          sector: slug,
          sectorName: config.name,
          sectorColor: SECTOR_COLORS_BY_SLUG[slug] ?? DEFAULT_SECTOR_COLOR,
        }))
      })
    )
    const degraded = totalCalls > 0 && failedCalls * 2 > totalCalls

    // Flatten and deduplicate — skip rejected sector promises (they were already
    // counted against failedCalls inside the per-sector worker above, but the
    // outer settle can also reject if the sector worker itself throws).
    for (const sectorResult of sectorResults) {
      if (sectorResult.status === 'rejected') {
        console.warn('[briefs] sector worker rejected', sectorResult.reason)
        continue
      }
      for (const brief of sectorResult.value) {
        if (seenLinks.has(brief.link)) continue
        seenLinks.add(brief.link)
        allBriefs.push(brief)
      }
    }

    // Sort by timestamp (most recent first)
    allBriefs.sort((a, b) => {
      if (!a.timestamp && !b.timestamp) return 0
      if (!a.timestamp) return 1
      if (!b.timestamp) return -1
      return new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()
    })

    return NextResponse.json(
      {
        briefs: allBriefs.slice(0, 20),
        fetchedAt: new Date().toISOString(),
        sectorCount: sectorEntries.length,
        source: 'Yahoo Finance',
        ...(degraded
          ? { degraded: true, error: { code: 'news_unavailable', message: allBriefs.length === 0
            ? `The news feed failed for ${failedCalls} of ${totalCalls} lookups; no headlines could be loaded.`
            : `The news feed failed for ${failedCalls} of ${totalCalls} lookups; this list may be incomplete.` } }
          : {}),
      },
      {
        headers: {
          // Phase 14 (R4-H-2): shorter CDN cache on degraded payloads so a
          // bad minute doesn't pin a poor result for the full window.
          'Cache-Control': degraded ? DEGRADED_CACHE_CONTROL : 's-maxage=300, stale-while-revalidate=600',
        },
      }
    )
  } catch (err) {
    console.error('[Briefs API]', err)
    // Phase 13 S2 fix (F4.8): sanitized error.
    const details = sanitizeError(err)
    return NextResponse.json(
      { error: 'Failed to fetch financial news', ...(details ? { details } : {}) },
      { status: 502 }
    )
  }
}
