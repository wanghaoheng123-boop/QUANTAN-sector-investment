/**
 * Multiplexed SSE streaming endpoint — one connection, many tickers.
 *
 * GET /api/stream?tickers=XLK,XLE,SPY,…
 *
 * WHY THIS EXISTS (2026-08-14)
 * ────────────────────────────
 * The dashboard subscribes to 13 symbols (11 GICS sector ETFs + SPY + QQQ).
 * With the per-ticker route (/api/stream/[ticker]) that meant 13 EventSource
 * connections, and two things went wrong:
 *
 *   1. Browsers cap simultaneous HTTP/1.1 connections at ~6 per origin, so
 *      only 6 of the 13 streams ever opened — the badge literally rendered
 *      "6/13 streams" and 7 sectors silently never went live.
 *   2. Every open stream pins its OWN serverless invocation for up to the
 *      300 s function ceiling. 13 streams × N users is 13× the concurrency
 *      bill for the same data.
 *
 * One multiplexed stream fixes both: 1 connection, 1 invocation, 1 batched
 * upstream quote call per poll tick instead of 13 separate ones.
 *
 * ADDITIVE — /api/stream/[ticker] is untouched and still serves the singular
 * consumers (app/sector/[slug], app/stock/[ticker] via hooks/useLiveQuote).
 *
 * Emits Server-Sent Events. The `quote` payload carries `ticker`, which lets a
 * client demultiplex. Open or closed is New York's clock here, sent as
 * `market_state`; the singular route sends each security's own market instead:
 *   - "quote"        one event PER TICKER per poll tick
 *   - "market_state" ONE aggregated open/closed state (initial + transitions)
 *   - "heartbeat"    every 30 s (keep-alive)
 *   - "closing_soon" / "close" — timed from lib/api/streamBudget.ts
 *   - "degraded"     when a whole batch fetch fails
 *
 * Vercel compatible: uses ReadableStream (Web Streams API), no Node streams.
 */

import { isMarketOpen } from '@/lib/api/marketHours'
import { applyRateLimit } from '@/lib/api/rateLimit'
import { fetchYahooQuotes } from '@/lib/data/yahooQuotes'
import { withRetry } from '@/lib/api/reliability'
import { STREAM_AUTO_CLOSE_MS, STREAM_CLOSE_WARN_LEAD_MS } from '@/lib/api/streamBudget'
import { parseTickerParam } from '@/lib/api/streamTickers'

/**
 * Vercel function timeout for this route, in SECONDS (Next.js route segment
 * config). Same budget and the same hard-won constraint as the singular
 * route — see lib/api/streamBudget.ts for the incident write-up.
 *
 * MUST BE A LITERAL. Next.js reads route segment config by STATIC ANALYSIS at
 * build time, so `= STREAM_MAX_DURATION_S` fails the build with
 * `Unknown identifier "STREAM_MAX_DURATION_S" at "maxDuration"` — a failure
 * neither tsc nor vitest can catch. __tests__/api/streamMultiplex.test.ts
 * asserts this export equals the SSOT so the two can never diverge.
 */
export const maxDuration = 300

// NOTE: `maxDuration` and the HTTP method handlers are the ONLY things this
// file may export. Next.js type-checks the route's export surface at build
// time and rejects anything else ("X is not a valid Route export field") —
// which is why the ticker cap and the parser live in
// lib/api/streamTickers.ts. tsc and vitest both pass with the extra exports
// in place; only the Next build catches it.

const QUOTE_INTERVAL_MS = 15_000     // 15 s
const HEARTBEAT_INTERVAL_MS = 30_000 // 30 s

