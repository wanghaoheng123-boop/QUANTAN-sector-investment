/**
 * Q-198 — /api/stream/[ticker] follows the security's own market, not New York's.
 * The states are the ones Yahoo sent on 2026-12-23; every price is invented.
 */
import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { quoteMock } = vi.hoisted(() => ({ quoteMock: vi.fn() }))
vi.mock('yahoo-finance2', () => ({ default: class { quote = quoteMock; quoteSummary = async () => ({}) } }))

const TOKYO = { symbol: '7203.T', market: 'jp_market', exchangeTimezoneName: 'Asia/Tokyo' }
const APPLE = { symbol: 'AAPL', market: 'us_market', exchangeTimezoneName: 'America/New_York' }
const __SYNTHETIC__answer = (security: typeof TOKYO, marketState?: string) =>
  [{ ...security, marketState, regularMarketPrice: 500, regularMarketTime: new Date('2026-12-22T21:00:00Z') }]

let ip = 0
let stop: () => void = () => {}

/** Connects at `at` and collects every quote event from then on. */
async function connect(symbol: string, at: string) {
  vi.setSystemTime(new Date(at))
  const { GET } = await import('@/app/api/stream/[ticker]/route')
  const controller = new AbortController()
  const res = await GET(
    new Request(`http://localhost/api/stream/${symbol}`, { headers: { 'x-real-ip': `10.9.8.${++ip}` }, signal: controller.signal }),
    { params: Promise.resolve({ ticker: symbol }) },
  )
  stop = () => controller.abort()
  const quotes: Record<string, unknown>[] = []
  const reader = res.body!.getReader()
  void (async () => {
    for (let r = await reader.read(); !r.done; r = await reader.read()) {
      const text = new TextDecoder().decode(r.value)
      if (text.startsWith('event: quote\n')) quotes.push(JSON.parse(text.slice(text.indexOf('data: ') + 6)))
    }
  })()
  await vi.advanceTimersByTimeAsync(0)
  return quotes
}

beforeEach(() => { vi.useFakeTimers(); quoteMock.mockReset(); vi.spyOn(console, 'warn').mockImplementation(() => {}) })
afterEach(() => { stop(); vi.useRealTimers(); vi.restoreAllMocks() })

describe('GET /api/stream/[ticker] — market hours', () => {
  it('Tokyo trades while New York sleeps: it is open, and its price keeps coming', async () => {
    quoteMock.mockResolvedValue(__SYNTHETIC__answer(TOKYO, 'REGULAR'))
    const quotes = await connect('7203.T', '2026-12-23T04:30:00Z')
    expect(quotes).toMatchObject([{ marketOpen: true, calendar: 'unknown', timeZone: 'Asia/Tokyo' }])
    await vi.advanceTimersByTimeAsync(45_000)
    expect(quotes).toHaveLength(4)
  })

  it('Tokyo is closed although New York trades', async () => {
    quoteMock.mockResolvedValue(__SYNTHETIC__answer(TOKYO, 'POSTPOST'))
    expect(await connect('7203.T', '2026-12-22T15:00:00Z')).toMatchObject([{ marketOpen: false }])
  })

  it('asks until Yahoo says closed and the last trade is an hour old, then stops', async () => {
    quoteMock.mockResolvedValueOnce(__SYNTHETIC__answer(TOKYO, 'REGULAR')).mockResolvedValueOnce(__SYNTHETIC__answer(TOKYO, 'REGULAR'))
      .mockResolvedValue(__SYNTHETIC__answer(TOKYO, 'POST'))
    const quotes = await connect('7203.T', '2026-12-23T06:29:40Z')
    await vi.advanceTimersByTimeAsync(200_000)
    expect(quotes.map((q) => q.marketOpen)).toEqual([true, true, false])
    expect(quoteMock).toHaveBeenCalledTimes(3)
  })

  // Measured on Sydney, 2026-12-23: closed from 05:12, yet the 20-minute-late prices of
  // the last minutes and of the closing auction (05:10) went on arriving until 05:34.
  it.each([
    ['its last prices are still arriving', '2026-12-23T05:12:00Z', 4],
    ['the closing price is an hour old', '2026-12-23T06:10:00Z', 1],
  ])('a delayed exchange that Yahoo calls closed, when %s', async (_name, at, sent) => {
    const auction = Date.parse('2026-12-23T05:10:00Z')
    quoteMock.mockImplementation(async () => [{
      symbol: 'BHP.AX', market: 'au_market', exchangeTimezoneName: 'Australia/Sydney', marketState: 'POSTPOST',
      regularMarketPrice: 500, regularMarketTime: new Date(Math.min(auction, Date.now() - 20 * 60_000)),
    }])
    const quotes = await connect('BHP.AX', at)
    await vi.advanceTimersByTimeAsync(45_000)
    expect(quotes).toHaveLength(sent)
    expect(quotes[0].marketOpen).toBe(false)
  })

  it('a closed security without a trade time is asked once', async () => {
    quoteMock.mockResolvedValue([{ ...TOKYO, marketState: 'POSTPOST', regularMarketPrice: 500 }])
    const quotes = await connect('7203.T', '2026-12-23T04:30:00Z')
    await vi.advanceTimersByTimeAsync(45_000)
    expect(quotes).toHaveLength(1)
  })

  it('a US stock connected before the bell gets prices from the bell on', async () => {
    quoteMock.mockResolvedValueOnce(__SYNTHETIC__answer(APPLE, 'PRE')).mockResolvedValue(__SYNTHETIC__answer(APPLE, 'REGULAR'))
    const quotes = await connect('AAPL', '2026-12-23T14:29:20Z')
    await vi.advanceTimersByTimeAsync(30_000)
    expect(quotes).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(15_000)
    expect(quotes).toMatchObject([{ marketOpen: false, calendar: 'us-equity' }, { marketOpen: true, calendar: 'us-equity' }])
  })

  it('a failed first answer is asked again, at any hour', async () => {
    quoteMock.mockResolvedValueOnce([]).mockResolvedValue(__SYNTHETIC__answer(TOKYO, 'REGULAR'))
    const quotes = await connect('7203.T', '2026-12-23T04:30:00Z')
    expect(quotes).toHaveLength(0)
    await vi.advanceTimersByTimeAsync(15_000)
    expect(quotes).toHaveLength(1)
  })
})

it('GET /api/darkpool/[ticker] names the market of its quote too', async () => {
  vi.useRealTimers()
  quoteMock.mockResolvedValue(__SYNTHETIC__answer(TOKYO, 'POSTPOST')[0])
  const { GET } = await import('@/app/api/darkpool/[ticker]/route')
  const res = await GET(new NextRequest('http://localhost/api/darkpool/7203.T', { headers: { 'x-real-ip': '10.9.8.99' } }), { params: Promise.resolve({ ticker: '7203.T' }) })
  expect((await res.json()).quote).toMatchObject({ price: 500, marketOpen: false, calendar: 'unknown', timeZone: 'Asia/Tokyo' })
})
