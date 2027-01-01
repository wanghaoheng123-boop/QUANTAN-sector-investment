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

/** Q-251 — a request that Yahoo has not begun to answer (a login: has not finished answering) after this long is logged with its address, without the login code. */
export const YAHOO_SLOW_MS = 2_000

/**
 * Q-222 — the library keeps the text of a login answer with status 200 as the login code and sends
 * it with quotes, company figures and options until the process ends. The codes seen have 11
 * characters. A page, a sentence or a JSON object is a failed login: the next request tries again.
 */
async function refuseFalseLogin(answer: Response): Promise<Response> {
  const text = answer.ok ? await answer.clone().text() : ''
  return /[\s<{]/.test(text) || text.length > 64 ? new Response(null, { status: 502, statusText: 'the answer is no login code' }) : answer
}

export const yahooOptions = {
  fetch: async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const sent = Date.now()
    const { host, pathname } = new URL(input instanceof Request ? input.url : input)
    try {
      const answer = await fetch(input, { ...init, signal: AbortSignal.timeout(YAHOO_REQUEST_LIMIT_MS) })
      return pathname === '/v1/test/getcrumb' ? await refuseFalseLogin(answer) : answer
    } finally {
      const ms = Date.now() - sent
      if (ms >= YAHOO_SLOW_MS) {
        console.warn(JSON.stringify({ event: 'yahoo.slow_request', address: host + pathname, ms }))
      }
    }
  },
  suppressNotices: ['yahooSurvey' as const],
}
