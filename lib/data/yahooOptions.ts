/**
 * Q-210 — the options every yahoo-finance2 client in the app is built with; ESLint insists.
 *
 * The library sets no time limit, and withTimeout only stops waiting: the request kept its place,
 * so four silent ones blocked every Yahoo price of that process, for up to five minutes. The
 * signal ends the request itself, a login included.
 *
 * Q-220 — the queue is ours, because the library's would not let a request go that nobody waits for.
 */

/**
 * The longest limit that a caller sets (the fundamentals summary), the time before its turn included.
 * Callers without a limit, such as the search and the news, fail after this time.
 */
export const YAHOO_REQUEST_LIMIT_MS = 10_000

/** A turn that comes later is of no use: the request would be sent and cut off. */
const LATEST_TURN_MS = YAHOO_REQUEST_LIMIT_MS - 500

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

/** Requests to Yahoo at a time, as many as the library allows by itself. All routes of a server process share this queue (measured on a build, 2027-01-02). */
const AT_A_TIME = 4
let running = 0
const waiting: (() => void)[] = []

/** Resolves when a place is free. Rejects, and leaves the queue, when it is too late for an answer. */
function turn(): Promise<void> {
  if (running < AT_A_TIME) {
    running++
    return Promise.resolve()
  }
  const tooLate = AbortSignal.timeout(LATEST_TURN_MS)
  return new Promise((go, refuse) => {
    const start = () => {
      tooLate.removeEventListener('abort', leave)
      go()
    }
    const leave = () => {
      waiting.splice(waiting.indexOf(start), 1)
      refuse(new Error(`no turn at Yahoo within ${LATEST_TURN_MS / 1000} s`))
    }
    waiting.push(start)
    tooLate.addEventListener('abort', leave)
  })
}

function nextTurn(): void {
  const start = waiting.shift()
  if (start) start()
  else running--
}

export const yahooOptions = {
  // The library passes every request on at once. It waits here.
  queue: { concurrency: Infinity },
  fetch: async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const { host, pathname } = new URL(input instanceof Request ? input.url : input)
    const signal = AbortSignal.timeout(YAHOO_REQUEST_LIMIT_MS)
    await turn()
    const sent = Date.now()
    try {
      const answer = await fetch(input, { ...init, signal })
      return pathname === '/v1/test/getcrumb' ? await refuseFalseLogin(answer) : answer
    } finally {
      const ms = Date.now() - sent
      if (ms >= YAHOO_SLOW_MS) {
        console.warn(JSON.stringify({ event: 'yahoo.slow_request', address: host + pathname, ms }))
      }
      nextTurn()
    }
  },
  suppressNotices: ['yahooSurvey' as const],
}
