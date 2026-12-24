/**
 * Q-209 — /api/stream says when Yahoo stops answering. It said so only for the first batch, so
 * the landing page kept LIVE through a whole outage. Prices are invented.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const { quoteMock } = vi.hoisted(() => ({ quoteMock: vi.fn() }))
vi.mock('yahoo-finance2', () => ({ default: class { quote = quoteMock } }))

const row = {
  symbol: 'XLK', market: 'us_market', exchangeTimezoneName: 'America/New_York', marketState: 'REGULAR',
  regularMarketPrice: 500,
}
const answer = () => Promise.resolve([{ ...row, regularMarketTime: new Date() }])
const failure = () => Promise.reject(new Error('Too Many Requests'))
/** The three ways to bring no price. */
const NO_PRICE = { 'a failed request': failure, 'an empty answer': () => Promise.resolve([]), 'a row without a price': () => Promise.resolve([{ ...row, regularMarketPrice: undefined }]) }
const FIRST = 'initial_quote_unavailable: The latest price update failed.'
const TWO = 'quote_unavailable: The last two price updates failed.'
const OPEN = '2026-12-23T15:30:00Z'
const SHUT = '2026-12-23T03:30:00Z'

let abort: AbortController
/** What the events say about the market, in order: Yahoo's word on the quote, then the state of the whole stream. */
let market: string[]
let ip = 0
/** Connects at `at` and returns the quote and degraded events as they come, the second kind with its reason. */
async function connect(at: string) {
  vi.setSystemTime(new Date(at))
  const { GET } = await import('@/app/api/stream/route')
  const res = await GET(new Request('http://localhost/api/stream?tickers=XLK', { headers: { 'x-real-ip': `10.20.9.${++ip}` }, signal: abort.signal }))
  const events: string[] = []
  market = []
  const reader = res.body!.getReader()
  void (async () => {
    for (let r = await reader.read(); !r.done; r = await reader.read()) {
      const [, name, json] = /^event: (quote|degraded|market_state)\ndata: (.*)\n/.exec(new TextDecoder().decode(r.value)) ?? []
      if (!name) continue
      const { code, message, marketOpen, open } = JSON.parse(json) as { code?: string; message?: string; marketOpen?: boolean | null; open?: boolean }
      if (name !== 'degraded') market.push(name === 'quote' ? `quote ${marketOpen}` : `stream ${open}`)
      if (name !== 'market_state') events.push(name === 'quote' ? 'quote' : `${code}: ${message}`)
    }
  })()
  await vi.advanceTimersByTimeAsync(2_000) // the first batch, a retry included
  return events
}

beforeEach(() => { abort = new AbortController(); vi.useFakeTimers(); quoteMock.mockReset(); vi.spyOn(console, 'warn').mockImplementation(() => {}) })
afterEach(() => { abort.abort(); vi.useRealTimers(); vi.restoreAllMocks() })

