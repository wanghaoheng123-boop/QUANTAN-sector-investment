import { NextRequest, NextResponse } from 'next/server'
import { applyRateLimit } from '@/lib/api/rateLimit'
import { isBtcInterval, loadBtcBars, type ReadJson } from '@/lib/btcBars'

/** Per exchange. A slow one is not asked again: the other one is, and the page asks again itself. */
const EXCHANGE_TIMEOUT_MS = 8_000

const readJson: ReadJson = async (url) => {
  const res = await fetch(url, {
    headers: { Accept: 'application/json', 'User-Agent': 'QUANTAN/1.0' },
    signal: AbortSignal.timeout(EXCHANGE_TIMEOUT_MS),
    cache: 'no-store',
  })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return res.json()
}

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  // Rate limit: 30 req/min per IP
  const rateLimitResponse = await applyRateLimit(req, 'crypto-btc', { maxRequests: 30, windowSeconds: 60 })
  if (rateLimitResponse) return rateLimitResponse

  const { searchParams } = new URL(req.url)
  const asked = searchParams.get('interval') ?? '1d'
  const interval = isBtcInterval(asked) ? asked : '1d'
  const rawLimit = parseInt(searchParams.get('limit') || '500', 10)
  const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(rawLimit, 1), 1000) : 500

  const loaded = await loadBtcBars(interval, limit, readJson)
  if (!loaded) {
    return NextResponse.json(
      {
        error: 'btc_data_unavailable',
        userMessage: 'Neither Kraken nor Coinbase sent Bitcoin price bars of this length. The page tries again by itself.',
      },
      { status: 503 },
    )
  }
  return NextResponse.json(
    {
      symbol: 'BTCUSD',
      interval,
      ...loaded,
      ...(loaded.source === 'Coinbase' && {
        note: 'Kraken did not send these bars, so they come from Coinbase. There are fewer of them.',
      }),
    },
    { headers: { 'Cache-Control': 'no-store', 'CDN-Cache-Control': 'no-store' } },
  )
}