interface QuoteEvent {
  ticker: string
  price: number
  currency: string | null
  /** Q-145: null when Yahoo supplied none — never a measured 0. */
  change: number | null
  changePct: number | null
  volume?: number
  marketOpen: boolean
  timestamp: string
  /**
   * The VENDOR's last-trade time, not ours (Q-101, 2026-09-13).
   *
   * `timestamp` above is when this server emitted the event, and it was the
   * only time field on this contract. Three surfaces wrote it into their
   * `quoteTime` state and rendered it as the quote's age, so on 2026-09-13 — a
   * Sunday — /stock/AAPL displayed Friday's closing price labelled "live",
   * beside its own CLOSED badge. `q.regularMarketTime` was on the same
   * yahoo-finance2 object the whole time and was discarded.
   *
   * null when the vendor gives no stamp. Consumers must render that as unknown
   * and must NOT fall back to `timestamp` — substituting our clock for the
   * vendor's is the defect, not the fix.
   */
  quoteTime: string | null
}

/**
 * ONE batched upstream call for the whole subscription.
 *
 * Never throws: a rejected promise inside the setInterval callback below
 * would surface as an unhandled rejection (the interval callback is async and
 * nothing awaits it), so a failure is logged and is null; an empty batch means that
 * Yahoo answered and has no price.
 */
async function fetchQuotes(symbols: readonly string[]): Promise<QuoteEvent[] | null> {
  try {
    const quotes = await withRetry(
      () => fetchYahooQuotes(symbols),
      { attempts: 2, timeoutMs: 7000, retryLabel: 'stream quote batch' },
    )
    const marketOpen = isMarketOpen()
    const timestamp = new Date().toISOString()
    return [...quotes.values()].map((q) => ({
      ticker: q.ticker,
      price: q.price,
      currency: q.currency,
      change: q.change,
      changePct: q.changePct,
      volume: q.volume ?? undefined,
      marketOpen,
      timestamp,
      quoteTime: q.quoteTime,
    }))
  } catch (err) {
    // Mirrors the singular route's diagnostic: a silent catch left operators
    // with no signal when stream quotes started failing (Phase 13 S2).
    console.warn('[stream:multi] batch quote fetch failed for', symbols.join(','), err)
    return null
  }
}

