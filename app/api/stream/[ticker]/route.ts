/**
 * SSE streaming endpoint — real-time price updates for one security.
 *
 * GET /api/stream/:ticker
 *
 * Emits Server-Sent Events:
 *   - "quote"  on connecting, then every 15 s while a new price can come and
 *     once a minute otherwise (Q-198, `priceExpected`). It carries the state of
 *     the security's own market.
 *   - "degraded" when the first quote, or two in a row, could not be fetched
 *   - "heartbeat" every 30 s (keep-alive)
 *   - "closing_soon" / "close" — timed from lib/api/streamBudget.ts
 *
 * Vercel compatible: uses ReadableStream (Web Streams API), no Node.js streams.
 */

import { normalizeTicker } from '@/lib/api/sanitize'
import { isMarketOpen } from '@/lib/api/marketHours'
import type { QuoteMarket } from '@/lib/data/freshness'
import { applyRateLimit } from '@/lib/api/rateLimit'
import { fetchYahooQuotes } from '@/lib/data/yahooQuotes'
import { withRetry } from '@/lib/api/reliability'
import { STREAM_AUTO_CLOSE_MS, STREAM_CLOSE_WARN_LEAD_MS } from '@/lib/api/streamBudget'

/**
 * Vercel function timeout for this route, in SECONDS (Next.js route segment
 * config). Declared EXPLICITLY rather than inheriting the platform default —
 * see lib/api/streamBudget.ts for the incident that motivated this (the soft
 * close was scheduled ~3.5 min AFTER the function was killed, making the whole
 * graceful-close path dead code in production).
 *
 * MUST BE A LITERAL. Next.js reads route segment config by STATIC ANALYSIS at
 * build time, so `= STREAM_MAX_DURATION_S` fails the build with
 * `Unknown identifier "STREAM_MAX_DURATION_S" at "maxDuration"`. Note that
 * neither tsc nor vitest can catch that — only the Next/Vercel build does.
 *
 * The literal is therefore duplicated from the SSOT, and
 * __tests__/api/streamTimeout.test.ts asserts this export equals
 * STREAM_MAX_DURATION_S so the two can never silently diverge.
 */
export const maxDuration = 300

const QUOTE_INTERVAL_MS = 15_000     // 15 s
const QUIET_TICKS = 4                // once a minute while no new price is expected
const HEARTBEAT_INTERVAL_MS = 30_000 // 30 s

