import { NextResponse } from 'next/server'
import YahooFinance from 'yahoo-finance2'
import { yahooOptions } from '@/lib/data/yahooOptions'
import { SECTORS } from '@/lib/sectors'
import { sectorScores } from '@/lib/quant/sectorRotation'
import { hasPositiveClose } from '@/lib/quant/chartQuoteFilter'
import { applyRateLimit } from '@/lib/api/rateLimit'
import { sanitizeError } from '@/lib/api/sanitize'
import { withRetry, DEGRADED_CACHE_CONTROL } from '@/lib/api/reliability'

const yahooFinance = new YahooFinance(yahooOptions)

/**
 * Fetch 1yr of daily closes for an ETF.
 * Returns the closes on success, or a structured failure reason so callers
 * can distinguish "thin data" from "fetch failed" (R4-M-5, Phase 14).
 */
type FetchResult =
  | { ok: true; closes: number[] }
  | { ok: false; reason: 'insufficient_data' | 'fetch_failed'; count?: number }

/** Minimum daily bars for 12mo momentum (252) + baseline bar — see sectorScores(). */
const MIN_CLOSES_FOR_SCORING = 253

async function fetchCloses(etf: string): Promise<FetchResult> {
  try {
    const period1 = new Date()
    // 1yr (~251 trading days) was too short — sectorScores() skips etfs with <253 bars.
    period1.setFullYear(period1.getFullYear() - 2)
    const chart = await withRetry(
      () => yahooFinance.chart(etf, { period1, interval: '1d' }),
      { attempts: 2, timeoutMs: 6000, retryLabel: `sector-rotation chart ${etf}` },
    )
    const closes = (chart?.quotes ?? [])
      .filter(hasPositiveClose)
      .map((q) => q.close!)
    if (closes.length >= MIN_CLOSES_FOR_SCORING) return { ok: true, closes }
    // R4-M-5 (Phase 14): make thin-data exclusions visible to operators.
    console.warn(JSON.stringify({
      event: 'sector-rotation.insufficient_data',
      etf,
      closes: closes.length,
      minimum: MIN_CLOSES_FOR_SCORING,
    }))
    return { ok: false, reason: 'insufficient_data', count: closes.length }
  } catch (err) {
    // Phase 13 S2 fix: previously silent; operators couldn't diagnose
    // partial-data sector rotation failures.
    console.warn('[sector-rotation] fetchCloses failed for', etf, err)
    return { ok: false, reason: 'fetch_failed' }
  }
}

export async function GET(request: Request) {
  // Phase 13 S2: rate-limit. Each request triggers 11 yahoo chart calls
  // (one per sector ETF), so abuse amplifies upstream load 11×.
  const rateLimitResponse = await applyRateLimit(request, 'sector-rotation', {
    maxRequests: 10,
    windowSeconds: 60,
  })
  if (rateLimitResponse) return rateLimitResponse

  try {
    // Fetch all sector ETF closes in parallel
    const etfList = SECTORS.map((s) => s.etf)
    const results = await Promise.allSettled(etfList.map(fetchCloses))

    const etfData: Record<string, number[]> = {}
    const excludedSectors: Array<{ etf: string; reason: string; closes?: number }> = []
    for (let i = 0; i < etfList.length; i++) {
      const etf = etfList[i]
      const result = results[i]
      if (result.status === 'fulfilled' && result.value.ok) {
        etfData[etf] = result.value.closes
      } else if (result.status === 'fulfilled' && !result.value.ok) {
        // R4-M-5 (Phase 14): surface excluded sectors in the response so
        // operators and end-users know why a sector is missing.
        excludedSectors.push({
          etf,
          reason: result.value.reason,
          closes: result.value.count,
        })
      } else if (result.status === 'rejected') {
        excludedSectors.push({ etf, reason: 'promise_rejected' })
      }
    }

    const scores = sectorScores(etfData)

    // Q-140 (I2): a ranking with sectors missing because their FETCH failed
    // ranks the survivors among themselves and presents that as the sector
    // ranking — and this answer was CDN-cached for an hour. Thin history
    // ('insufficient_data') is a legitimate exclusion; a failed fetch is not.
    const fetchFailures = excludedSectors.filter((e) => e.reason === 'fetch_failed' || e.reason === 'promise_rejected')
    const degraded = fetchFailures.length > 0 || scores.length === 0

    return NextResponse.json(
      {
        scores,
        excludedSectors,
        fetchedAt: new Date().toISOString(),
        note: 'Sector rotation ranks based on 3/6/12-month momentum and RSI mean-reversion boost.',
        ...(degraded
          ? {
              degraded: true as const,
              error: {
                code: 'sector_rotation_partial',
                message: fetchFailures.length > 0
                  ? `Price data failed for ${fetchFailures.length} of ${etfList.length} sectors; ranks are among the remaining sectors only.`
                  : 'No sector had enough history to rank.',
              },
            }
          : {}),
      },
      { headers: { 'Cache-Control': degraded ? DEGRADED_CACHE_CONTROL : 's-maxage=3600, stale-while-revalidate=7200' } },
    )
  } catch (e) {
    console.error('[Sector Rotation API]', e)
    return NextResponse.json(
      {
        error: 'Failed to compute sector rotation',
        ...(sanitizeError(e) ? { details: sanitizeError(e) } : {}),
      },
      { status: 502 },
    )
  }
}
