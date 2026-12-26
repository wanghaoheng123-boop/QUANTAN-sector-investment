import { NextResponse } from 'next/server'
import { fetchOptionsChain } from '@/lib/options/chain'
import { putCallRatio, maxPain } from '@/lib/options/sentiment'
import { computeGex } from '@/lib/options/gex'
import { unusualFlow } from '@/lib/options/flow'
import { applyRateLimit } from '@/lib/api/rateLimit'
import { getRiskFreeRateSync } from '@/lib/quant/riskFreeRate'
import { normalizeTicker, sanitizeError } from '@/lib/api/sanitize'

export async function GET(req: Request, { params }: { params: Promise<{ ticker: string }> }) {
  const { ticker: tickerParam } = await params
  // Rate limit: 30 req/min per IP
  const rateLimitResponse = await applyRateLimit(req, 'options', { maxRequests: 30, windowSeconds: 60 })
  if (rateLimitResponse) return rateLimitResponse

  // Phase 16 audit (2026-05-24): switched from the permissive
  // yahooSymbolFromParam (no character whitelist — F7.3 risk) to the strict
  // normalizeTicker SSOT in lib/api/sanitize.ts. Routes accepting a ticker
  // path param MUST validate it before reaching the upstream Yahoo client.
  const symbol = normalizeTicker(tickerParam)
  if (!symbol) {
    return NextResponse.json({ error: 'Invalid ticker symbol' }, { status: 400 })
  }

  // Options data is only meaningful for equities/ETFs
  if (symbol.startsWith('^')) {
    return NextResponse.json(
      { error: 'Options data is not available for index symbols.' },
      { status: 422 },
    )
  }

  // Q-237: the vendor answers with one expiry at a time. Without `date`, the front one.
  const date = new URL(req.url).searchParams.get('date')
  const expiry = date ? new Date(`${date}T00:00:00Z`) : undefined
  if (expiry && Number.isNaN(expiry.getTime())) {
    return NextResponse.json({ error: 'Invalid expiry: use YYYY-MM-DD' }, { status: 400 })
  }

  try {
    const chain = await fetchOptionsChain(symbol, expiry)
    // For a day without an expiry the vendor sends an empty chain, not an error.
    if (expiry && !chain.expirationDates.some((d) => d.getTime() === expiry.getTime())) {
      return NextResponse.json({ error: 'No options expire on that day' }, { status: 404 })
    }

    const pcRatio = putCallRatio(chain.calls, chain.puts)
    // Phase 14 wave 41 F2: pass spot so tied minima resolve to the strike
    // nearest current price instead of the (often deep-OTM) lowest strike.
    const mp = maxPain(chain.calls, chain.puts, chain.underlyingPrice)
    // Q-165 (DV-3): the zero-gamma level re-evaluates each contract's gamma
    // at hypothetical spots, so it needs the T, r and q the chain priced with.
    // The as-of instant is taken right after the chain resolves (the chain
    // stamps its own just after the vendor responds); the yield is the chain's
    // own, and the rate comes from the same function.
    // gex.ts checks the re-evaluation reproduces the chain's gammas and
    // refuses the level ('inputs_inconsistent') when it does not.
    const gex = computeGex(chain.calls, chain.puts, chain.underlyingPrice, {
      asOfMs: Date.now(),
      dividendYield: chain.dividendYield,
      riskFreeRate: getRiskFreeRateSync,
    })
    // Q-165 (DV-1): no flow direction label. The aggregate `flowLabel`
    // (BULLISH / BEARISH / NEUTRAL) is removed from the payload: the vendor
    // data carries no trade side and is delayed by at least 15 minutes.
    const flow = unusualFlow(chain.calls, chain.puts)

    return NextResponse.json(
      {
        symbol: chain.ticker,
        underlyingPrice: chain.underlyingPrice,
        expirationDates: chain.expirationDates,
        currentExpiry: chain.currentExpiry,
        calls: chain.calls,
        puts: chain.puts,
        sentiment: {
          // Q-165 (DV-4): null with a reason on a zero denominator (was 99).
          putCallVolumeRatio: pcRatio.volumeRatio,
          putCallVolumeRatioReason: pcRatio.volumeRatioReason,
          putCallOiRatio: pcRatio.oiRatio,
          putCallOiRatioReason: pcRatio.oiRatioReason,
          maxPain: mp,
        },
        gex,
        unusualFlow: flow,
        fetchedAt: new Date().toISOString(),
        // Phase 13 S2 (R3 C3.3 — OPRA compliance signal): yahoo-finance2 returns
        // delayed options quotes (free tier ≈ 15-20 min). Surface this so UI can
        // render an explicit "DELAYED" label and downstream callers can decide.
        dataProvenance: {
          provider: 'yahoo-finance2',
          delayedMinutes: 15,
          realtime: false,
        },
      },
      // No `stale-while-revalidate`: with it the CDN hands out a copy up to 15 minutes old as if it were
      // the answer, and the panel cannot tell a new one from that (Q-263). Without it a reader waits
      // about half a second longer when no copy is there.
      { headers: { 'Cache-Control': 's-maxage=300' } },
    )
  } catch (e) {
    console.error('[Options API]', symbol, e)
    // Phase 13 S2 fix (F4.8): sanitized error message in production.
    const details = sanitizeError(e)
    return NextResponse.json(
      { error: 'Failed to fetch options data', ...(details ? { details } : {}) },
      { status: 502 },
    )
  }
}
