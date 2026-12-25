import { NextResponse } from 'next/server'
import { applyRateLimit } from '@/lib/api/rateLimit'
import { sanitizeError } from '@/lib/api/sanitize'
export const dynamic = 'force-dynamic'

const OKX_BASE = 'https://www.okx.com/api/v5'

let _cache: { data: Record<string, unknown>; expiresAt: number } | null = null
const CACHE_TTL_MS = 5_000

function sleep(ms: number) {
  return new Promise<void>((r) => setTimeout(r, ms))
}

async function safeFetchJson<T>(
  url: string,
  label: string,
  maxAttempts = 3
): Promise<{ data: T | null; error: string | null; status: number }> {
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      const res = await fetch(url, {
        headers: { Accept: 'application/json', 'User-Agent': 'QUANTAN/1.0' },
        signal: AbortSignal.timeout(10_000),
      } as RequestInit)
      if (res.ok) {
        const data = (await res.json()) as T
        return { data, error: null, status: 200 }
      }
      const text = await res.text().catch(() => '')
      const retryable = res.status === 429 || res.status >= 500
      if (retryable && attempt < maxAttempts - 1) {
        const ra = res.headers.get('retry-after')
        const sec = ra ? Math.min(parseInt(ra, 10) || 0, 30) : 0
        await sleep(sec > 0 ? sec * 1000 : 400 * Math.pow(2, attempt))
        continue
      }
      return { data: null, error: `${label} HTTP ${res.status}: ${text.slice(0, 300)}`, status: res.status }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err)
      if (msg.includes('timeout') || msg.includes('AbortError')) {
        if (attempt < maxAttempts - 1) {
          await sleep(300 * (attempt + 1))
          continue
        }
        return { data: null, error: `${label} timed out`, status: 408 }
      }
      if (attempt < maxAttempts - 1) {
        await sleep(300 * (attempt + 1))
        continue
      }
      return { data: null, error: `${label}: ${msg}`, status: 0 }
    }
  }
  return { data: null, error: `${label} exhausted retries`, status: 0 }
}

/** OKX answers `{ code: '0', data: [row, …] }`; another code comes with no rows. */
type Okx<Row> = { data?: Row[] }
type Funding = { fundingRate?: string; interestRate?: string; fundingTime?: string; nextFundingTime?: string }

/** OKX sends numbers as text, and an empty text for a figure it does not have. */
const num = (text: string | undefined): number | null => {
  const value = parseFloat(text ?? '')
  return Number.isFinite(value) ? value : null
}

export async function GET(request: Request) {
  const rateLimitResponse = await applyRateLimit(request, 'crypto-btc-metrics', {
    maxRequests: 30,
    windowSeconds: 60,
  })
  if (rateLimitResponse) return rateLimitResponse

  const now = Date.now()

  if (_cache && now < _cache.expiresAt) {
    return NextResponse.json(
      { ..._cache.data, _cached: true },
      { headers: { 'Cache-Control': 'public, max-age=5, stale-while-revalidate=10' } }
    )
  }

  const [fundingRes, interestRes, ratioRes] = await Promise.all([
    safeFetchJson<Okx<Funding>>(`${OKX_BASE}/public/funding-rate?instId=BTC-USDT-SWAP`, 'okx_funding'),
    safeFetchJson<Okx<{ oiUsd?: string }>>(
      `${OKX_BASE}/public/open-interest?instType=SWAP&instId=BTC-USDT-SWAP`,
      'okx_open_interest'
    ),
    safeFetchJson<Okx<[string, string]>>(
      `${OKX_BASE}/rubik/stat/contracts/long-short-account-ratio?ccy=BTC`,
      'okx_lsr'
    ),
  ])

  const funding = fundingRes.data?.data?.[0]
  const fundingRate = num(funding?.fundingRate)
  // OKX calls the payment that is coming `fundingTime`, and the one after it `nextFundingTime`.
  const payment = num(funding?.fundingTime)
  const following = num(funding?.nextFundingTime)
  const intervalHours = payment != null && following != null ? (following - payment) / 3_600_000 : 0
  /** Dollar value of all open contracts. */
  const openInterest = num(interestRes.data?.data?.[0]?.oiUsd)
  const longShortRatio = num(ratioRes.data?.data?.[0]?.[1])

  const errors = [fundingRes.error, interestRes.error, ratioRes.error]
    .filter(Boolean)
    .map((e) => sanitizeError(e) ?? 'fetch_failed')
  const missing = [
    fundingRate == null && 'the funding rate',
    openInterest == null && 'open interest',
    longShortRatio == null && 'the long/short ratio',
  ].filter(Boolean)

  const result = {
    fundingRate,
    restingFundingRate: num(funding?.interestRate),
    fundingIntervalHours: intervalHours > 0 ? intervalHours : null,
    nextFundingTime: payment != null ? new Date(payment).toISOString() : null,
    openInterest,
    longShortRatio,
    longAccountPct: longShortRatio != null ? longShortRatio / (1 + longShortRatio) : null,
    shortAccountPct: longShortRatio != null ? 1 / (1 + longShortRatio) : null,
    _errors: errors.length > 0 ? errors : undefined,
    source: missing.length < 3 ? 'OKX' : 'Unavailable',
    fetchedAt: new Date().toISOString(),
  }

  if (missing.length > 0) {
    return NextResponse.json(
      { ...result, degraded: true as const, userMessage: `OKX did not give ${missing.join(', ')}. Try again shortly.` },
      { status: 200, headers: { 'Cache-Control': 'no-store' } }
    )
  }

  _cache = { data: result, expiresAt: now + CACHE_TTL_MS }
  return NextResponse.json(
    { ...result, _cached: false },
    {
      status: 200,
      headers: {
        'Cache-Control': 'public, max-age=5, stale-while-revalidate=10',
      },
    }
  )
}
