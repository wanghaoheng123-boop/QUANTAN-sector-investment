/**
 * Q-210 — four Yahoo requests run at a time in one process. The callers' timeout only stops the
 * wait, so four requests that never got an answer blocked every other one for minutes. This runs
 * the real library; the network accepts requests and stays silent. The price is invented.
 */
import { afterEach, expect, it, vi } from 'vitest'
import YahooFinance from 'yahoo-finance2'
import { withRetry } from '@/lib/api/reliability'
import { yahooOptions } from '@/lib/data/yahooOptions'

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

// The library keeps its login for all clients, so the case without one comes first.
it.each([['the login itself', false], ['a price', true]])('requests without an answer give their place back: %s', async (_, loggedIn) => {
  vi.useFakeTimers()
  // The native timeout does not follow the fake clock.
  vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
    const c = new AbortController()
    setTimeout(() => c.abort(new DOMException('The operation timed out.', 'TimeoutError')), ms)
    return c.signal
  })
  let silent = false
  const sent: (string | null)[] = []
  const unanswered = new Set<string>()
  vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const { pathname } = new URL(String(input instanceof Request ? input.url : input))
    if (silent) unanswered.add(pathname)
    if (silent) return new Promise((_, reject) => init?.signal?.addEventListener('abort', () => reject(init.signal!.reason as Error)))
    if (pathname === '/v1/test/getcrumb') return Promise.resolve(new Response('test-crumb'))
    if (pathname === '/v7/finance/quote') sent.push(new Headers(init?.headers).get('cookie'))
    if (pathname === '/v7/finance/quote') return Promise.resolve(Response.json({ quoteResponse: { error: null, result: [{ symbol: 'TEST', regularMarketPrice: 123 }] } }))
    return Promise.resolve(new Response('<html></html>', { headers: { 'set-cookie': 'A3=test; Domain=.yahoo.com; Path=/; Max-Age=86400' } }))
  }))
  const yahoo = new YahooFinance(yahooOptions)
  const ask = () => withRetry(() => yahoo.quote('TEST', undefined, { validateResult: false }), { attempts: 1, timeoutMs: 7_000 })
  if (loggedIn) {
    await ask()
    expect(sent).toEqual([expect.stringContaining('A3=test')]) // the library's own settings still go out
  }

  silent = true
  const stuck = Promise.allSettled([ask(), ask(), ask(), ask()])
  await vi.advanceTimersByTimeAsync(7_000)
  expect((await stuck).map((r) => r.status)).toEqual(Array(4).fill('rejected'))

  expect(unanswered.has('/v7/finance/quote')).toBe(loggedIn)

  silent = false
  await vi.advanceTimersByTimeAsync(3_000) // ten seconds after they were sent
  const next = ask().catch(String)
  await vi.advanceTimersByTimeAsync(7_000)
  expect(await next).toMatchObject({ regularMarketPrice: 123 })
})
