/**
 * Q-202 — on a US holiday the streams send one price and say the market is closed.
 * They took Christmas Day for a session: "LIVE" on the landing page, and a request every 15 s.
 * Prices are invented.
 */
import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { quoteMock } = vi.hoisted(() => ({ quoteMock: vi.fn() }))
vi.mock('yahoo-finance2', () => ({ default: class { quote = quoteMock; quoteSummary = async () => ({}) } }))

let abort: AbortController
let ip = 0
const request = (path: string) => new NextRequest(`http://localhost${path}`, { headers: { 'x-real-ip': `10.20.2.${++ip}` }, signal: abort.signal })
const ROUTES = {
  'the multiplex stream': async () => (await import('@/app/api/stream/route')).GET(request('/api/stream?tickers=XLK')),
  'the single stream': async () => (await import('@/app/api/stream/[ticker]/route')).GET(request('/api/stream/XLK'), { params: Promise.resolve({ ticker: 'XLK' }) }),
}

beforeEach(() => { abort = new AbortController(); vi.useFakeTimers(); quoteMock.mockReset() })
afterEach(() => { abort.abort(); vi.useRealTimers() })

describe.each(Object.entries(ROUTES))('%s', (_name, connect) => {
  it.each([
    ['on Christmas Day', '2026-12-25T15:30:00Z', 'CLOSED', false, 1],
    ['after the early close on Christmas Eve', '2026-12-24T19:30:00Z', 'POST', false, 1],
    ['(control) on a trading day', '2026-12-23T15:30:00Z', 'REGULAR', true, 4],
  ])('%s', async (_when, now, marketState, open, sent) => {
    vi.setSystemTime(new Date(now))
    const row = {
      symbol: 'XLK', market: 'us_market', exchangeTimezoneName: 'America/New_York', marketState,
      regularMarketPrice: 500, regularMarketTime: new Date('2026-12-23T15:30:00Z'),
    }
    quoteMock.mockImplementation(async (asked) => (Array.isArray(asked) ? [row] : row)) // as Yahoo's client does
    const quotes: { marketOpen: boolean }[] = []
    const reader = (await connect()).body!.getReader()
    void (async () => {
      for (let r = await reader.read(); !r.done; r = await reader.read()) {
        for (const event of new TextDecoder().decode(r.value).split('\n\n')) {
          if (event.startsWith('event: quote\n')) quotes.push(JSON.parse(event.slice(event.indexOf('data: ') + 6)))
        }
      }
    })()
    await vi.advanceTimersByTimeAsync(46_000)
    expect(quotes.map((q) => q.marketOpen)).toEqual(Array(sent).fill(open))
  })
})
