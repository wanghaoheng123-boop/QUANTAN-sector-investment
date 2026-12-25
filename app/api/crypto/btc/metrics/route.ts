import { NextResponse } from 'next/server'
import { applyRateLimit } from '@/lib/api/rateLimit'
import { sanitizeError } from '@/lib/api/sanitize'
export const dynamic = 'force-dynamic'

const OKX_BASE = 'https://www.okx.com/api/v5'

let _cache: { data: Record<string, unknown>; expiresAt: number } | null = null
const CACHE_TTL_MS = 5_000

type Funding = Partial<Record<'fundingRate' | 'minFundingRate' | 'maxFundingRate' | 'interestRate' | 'fundingTime' | 'nextFundingTime' | 'ts', string>>

/** The newest row OKX gives. Two tries of 5 seconds: the page asks again every 30. */
async function okx<Row>(path: string): Promise<{ row?: Row; error?: string }> {
  let error = ''
  for (const pause of [0, 400]) {
    await new Promise((resolve) => setTimeout(resolve, pause))
    try {
      const res = await fetch(`${OKX_BASE}/${path}`, {
        headers: { Accept: 'application/json', 'User-Agent': 'QUANTAN/1.0' },
        signal: AbortSignal.timeout(5_000),
      })
      // OKX answers `{ code: '0', data: [row, …] }`; another code comes with no rows.
      if (res.ok) return { row: ((await res.json()) as { data?: Row[] }).data?.[0] }
      error = `HTTP ${res.status}`
      if (res.status < 500 && res.status !== 429) break
    } catch (err) {
      error = err instanceof Error ? err.message : String(err)
    }
  }
  return { error: `${path}: ${error}` }
}

/** OKX sends numbers as text, and an empty text for a figure it does not have. */
const num = (text: string | undefined): number | null => {
  const value = parseFloat(text ?? '')
  return Number.isFinite(value) ? value : null
}
const positive = (text: string | undefined): number | null => {
  const value = num(text)
  return value != null && value > 0 ? value : null
}
/** A time in milliseconds that is a date. */
const time = (text: string | undefined): number | null => {
  const at = positive(text)
  return at != null && !Number.isNaN(new Date(at).getTime()) ? at : null
}

/** An older figure is not today's. Measured 2026-12-25: the ratio is 1 to 6 minutes old, funding up to 67 seconds, open interest under one. */
const MAX_AGE_MS = 30 * 60_000
/** OKX's clock may be a little ahead of ours. */
const MAX_AHEAD_MS = 60_000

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

  const [funding, interest, ratio] = await Promise.all([
    okx<Funding>('public/funding-rate?instId=BTC-USDT-SWAP'),
    okx<{ oiUsd?: string; ts?: string }>('public/open-interest?instType=SWAP&instId=BTC-USDT-SWAP'),
    okx<[string, string]>('rubik/stat/contracts/long-short-account-ratio?ccy=BTC'),
  ])

  const stamps: number[] = []
  /** The figure, if OKX says that it is current. */
  const current = (value: number | null, stamp: string | undefined): number | null => {
    const at = time(stamp)
    if (value == null || at == null || now - at > MAX_AGE_MS || at - now > MAX_AHEAD_MS) return null
    stamps.push(at)
    return value
  }
  const rate = num(funding.row?.fundingRate)
  // OKX sends the lowest and the highest rate it allows in the same row.
  const allowed = rate != null && rate >= (num(funding.row?.minFundingRate) ?? rate) && rate <= (num(funding.row?.maxFundingRate) ?? rate)
  const fundingRate = current(allowed ? rate : null, funding.row?.ts)
  const terms = fundingRate != null ? funding.row : undefined
  /** Dollar value of all open contracts. */
  const openInterest = current(positive(interest.row?.oiUsd), interest.row?.ts)
  const longShortRatio = current(positive(ratio.row?.[1]), ratio.row?.[0])

  // OKX calls the payment that is coming `fundingTime`, and the one after it `nextFundingTime`.
  const payment = time(terms?.fundingTime)
  const following = time(terms?.nextFundingTime)
  const intervalHours = payment != null && following != null && following > payment ? (following - payment) / 3_600_000 : null
  // OKX publishes the resting rate for 8 hours; a shorter interval pays its part of it.
  const per8Hours = num(terms?.interestRate)
  const restingFundingRate = per8Hours != null && intervalHours != null ? (per8Hours * intervalHours) / 8 : null

  const errors = [funding.error, interest.error, ratio.error]
    .filter(Boolean)
    .map((e) => sanitizeError(e) ?? 'fetch_failed')
  const missing = [
    fundingRate == null ? 'the funding rate' : restingFundingRate == null && 'the payment times or the resting rate',
    openInterest == null && 'open interest',
    longShortRatio == null && 'the long/short ratio',
  ].filter(Boolean)

  const result = {
    fundingRate,
    restingFundingRate,
    fundingIntervalHours: intervalHours,
    nextFundingTime: payment != null ? new Date(payment).toISOString() : null,
    openInterest,
    longShortRatio,
    longAccountPct: longShortRatio != null ? longShortRatio / (1 + longShortRatio) : null,
    shortAccountPct: longShortRatio != null ? 1 / (1 + longShortRatio) : null,
    _errors: errors.length > 0 ? errors : undefined,
    source: stamps.length > 0 ? 'OKX' : 'Unavailable',
    /** Time of the oldest of these figures, from OKX. */
    asOf: stamps.length > 0 ? new Date(Math.min(...stamps)).toISOString() : null,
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
