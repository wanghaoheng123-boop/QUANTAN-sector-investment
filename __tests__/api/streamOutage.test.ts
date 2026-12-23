/**
 * Q-209 — /api/stream says when Yahoo stops answering. It said so only for the first batch, so
 * the landing page kept LIVE through a whole outage. Prices are invented.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const { quoteMock } = vi.hoisted(() => ({ quoteMock: vi.fn() }))
vi.mock('yahoo-finance2', () => ({ default: class { quote = quoteMock } }))

const answer = () => Promise.resolve([{
  symbol: 'XLK', market: 'us_market', exchangeTimezoneName: 'America/New_York', marketState: 'REGULAR',
  regularMarketPrice: 500, regularMarketTime: new Date(),
}])
const failure = () => Promise.reject(new Error('Too Many Requests'))
const OPEN = '2026-12-23T15:30:00Z'
const SHUT = '2026-12-23T03:30:00Z'

let abort: AbortController
let ip = 0
/** Connects at `at` and returns the names of the quote and degraded events, as they come. */
async function connect(at: string) {
  vi.setSystemTime(new Date(at))
  const { GET } = await import('@/app/api/stream/route')
  const res = await GET(new Request('http://localhost/api/stream?tickers=XLK', { headers: { 'x-real-ip': `10.20.9.${++ip}` }, signal: abort.signal }))
  const events: string[] = []
  const reader = res.body!.getReader()
  void (async () => {
    for (let r = await reader.read(); !r.done; r = await reader.read()) {
      const name = /^event: (quote|degraded)\n/.exec(new TextDecoder().decode(r.value))?.[1]
      if (name) events.push(name)
    }
  })()
  await vi.advanceTimersByTimeAsync(2_000) // the first batch, a retry included
  return events
}

beforeEach(() => { abort = new AbortController(); vi.useFakeTimers(); quoteMock.mockReset(); vi.spyOn(console, 'warn').mockImplementation(() => {}) })
afterEach(() => { abort.abort(); vi.useRealTimers(); vi.restoreAllMocks() })

it('two failed updates in a row are reported once, and the next price ends it', async () => {
  quoteMock.mockImplementation(answer)
  const events = await connect(OPEN)
  quoteMock.mockImplementation(failure)
  await vi.advanceTimersByTimeAsync(15_000)
  expect(events).toEqual(['quote'])
  await vi.advanceTimersByTimeAsync(16_000)
  expect(events).toEqual(['quote', 'degraded'])
  await vi.advanceTimersByTimeAsync(60_000)
  expect(events).toEqual(['quote', 'degraded'])
  quoteMock.mockImplementation(answer)
  await vi.advanceTimersByTimeAsync(15_000)
  expect(events).toEqual(['quote', 'degraded', 'quote'])
})

it('one failed update is no outage', async () => {
  quoteMock.mockImplementation(answer)
  const events = await connect(OPEN)
  for (const next of [failure, answer, failure, answer]) {
    quoteMock.mockImplementation(next)
    await vi.advanceTimersByTimeAsync(15_000)
  }
  expect(events).toEqual(['quote', 'quote', 'quote'])
})

it('in a closed market a first request that failed is asked again, and an answered one is not', async () => {
  quoteMock.mockImplementation(failure)
  const events = await connect(SHUT)
  await vi.advanceTimersByTimeAsync(60_000)
  expect(events).toEqual(['degraded'])
  quoteMock.mockImplementation(answer)
  await vi.advanceTimersByTimeAsync(60_000)
  expect(events).toEqual(['degraded', 'quote'])
})
