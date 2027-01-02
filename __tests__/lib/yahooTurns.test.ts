/**
 * Q-220 — four Yahoo requests run at a time in one process, and the others wait for a turn. The
 * limit of 10 s began with the turn, so after an outage the whole queue was still sent, one after
 * the other, though nobody waited for it any more. Simulated with the 13 silent charts of the
 * moving-average board: 10 of 24 price requests failed in two minutes. The price is invented.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import YahooFinance from 'yahoo-finance2'
import { withRetry } from '@/lib/api/reliability'
import { getAllSectorBriefs } from '@/lib/briefs/sectorBrief'
import { YAHOO_REQUEST_LIMIT_MS, YAHOO_SLOW_MS, yahooOptions } from '@/lib/data/yahooOptions'
import { fetchAnnualStatements } from '@/lib/data/yahooStatements'
import { SECTORS } from '@/lib/sectors'

const QUOTE = { quoteResponse: { error: null, result: [{ symbol: 'TEST', regularMarketPrice: 123 }] } }
let sent: { path: string; answer: (answer?: Response) => void }[] = []
let silent: RegExp | null = null

beforeEach(() => {
  vi.useFakeTimers()
  // The native timeout does not follow the fake clock.
  vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
    const c = new AbortController()
    setTimeout(() => c.abort(new DOMException('The operation timed out.', 'TimeoutError')), ms)
    return c.signal
  })
  vi.stubGlobal('fetch', (input: string | URL, init: RequestInit) => new Promise<Response>((resolve, reject) => {
    const { pathname: path } = new URL(input)
    sent.push({ path, answer: (answer = new Response('{}')) => resolve(answer) })
    init.signal!.addEventListener('abort', () => reject(init.signal!.reason as Error))
    if (silent === null || silent.test(path)) return
    if (path === '/v1/test/getcrumb') resolve(new Response('test-crumb'))
    else if (path === '/v7/finance/quote') setTimeout(() => resolve(Response.json(QUOTE)), 200)
    else resolve(new Response('<html></html>', { headers: { 'set-cookie': 'A3=test; Domain=.yahoo.com; Path=/; Max-Age=86400' } }))
  }))
})
// Nothing may be left running: the queue is one for the whole process.
afterEach(async () => {
  await vi.advanceTimersByTimeAsync(60_000)
  sent = []
  silent = null
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const ask = (path: string) => yahooOptions.fetch(`https://query2.finance.yahoo.com/${path}`).then(() => `${path} ok`, () => `${path} failed`)
const paths = () => sent.map(({ path }) => path.slice(1))

it('four at a time, the others in the order in which they came', async () => {
  const all = Promise.all(['a', 'b', 'c', 'd', 'e', 'f', 'g'].map(ask))
  await vi.advanceTimersByTimeAsync(0)
  expect(paths()).toEqual(['a', 'b', 'c', 'd'])
  sent[2].answer()
  await vi.advanceTimersByTimeAsync(0)
  expect(paths()).toEqual(['a', 'b', 'c', 'd', 'e'])
  sent[0].answer()
  sent[1].answer()
  await vi.advanceTimersByTimeAsync(0)
  expect(paths()).toEqual(['a', 'b', 'c', 'd', 'e', 'f', 'g'])
  for (const { answer } of sent) answer()
  expect(await all).toEqual(['a ok', 'b ok', 'c ok', 'd ok', 'e ok', 'f ok', 'g ok'])

  // All places are free again, and there are still four.
  void Promise.all(['1', '2', '3', '4', '5'].map(ask))
  await vi.advanceTimersByTimeAsync(0)
  expect(paths().slice(7)).toEqual(['1', '2', '3', '4'])
})

it('a request whose time is over, or nearly, is never sent', async () => {
  const first = Promise.all(['a', 'b', 'c', 'd', 'e'].map(ask))
  await vi.advanceTimersByTimeAsync(400) // the pause of withRetry spreads second attempts like this
  const all = Promise.all([first, ask('f')]).then((ended) => ended.flat())
  await vi.advanceTimersByTimeAsync(YAHOO_REQUEST_LIMIT_MS - 1000)
  const late = ask('late')
  await vi.advanceTimersByTimeAsync(600)
  expect(await all).toEqual(['a failed', 'b failed', 'c failed', 'd failed', 'e failed', 'f failed'])
  expect(paths()).toEqual(['a', 'b', 'c', 'd', 'late'])
  sent[4].answer()
  expect(await late).toBe('late ok')
  // Four places again, not fewer and not more.
  void Promise.all(['1', '2', '3', '4', '5'].map(ask))
  await vi.advanceTimersByTimeAsync(0)
  expect(paths().slice(5)).toEqual(['1', '2', '3', '4'])
})

it('the time before the turn counts for the limit, and not for the log of slow answers', async () => {
  const warned = vi.spyOn(console, 'warn').mockImplementation(() => {})
  void Promise.all(['a', 'b', 'c', 'd'].map(ask))
  const late = ask('late')
  await vi.advanceTimersByTimeAsync(YAHOO_SLOW_MS + 4000)
  for (const { answer } of sent) answer()
  await vi.advanceTimersByTimeAsync(YAHOO_SLOW_MS - 1)
  sent[4].answer()
  expect(await late).toBe('late ok')
  expect(warned.mock.calls.map(([line]) => JSON.parse(line as string).address as string)).toEqual(['a', 'b', 'c', 'd'].map((path) => `query2.finance.yahoo.com/${path}`))

  void Promise.all(['a', 'b', 'c', 'd'].map(ask))
  const last = ask('last')
  await vi.advanceTimersByTimeAsync(6000)
  for (const { answer } of sent) answer()
  await vi.advanceTimersByTimeAsync(YAHOO_REQUEST_LIMIT_MS - 6000)
  expect(await last).toBe('last failed')
})

it('prices keep coming while 13 charts get no answer', async () => {
  silent = /^\/v8\//
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const yahoo = new YahooFinance(yahooOptions)
  const price = () => withRetry(() => yahoo.quote('TEST', undefined, { validateResult: false }), { attempts: 2, timeoutMs: 7_000 }).then(() => 'ok', () => 'failed')
  const first = price()
  await vi.advanceTimersByTimeAsync(1_000)
  expect(await first).toBe('ok')

  for (let i = 0; i < 13; i++) void withRetry(() => yahoo.chart(`C${i}`, { period1: '2026-01-01' }, { validateResult: false }), { attempts: 2, timeoutMs: 9_000 }).catch(() => {})
  const prices: Promise<string>[] = []
  for (let second = 0; second < 60; second += 5) {
    prices.push(price())
    await vi.advanceTimersByTimeAsync(5_000)
  }
  await vi.advanceTimersByTimeAsync(20_000)
  expect(await Promise.all(prices)).toEqual(Array(12).fill('ok'))
})

it('a login keeps its place until its code is read', async () => {
  const login = ask('v1/test/getcrumb')
  void Promise.all(['a', 'b', 'c', 'd'].map(ask))
  let code!: ReadableStreamDefaultController<Uint8Array>
  await vi.advanceTimersByTimeAsync(0)
  sent[0].answer(new Response(new ReadableStream({ start: (c) => { code = c } })))
  await vi.advanceTimersByTimeAsync(100)
  expect(paths()).toEqual(['v1/test/getcrumb', 'a', 'b', 'c'])
  code.enqueue(new TextEncoder().encode('test-crumb'))
  code.close()
  await vi.advanceTimersByTimeAsync(1)
  expect(await login).toBe('v1/test/getcrumb ok')
  expect(paths()).toEqual(['v1/test/getcrumb', 'a', 'b', 'c', 'd'])
})

it('a wrong address costs no place', async () => {
  for (let i = 0; i < 5; i++) await expect(yahooOptions.fetch('no address')).rejects.toThrow()
  void Promise.all(['a', 'b', 'c', 'd', 'e'].map(ask))
  await vi.advanceTimersByTimeAsync(0)
  expect(paths()).toEqual(['a', 'b', 'c', 'd'])
})

// It calls our fetch and not the library, so it stood in no queue before.
it('the annual statements wait for their turn too', async () => {
  void Promise.all(['a', 'b', 'c', 'd'].map(ask))
  void fetchAnnualStatements('TEST').catch(() => {})
  await vi.advanceTimersByTimeAsync(0)
  expect(paths()).toEqual(['a', 'b', 'c', 'd'])
  sent[0].answer()
  await vi.advanceTimersByTimeAsync(1)
  expect(paths().slice(4)).toEqual([expect.stringContaining('fundamentals-timeseries')])
})

// Q-313 — at 2.5 s a request, 11 charts ahead of the prices would have left every brief without a price.
it('the briefs ask for the payouts after the prices, and not at all without them', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  let answer = (_rows: unknown[]) => {}
  const chart = vi.fn(async () => ({ quotes: [], meta: undefined, dividends: [] }))
  const rest = { chart, search: async () => ({ news: [] }) }
  const all = getAllSectorBriefs({ ...rest, quotes: () => new Promise((resolve) => { answer = resolve }) })
  await vi.advanceTimersByTimeAsync(100)
  expect(chart).not.toHaveBeenCalled()
  answer([])
  await all
  expect(chart.mock.calls).toEqual(SECTORS.map(({ etf }) => [etf]))
  await getAllSectorBriefs({ ...rest, quotes: async () => { throw new Error('no answer') } })
  expect(chart).toHaveBeenCalledTimes(SECTORS.length)
})

it('all briefs together ask for their prices once', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const asked: string[][] = []
  const quotes = async (symbols: string[]) => { asked.push(symbols); return symbols.map((symbol) => ({ symbol, regularMarketPrice: 123 })) }
  const { briefs } = await getAllSectorBriefs({ quotes, chart: async () => ({ quotes: [], meta: undefined, dividends: [] }), search: async () => ({ news: [] }) })
  expect(asked).toHaveLength(1)
  expect(asked[0]).toHaveLength(SECTORS.length * 6)
  expect(briefs.map(({ price, holdings }) => [price, holdings.length])).toEqual(SECTORS.map(() => [123, 5]))
})
