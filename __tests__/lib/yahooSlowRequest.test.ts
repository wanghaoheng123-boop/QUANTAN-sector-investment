/** Q-251 — a slow Yahoo request leaves one line in the log: which address and how long, never the login code. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { YAHOO_SLOW_MS, yahooOptions } from '@/lib/data/yahooOptions'

const URL_WITH_CODE = 'https://query1.finance.yahoo.com/v7/finance/quote?symbols=TEST&crumb=secret'

beforeEach(() => { vi.useFakeTimers(); vi.spyOn(console, 'warn').mockImplementation(() => {}) })
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

async function ask(ms: number, end: () => Response) {
  vi.stubGlobal('fetch', () => new Promise((resolve, reject) => setTimeout(() => { try { resolve(end()) } catch (err) { reject(err) } }, ms)))
  const answer = yahooOptions.fetch(URL_WITH_CODE).then((r) => r.status, String)
  await vi.advanceTimersByTimeAsync(ms)
  return answer
}

it.each([
  ['answered', () => new Response('ok'), 200],
  ['failed', () => { throw new Error('gone') }, 'Error: gone'],
])('a slow request that %s is logged, and its result passed on', async (_, end, result) => {
  expect(await ask(YAHOO_SLOW_MS, end)).toBe(result)
  expect(vi.mocked(console.warn).mock.calls).toEqual([
    [JSON.stringify({ event: 'yahoo.slow_request', address: 'query1.finance.yahoo.com/v7/finance/quote', ms: YAHOO_SLOW_MS })],
  ])
})

it('a quick one leaves nothing', async () => {
  expect(await ask(YAHOO_SLOW_MS - 1, () => new Response('ok'))).toBe(200)
  expect(console.warn).not.toHaveBeenCalled()
})
