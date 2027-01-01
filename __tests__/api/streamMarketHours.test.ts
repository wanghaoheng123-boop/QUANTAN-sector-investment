/**
 * Q-198 — /api/stream/[ticker] follows the security's own market, not New York's.
 * The state names are Yahoo's; prices and sequences are invented.
 */
import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { quoteMock } = vi.hoisted(() => ({ quoteMock: vi.fn() }))
vi.mock('yahoo-finance2', () => ({ default: class { quote = quoteMock; quoteSummary = async () => ({}) } }))

const TOKYO = { symbol: '7203.T', market: 'jp_market', exchangeTimezoneName: 'Asia/Tokyo' }
const APPLE = { symbol: 'AAPL', market: 'us_market', exchangeTimezoneName: 'America/New_York' }
/** While a market is open its last trade is a minute old, whenever the row is read. */
const __SYNTHETIC__answer = (security: typeof TOKYO, marketState?: string) => [{
  ...security, marketState, regularMarketPrice: 500,
  get regularMarketTime() { return new Date(marketState === 'REGULAR' ? Date.now() - 60_000 : '2026-12-22T21:00:00Z') },
}]

let ip = 0
let stop: () => void = () => {}

/** The name of every event since the last connect. */
let events: string[] = []

/** Connects at `at` and collects every quote event from then on. */
async function connect(symbol: string, at: string) {
  vi.setSystemTime(new Date(at))
  events = []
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
      events.push(text.slice('event: '.length, text.indexOf('\n')))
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

  // Paris closed at 13:05 UTC on 2026-12-24; Yahoo went on saying REGULAR.
  it('an early close Yahoo does not know: the hours become unknown while the page is open', async () => {
    quoteMock.mockResolvedValue([{ symbol: 'MC.PA', market: 'fr_market', marketState: 'REGULAR', regularMarketPrice: 500, regularMarketTime: new Date('2026-12-24T13:05:00Z') }])
    const quotes = await connect('MC.PA', '2026-12-24T13:49:00Z')
    await vi.advanceTimersByTimeAsync(75_000)
    expect(quotes.map((q) => q.marketOpen)).toEqual([true, true, true, true, null, null])
  })

  // Measured on 2026-12-24, a half day: the last price came at 18:15 UTC, Yahoo said REGULAR until 21:15.
  it.each([['18:59', true], ['19:00', false], ['21:02', false]])('^VIX after its early close: at %s UTC open is %s', async (at, marketOpen) => {
    quoteMock.mockResolvedValue([{ ...APPLE, symbol: '^VIX', market: 'cboe_market', marketState: 'REGULAR', regularMarketPrice: 15, regularMarketTime: new Date('2026-12-24T18:15:00Z') }])
    expect(await connect('^VIX', `2026-12-24T${at}:00Z`)).toMatchObject([{ marketOpen, calendar: 'us-equity' }])
  })

  it('Tokyo is closed although New York trades', async () => {
    quoteMock.mockResolvedValue(__SYNTHETIC__answer(TOKYO, 'POSTPOST'))
    expect(await connect('7203.T', '2026-12-22T15:00:00Z')).toMatchObject([{ marketOpen: false }])
  })

  it('a closed market is asked once a minute, so its opening shows within one', async () => {
    quoteMock.mockResolvedValue(__SYNTHETIC__answer(TOKYO, 'PREPRE'))
    const quotes = await connect('7203.T', '2026-12-22T23:58:30Z')
    await vi.advanceTimersByTimeAsync(59_000)
    expect(quoteMock).toHaveBeenCalledTimes(1)
    quoteMock.mockResolvedValue(__SYNTHETIC__answer(TOKYO, 'REGULAR'))
    await vi.advanceTimersByTimeAsync(46_000)
    expect(quotes.map((q) => q.marketOpen)).toEqual([false, true, true, true, true])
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

  it.each([
    ['a closed security without a trade time', { marketState: 'POSTPOST' }],
    ['one whose hours nobody knows', { marketState: undefined, regularMarketTime: new Date('2026-12-22T06:30:00Z') }],
  ])('%s is asked once a minute', async (_name, over) => {
    quoteMock.mockResolvedValue([{ ...TOKYO, regularMarketPrice: 500, ...over }])
    const quotes = await connect('7203.T', '2026-12-23T04:30:00Z')
    await vi.advanceTimersByTimeAsync(180_000)
    expect(quotes).toHaveLength(4)
  })

  it('a closed Tokyo stock is not asked faster because New York trades', async () => {
    quoteMock.mockResolvedValue(__SYNTHETIC__answer(TOKYO, 'POSTPOST'))
    const quotes = await connect('7203.T', '2026-12-23T15:00:00Z')
    await vi.advanceTimersByTimeAsync(45_000)
    expect(quotes).toHaveLength(1)
  })

  it('a US stock is closed when Yahoo says so, although New York\'s clock says open', async () => {
    quoteMock.mockResolvedValue(__SYNTHETIC__answer(APPLE, 'POST'))
    expect(await connect('AAPL', '2026-12-24T19:00:00Z')).toMatchObject([{ marketOpen: false }]) // 13:00 close
  })

  it('^VIX and Treasury yields trade before New York opens: Yahoo\'s word stands', async () => {
    quoteMock.mockResolvedValue(__SYNTHETIC__answer({ ...APPLE, symbol: '^VIX' }, 'REGULAR'))
    expect(await connect('^VIX', '2026-12-23T09:30:00Z')).toMatchObject([{ marketOpen: true, calendar: 'us-equity' }])
  })

  it('a US stock connected before the bell gets prices from the bell on', async () => {
    quoteMock.mockResolvedValueOnce(__SYNTHETIC__answer(APPLE, 'PRE')).mockResolvedValue(__SYNTHETIC__answer(APPLE, 'REGULAR'))
    const quotes = await connect('AAPL', '2026-12-23T14:29:20Z')
    await vi.advanceTimersByTimeAsync(30_000)
    expect(quotes).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(15_000)
    expect(quotes).toMatchObject([{ marketOpen: false, calendar: 'us-equity' }, { marketOpen: true, calendar: 'us-equity' }])
  })

  it('an outage at connect does not slow the stream: the price is back within one round', async () => {
    quoteMock.mockRejectedValue(new Error('down'))
    const quotes = await connect('AAPL', '2026-12-23T16:00:00Z')
    await vi.advanceTimersByTimeAsync(61_000)
    expect(quotes).toEqual([])
    quoteMock.mockResolvedValue(__SYNTHETIC__answer(APPLE, 'REGULAR'))
    await vi.advanceTimersByTimeAsync(15_000)
    expect(quotes).toHaveLength(1)
  })

  it('a closed market whose bell falls into a failed request shows its first price at the next one', async () => {
    quoteMock.mockResolvedValue(__SYNTHETIC__answer(TOKYO, 'PREPRE'))
    const quotes = await connect('7203.T', '2026-12-22T23:59:05Z') // 55 s before the open
    quoteMock.mockRejectedValue(new Error('down'))
    await vi.advanceTimersByTimeAsync(65_000)
    quoteMock.mockResolvedValue(__SYNTHETIC__answer(TOKYO, 'REGULAR'))
    await vi.advanceTimersByTimeAsync(15_000)
    expect(quotes.map((q) => q.marketOpen)).toEqual([false, true])
  })

  it('failed requests do not slow the questions about a symbol without a price', async () => {
    quoteMock.mockRejectedValue(new Error('down'))
    await connect('ZZZZ', '2026-12-23T04:30:00Z')
    await vi.advanceTimersByTimeAsync(61_000)
    quoteMock.mockReset().mockResolvedValue([])
    await vi.advanceTimersByTimeAsync(30_000) // the first empty answer, and the next question one round later
    expect(quoteMock).toHaveBeenCalledTimes(2)
  })

  it('one empty answer does not bring the slow pace into a later outage', async () => {
    quoteMock.mockResolvedValueOnce([]).mockRejectedValue(new Error('down'))
    const quotes = await connect('AAPL', '2026-12-23T04:30:00Z')
    await vi.advanceTimersByTimeAsync(61_000)
    quoteMock.mockResolvedValue(__SYNTHETIC__answer(APPLE, 'PRE'))
    await vi.advanceTimersByTimeAsync(15_000)
    expect(quotes).toHaveLength(1)
  })

  it('says at once that there is no price, and within 45 s that Yahoo hangs', async () => {
    quoteMock.mockResolvedValue([])
    await connect('ZZZZ', '2026-12-23T04:30:00Z')
    expect(events).toEqual(['degraded'])
    stop()
    quoteMock.mockResolvedValue(__SYNTHETIC__answer(TOKYO, 'REGULAR'))
    await connect('7203.T', '2026-12-23T04:30:00Z')
    quoteMock.mockImplementation(() => new Promise(() => {}))
    await vi.advanceTimersByTimeAsync(45_000)
    expect(events).toContain('degraded')
  })

  it('stops asking Yahoo when the reader leaves', async () => {
    quoteMock.mockResolvedValue(__SYNTHETIC__answer(TOKYO, 'REGULAR'))
    await connect('7203.T', '2026-12-23T04:30:00Z')
    stop()
    await vi.advanceTimersByTimeAsync(120_000)
    expect(quoteMock).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['', 0, [15, 45, 90, 150, 210]],
    [', counted from the first answer', 2, [15, 30, 60, 105, 165, 225]],
  ])('a symbol Yahoo has no price for is asked again at once, then ever more slowly%s', async (_when, failures, times) => {
    quoteMock.mockResolvedValue([])
    for (let i = 0; i < failures; i += 1) quoteMock.mockRejectedValueOnce(new Error('down')) // one request is two attempts
    await connect('ZZZZ', '2026-12-23T04:30:00Z')
    await vi.advanceTimersByTimeAsync(1_000)
    const askedAt: number[] = []
    for (let s = 15; s <= 240; s += 15) {
      const before = quoteMock.mock.calls.length
      await vi.advanceTimersByTimeAsync(15_000)
      if (quoteMock.mock.calls.length > before) askedAt.push(s)
    }
    expect(askedAt).toEqual(times)
  })

  it('one failed answer in the session changes nothing; the second in a row is said, and the next good one still comes', async () => {
    quoteMock.mockResolvedValue([]).mockResolvedValueOnce(__SYNTHETIC__answer(TOKYO, 'REGULAR'))
    const quotes = await connect('7203.T', '2026-12-23T04:30:00Z')
    await vi.advanceTimersByTimeAsync(15_000)
    expect(events).toEqual(['quote'])
    await vi.advanceTimersByTimeAsync(30_000)
    expect(events.filter((e) => e !== 'heartbeat')).toEqual(['quote', 'degraded'])
    expect(quoteMock).toHaveBeenCalledTimes(4) // still every 15 s: the market was open
    quoteMock.mockResolvedValue([]).mockResolvedValueOnce(__SYNTHETIC__answer(TOKYO, 'REGULAR'))
    await vi.advanceTimersByTimeAsync(45_000)
    expect(quotes).toHaveLength(2)
    expect(events.filter((e) => e !== 'heartbeat')).toEqual(['quote', 'degraded', 'quote', 'degraded'])
  })
})

it.each([
  ['7203.T', __SYNTHETIC__answer(TOKYO, 'POSTPOST')[0], { price: 500, marketOpen: false, calendar: 'unknown', timeZone: 'Asia/Tokyo' }],
  // Yahoo's CLOSED is not true for this one (Q-246); the symbol says so.
  ['BTC=F', { symbol: 'BTC=F', marketState: 'CLOSED', regularMarketPrice: 500, regularMarketTime: new Date(Date.now() - 60_000) }, { price: 500, marketOpen: true }],
])('GET /api/darkpool/[ticker] names the market of its quote too: %s', async (ticker, answer, quote) => {
  vi.useRealTimers()
  quoteMock.mockResolvedValue(answer)
  expect(await darkpoolQuote(ticker)).toMatchObject(quote)
})

it('Q-304: GET /api/darkpool/[ticker] gives the points of an index future no currency', async () => {
  vi.useRealTimers()
  quoteMock.mockResolvedValue({ regularMarketPrice: 100, currency: 'USD', quoteType: 'FUTURE' })
  expect([await darkpoolQuote('ES=F'), await darkpoolQuote('GC=F')]).toMatchObject([{ currency: null }, { currency: 'USD' }])
})

async function darkpoolQuote(ticker: string) {
  const { GET } = await import('@/app/api/darkpool/[ticker]/route')
  const res = await GET(new NextRequest(`http://localhost/api/darkpool/${ticker}`, { headers: { 'x-real-ip': '10.9.8.99' } }), { params: Promise.resolve({ ticker }) })
  return (await res.json()).quote
}