interface QuoteEvent extends QuoteMarket {
  ticker: string
  price: number
  currency: string | null
  /** Q-145: null when Yahoo supplied none — never a measured 0. */
  change: number | null
  changePct: number | null
  volume?: number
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

/** `answered` tells "Yahoo has no price for it" from "we got no answer we can read". */
async function fetchQuote(symbol: string): Promise<{ quote: QuoteEvent | null; answered: boolean }> {
  try {
    const quotes = await withRetry(
      () => fetchYahooQuotes([symbol]),
      { attempts: 2, timeoutMs: 6000, retryLabel: 'stream quote' }
    )
    const q = quotes.get(symbol)
    if (!q) return { quote: null, answered: true }
    const quote = {
      ticker: q.ticker,
      price: q.price,
      currency: q.currency,
      change: q.change,
      changePct: q.changePct,
      volume: q.volume ?? undefined,
      // Yahoo can still say open after the bell: for an index, or in the seconds before the next batch.
      marketOpen: q.marketOpen && (q.calendar !== 'us-equity' || isMarketOpen()),
      calendar: q.calendar,
      timeZone: q.timeZone,
      timestamp: new Date().toISOString(),
      quoteTime: q.quoteTime,
    }
    return { quote, answered: true }
  } catch (err) {
    // Phase 13 S2 fix: previously a silent catch — operators had no diagnostic
    // when stream quotes started failing.
    console.warn('[stream] quote fetch failed for', symbol, err)
    return { quote: null, answered: false }
  }
}

/**
 * A new price can come at any moment. "Closed" alone does not rule that out: on
 * 2026-12-23 Yahoo called Sydney closed at 05:12 UTC, and its prices, 20 minutes
 * late there, went on until 05:35, the closing auction among them.
 */
const TAIL_MS = 60 * 60_000
function priceExpected({ marketOpen, calendar, quoteTime }: QuoteEvent): boolean {
  return marketOpen === true
    || (calendar === 'us-equity' && isMarketOpen())
    || (quoteTime !== null && Date.now() - Date.parse(quoteTime) < TAIL_MS)
}

function sseMessage(event: string, data: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`
}

export async function GET(
  req: Request,
  { params }: { params: Promise<{ ticker: string }> }
): Promise<Response> {
  // Fix (api-resilience): validate ticker BEFORE applying the rate limit so
  // invalid-ticker probes (e.g. port-scanner noise, path-traversal attempts)
  // return 400 without consuming a token from the IP's bucket.
  const { ticker: tickerParam } = await params
  // Phase 13 S2 fix (F4.10 + F7.3): canonical normalizer with strict char
  // whitelist — was using yahooSymbolFromParam (only handled VIX).
  const symbol = normalizeTicker(tickerParam)
  if (!symbol) {
    return new Response(
      JSON.stringify({ error: 'Invalid ticker symbol' }),
      { status: 400, headers: { 'Content-Type': 'application/json' } },
    )
  }

  // Phase 13 S2: rate-limit SSE — connections are expensive (long-lived,
  // each consumes a serverless slot). Tighter than POST routes.
  // Applied after ticker validation so invalid probes don't drain the bucket.
  const rateLimitResponse = await applyRateLimit(req, 'stream', { maxRequests: 10, windowSeconds: 60 })
  if (rateLimitResponse) return rateLimitResponse

  // Capture the request's AbortSignal so we can clean up when the client disconnects.
  // `req.signal` is aborted when the HTTP connection is dropped by the client.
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

      // Stop all timers when the client disconnects (request AbortSignal).
      // Without this, setInterval callbacks keep running after the client drops.
      if (clientSignal) {
        clientSignal.addEventListener('abort', () => close(), { once: true })
      }

      // Emit initial quote immediately
      const initial = await fetchQuote(symbol)
      if (closed) return
      if (initial.quote) {
        try {
          controller.enqueue(encode(sseMessage('quote', initial.quote)))
        } catch {
          close()
          return
        }
      } else {
        try {
          controller.enqueue(encode(sseMessage('degraded', {
            code: 'initial_quote_unavailable',
            message: 'Initial quote fetch failed, continuing heartbeat stream.',
            timestamp: new Date().toISOString(),
          })))
        } catch {
          close()
          return
        }
      }

      // Always armed: a client that connects before the bell must get prices
      // from the bell on.
      let { quote: last, answered } = initial
      let misses = last ? 0 : 1
      let empty = answered ? misses : 0
      let ticks = 0
      quoteTimer = setInterval(async () => {
        ticks += 1
        // A failed request says nothing about the symbol, so it is asked again at the next
        // tick. A symbol Yahoo has no price for is asked ever more slowly.
        const wait = !answered ? 1 : !last ? Math.min(empty, QUIET_TICKS) : priceExpected(last) ? 1 : QUIET_TICKS
        if (closed || ticks < wait) return
        ticks = 0
        const next = await fetchQuote(symbol)
        if (closed) return
        const q = next.quote
        last = q ?? last
        answered = next.answered
        misses = q ? 0 : misses + 1
        if (answered && !q) empty += 1
        // One miss is a blip. After two, the price on screen no longer follows the market.
        if (!q && misses !== 2) return
        try {
          controller.enqueue(encode(q ? sseMessage('quote', q) : sseMessage('degraded', {
            code: 'quote_unavailable',
            message: 'The last two price updates failed.',
            timestamp: new Date().toISOString(),
          })))
        } catch { close() }
      }, QUOTE_INTERVAL_MS)

      // Heartbeat to keep connection alive
      heartbeatTimer = setInterval(() => {
        if (closed) return
        try {
          controller.enqueue(encode(sseMessage('heartbeat', { ts: new Date().toISOString() })))
        } catch {
          close()
        }
      }, HEARTBEAT_INTERVAL_MS)

      // R4-C-3 (Phase 14 S1): server-initiated soft close with pre-close warning.
      //
      // Previously, a single hard close raced against the Vercel function
      // timeout — whichever fired first, the client saw an abrupt drop with no
      // chance to reconnect cleanly. Now:
      //   • At T - 30 s, emit `closing_soon` so the UI can pre-warm a reconnect.
      //   • At T, emit `close` then controller.close().
      // T is derived from `maxDuration` (see the top of this file), so the whole
      // sequence completes a full warn-lead inside the platform ceiling.
      //
      // P15-NEW-7 (Phase 15, 2026-05-23): unify the two chained setTimeouts
      // into a single warn-then-close timer. Prior code armed `closeWarnTimer`
      // and `autoCloseTimer` independently — under clock skew (NTP adjust,
      // system suspend resume, container migration) the autoclose could fire
      // BEFORE the warn, so a client never saw `closing_soon` and reconnected
      // late. With a single sequence, the warn-then-close ordering is
      // guaranteed by structured-construction, not by wall-clock comparison.
      closeWarnTimer = setTimeout(() => {
        if (closed) return
        try {
          controller.enqueue(encode(sseMessage('closing_soon', {
            message: 'Stream will auto-close shortly. Reconnect to continue.',
            reconnectInMs: STREAM_CLOSE_WARN_LEAD_MS,
            timestamp: new Date().toISOString(),
          })))
        } catch { /* client already gone; close() will handle it */ }
        // Inner timer — chained inside the warn handler so the order is
        // structurally guaranteed: closing_soon emit → wait warn-lead →
        // close emit + close(). Reassigning `autoCloseTimer` keeps the
        // `close()` cleanup loop unchanged.
        autoCloseTimer = setTimeout(() => {
          if (closed) return
          try {
            controller.enqueue(encode(sseMessage('close', {
              reason: 'auto_close_max_duration',
              timestamp: new Date().toISOString(),
            })))
          } catch { /* ignore */ }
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