it.each(Object.entries(NO_PRICE))('open market: two updates in a row with %s are reported once, and the next price ends it', async (_, noPrice) => {
  quoteMock.mockImplementation(answer)
  const events = await connect(OPEN)
  quoteMock.mockImplementation(noPrice)
  await vi.advanceTimersByTimeAsync(15_000)
  expect(events).toEqual(['quote'])
  await vi.advanceTimersByTimeAsync(16_000)
  expect(events).toEqual(['quote', TWO])
  await vi.advanceTimersByTimeAsync(60_000)
  expect(events).toEqual(['quote', TWO])
  quoteMock.mockImplementation(answer)
  await vi.advanceTimersByTimeAsync(15_000)
  expect(events).toEqual(['quote', TWO, 'quote'])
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

it.each(Object.entries(NO_PRICE))('closed market: %s is asked again, a little later each time, until a price comes', async (_, noPrice) => {
  quoteMock.mockImplementation(noPrice)
  const events = await connect(SHUT)
  const attempts = noPrice === failure ? 2 : 1 // a rejected request is retried at once
  await vi.advanceTimersByTimeAsync(220_000)
  expect(events).toEqual([FIRST])
  expect(quoteMock).toHaveBeenCalledTimes(5 * attempts) // at 0, 15, 60, 120 and 195 s
})

it('closed market: after a price it asks no more', async () => {
  quoteMock.mockImplementation(failure)
  const events = await connect(SHUT)
  quoteMock.mockImplementation(answer)
  await vi.advanceTimersByTimeAsync(220_000)
  expect(events).toEqual([FIRST, 'quote'])
})

it('an outage at the closing bell goes on asking for the last price of the day', async () => {
  quoteMock.mockImplementation(answer)
  const events = await connect('2026-12-23T20:59:20Z')
  quoteMock.mockImplementation(NO_PRICE['an empty answer'])
  await vi.advanceTimersByTimeAsync(60_000)
  quoteMock.mockImplementation(answer)
  await vi.advanceTimersByTimeAsync(120_000)
  expect(events).toEqual(['quote', TWO, 'quote'])
})

it.each([['long before the bell', '2026-12-23T20:57:00Z', failure], ['with a price first', '2026-12-23T20:57:45Z', answer]])('an outage that spans the closing bell (%s) delays the last price by a minute at most', async (_, at, first) => {
  quoteMock.mockImplementation(first)
  const events = await connect(at)
  quoteMock.mockImplementation(failure)
  await vi.advanceTimersByTimeAsync(Date.parse('2026-12-23T21:00:05Z') - Date.now())
  quoteMock.mockImplementation(answer)
  await vi.advanceTimersByTimeAsync(55_000)
  expect(events.at(-1)).toBe('quote')
})

it('closed market: one failed first batch costs one tick, not two', async () => {
  quoteMock.mockImplementation(failure)
  const events = await connect(SHUT)
  quoteMock.mockImplementation(answer)
  await vi.advanceTimersByTimeAsync(14_000)
  expect(events).toEqual([FIRST, 'quote'])
})

const inState = (marketState?: string) => () => Promise.resolve([{ ...row, marketState, regularMarketTime: new Date() }])

it('on a holiday the stream follows Yahoo, not the clock', async () => {
  quoteMock.mockImplementation(inState('CLOSED'))
  await connect('2026-12-25T15:30:00Z')
  expect(market).toEqual(['quote false', 'stream false'])
})

it('when Yahoo ends a session that is still open by the clock, it says closed', async () => {
  quoteMock.mockImplementation(inState('REGULAR'))
  await connect(OPEN)
  quoteMock.mockImplementation(inState('CLOSED'))
  await vi.advanceTimersByTimeAsync(15_000)
  expect(market).toEqual(['quote true', 'stream true', 'quote false', 'stream false'])
})

it('at the opening bell it says open with the first quote of the session', async () => {
  quoteMock.mockImplementation(inState('PRE'))
  await connect('2026-12-23T14:29:50Z')
  await vi.advanceTimersByTimeAsync(15_000)
  expect(market).toEqual(['quote false', 'stream false', 'quote false'])
  quoteMock.mockImplementation(inState('REGULAR'))
  await vi.advanceTimersByTimeAsync(15_000)
  expect(market.slice(3)).toEqual(['quote true', 'stream true'])
})

it('at the closing bell it says closed by the clock, because it asks no more', async () => {
  quoteMock.mockImplementation(inState('REGULAR'))
  await connect('2026-12-23T20:59:50Z')
  await vi.advanceTimersByTimeAsync(60_000)
  expect(market).toEqual(['quote true', 'stream true', 'stream false'])
})

it.each([
  ['the bell', '2026-12-23T20:59:20Z'],
  ['the early bell of a half day', '2026-12-24T17:59:20Z'],
])('a failed update before %s and an old state after it cannot say open again', async (_, before) => {
  quoteMock.mockImplementation(inState('REGULAR'))
  await connect(before)
  quoteMock.mockImplementation(failure)
  await vi.advanceTimersByTimeAsync(30_000)
  quoteMock.mockImplementation(inState('REGULAR'))
  await vi.advanceTimersByTimeAsync(90_000)
  expect(market.at(-1)).toMatch(/false$/)
  expect(market.slice(market.indexOf('stream false'))).not.toContain('quote true')
})

it('a quote without its market\'s state says so', async () => {
  quoteMock.mockImplementation(inState())
  await connect(OPEN)
  expect(market[0]).toBe('quote null')
})

it('before Yahoo has said anything the clock decides', async () => {
  quoteMock.mockImplementation(failure)
  await connect(OPEN)
  expect(market).toEqual(['stream true'])
})
