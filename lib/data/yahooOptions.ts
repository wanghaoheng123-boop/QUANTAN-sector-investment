/**
 * Q-210 — the options every yahoo-finance2 client in the app is built with; ESLint insists.
 *
 * The library runs four requests at a time per process and sets no time limit. withTimeout only
 * stops waiting: the request kept its place, so four silent ones blocked every Yahoo price of
 * that process, for up to five minutes. The signal ends the request itself, a login included.
 * Requests still in the queue take their turn, 10 s each at most, also when nobody waits for
 * them any more.
 */

/** As long as the most patient caller waits for one request (the fundamentals summary). */
export const YAHOO_REQUEST_LIMIT_MS = 10_000

/** Q-251 — a request that Yahoo has not begun to answer after this long is logged with its address, without the login code. */
export const YAHOO_SLOW_MS = 2_000

export const yahooOptions = {
  fetch: async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const sent = Date.now()
    try {
      return await fetch(input, { ...init, signal: AbortSignal.timeout(YAHOO_REQUEST_LIMIT_MS) })
    } finally {
      const ms = Date.now() - sent
      if (ms >= YAHOO_SLOW_MS) {
        const { host, pathname } = new URL(input instanceof Request ? input.url : input)
        console.warn(JSON.stringify({ event: 'yahoo.slow_request', address: host + pathname, ms }))
      }
    }
  },
  suppressNotices: ['yahooSurvey' as const],
}