function sseMessage(event: string, data: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`
}

function jsonError(error: string, message: string): Response {
  return new Response(
    JSON.stringify({ error, message }),
    { status: 400, headers: { 'Content-Type': 'application/json' } },
  )
}

export async function GET(req: Request): Promise<Response> {
  // Validate BEFORE the rate limit (same ordering rationale as the singular
  // route): invalid-ticker probes return 400 without consuming a token from
  // the IP's bucket.
  const parsed = parseTickerParam(new URL(req.url).searchParams.get('tickers'))
  if (!parsed.ok) return jsonError(parsed.error, parsed.message)
  const symbols = parsed.symbols

  // SSE connections are expensive (long-lived, one serverless slot each).
  // Own bucket, separate from the singular route, so a dashboard reconnect
  // storm can't lock a user out of the per-ticker stock pages.
  const rateLimitResponse = await applyRateLimit(req, 'stream-multi', { maxRequests: 10, windowSeconds: 60 })
  if (rateLimitResponse) return rateLimitResponse

  // Aborted when the client drops the HTTP connection.
  const clientSignal = req.signal

  const stream = new ReadableStream({
    async start(controller) {
      const encode = (s: string) => new TextEncoder().encode(s)

      let quoteTimer: ReturnType<typeof setInterval> | null = null
      let heartbeatTimer: ReturnType<typeof setInterval> | null = null
      let autoCloseTimer: ReturnType<typeof setTimeout> | null = null
      let closeWarnTimer: ReturnType<typeof setTimeout> | null = null
      let closed = false

      function close() {
        if (closed) return
        closed = true
        if (quoteTimer) { clearInterval(quoteTimer); quoteTimer = null }
        if (heartbeatTimer) { clearInterval(heartbeatTimer); heartbeatTimer = null }
        if (autoCloseTimer) { clearTimeout(autoCloseTimer); autoCloseTimer = null }
        if (closeWarnTimer) { clearTimeout(closeWarnTimer); closeWarnTimer = null }
        try { controller.close() } catch { /* already closed */ }
      }

      /** Enqueue; returns false (and tears down) if the client is gone. */
      function emit(event: string, data: unknown): boolean {
        if (closed) return false
        try {
          controller.enqueue(encode(sseMessage(event, data)))
          return true
        } catch {
          close()
          return false
        }
      }

      // Stop all timers when the client disconnects. Without this the
      // interval callbacks keep running against a dead controller.
      if (clientSignal) {
        clientSignal.addEventListener('abort', () => close(), { once: true })
      }

      // Initial batch, emitted UNCONDITIONALLY — exactly like the singular
      // route. Outside market hours the client still needs the last close to
      // render, and the poll below is what's gated on market hours.
      const initial = await fetchQuotes(symbols)
      if (closed) return
      let answered = initial !== null
      let misses = initial?.length ? 0 : 2 // below, a first batch without a price is reported at once
      if (initial?.length) {
        for (const q of initial) {
          if (!emit('quote', q)) return
        }
      } else {
        if (!emit('degraded', {
          code: 'initial_quote_unavailable',
          message: 'Initial quote fetch failed, continuing heartbeat stream.',
          timestamp: new Date().toISOString(),
        })) return
      }

      // ONE aggregated market_state for the whole subscription, emitted once up
      // front and then only on transition.
      let lastMarketOpen = isMarketOpen()
      if (!emit('market_state', { open: lastMarketOpen, timestamp: new Date().toISOString() })) return

      // The quote timer is ALWAYS armed and the market-hours check lives
      // INSIDE it — a client connecting pre-market (09:25 ET) must start
      // receiving quotes when the bell rings, not stay dead for the whole
      // connection (Phase 13 S2 regression on the singular route).
      quoteTimer = setInterval(async () => {
        if (closed) return
        const open = isMarketOpen()
        if (open !== lastMarketOpen) {
          lastMarketOpen = open
          if (!emit('market_state', { open, timestamp: new Date().toISOString() })) return
        }
        // Outside market hours one answer is enough, but it has to come.
        if (!open && answered) return
        const batch = await fetchQuotes(symbols)
        if (closed) return
        answered = batch !== null
        misses = batch?.length ? 0 : misses + 1
        for (const q of batch ?? []) {
          if (!emit('quote', q)) return
        }
        // One miss is a blip. After two, the prices on screen no longer follow the market.
        if (misses === 2) emit('degraded', {
          code: 'quote_unavailable',
          message: 'The last two price updates failed.',
          timestamp: new Date().toISOString(),
        })
      }, QUOTE_INTERVAL_MS)

      heartbeatTimer = setInterval(() => {
        emit('heartbeat', { ts: new Date().toISOString() })
      }, HEARTBEAT_INTERVAL_MS)

      // Server-initiated soft close with pre-close warning, timed from the
      // streamBudget SSOT. The close timer is CHAINED INSIDE the warn handler
      // so warn-then-close ordering is guaranteed structurally rather than by
      // wall-clock comparison (P15-NEW-7: under clock skew two independently
      // armed timers could fire out of order).
      closeWarnTimer = setTimeout(() => {
        if (closed) return
        emit('closing_soon', {
          message: 'Stream will auto-close shortly. Reconnect to continue.',
          reconnectInMs: STREAM_CLOSE_WARN_LEAD_MS,
          timestamp: new Date().toISOString(),
        })
        autoCloseTimer = setTimeout(() => {
          if (closed) return
          emit('close', {
            reason: 'auto_close_max_duration',
            timestamp: new Date().toISOString(),
          })
          close()
        }, STREAM_CLOSE_WARN_LEAD_MS)
      }, STREAM_AUTO_CLOSE_MS - STREAM_CLOSE_WARN_LEAD_MS)
    },
  })

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      'Connection': 'keep-alive',
      'X-Accel-Buffering': 'no',  // Disable nginx buffering
    },
  })
}
