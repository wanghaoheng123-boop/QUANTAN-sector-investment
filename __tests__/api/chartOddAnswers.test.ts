/**
 * Q-299: yahoo-finance2 throws a whole chart away when one of 15 fields beside the prices is missing.
 * On 2027-01-01 the live site had no chart of the Euro Stoxx 50 for that reason, while the same request
 * from another place was answered in full. Here the real library gets such answers. Every price is invented.
 */
import { NextRequest } from 'next/server'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { GET } from '@/app/api/chart/[ticker]/route'

vi.mock('@/lib/api/rateLimit', () => ({ applyRateLimit: async () => null }))

const NOW = new Date('2026-12-17T22:00:00Z')
const at = (iso: string) => Date.parse(iso) / 1000
const DAYS = ['2026-12-15T14:30:00Z', '2026-12-16T14:30:00Z', '2026-12-17T14:30:00Z'].map(at)
const period = { timezone: 'EST', start: DAYS[2], end: at('2026-12-17T21:00:00Z'), gmtoffset: -18000 }
const META: Record<string, unknown> = {
  currency: 'USD', symbol: 'X', exchangeName: 'NYQ', instrumentType: 'EQUITY', firstTradeDate: at('1990-01-02T14:30:00Z'),
  regularMarketTime: at('2026-12-17T21:00:01Z'), gmtoffset: -18000, timezone: 'EST', exchangeTimezoneName: 'America/New_York',
  regularMarketPrice: 13, priceHint: 2, currentTradingPeriod: { pre: period, regular: period, post: period },
  dataGranularity: '1d', range: '', validRanges: ['1y'],
}
let asked = 0
/** The answer of Yahoo: these fields beside the prices, and these closes. */
function yahoo(meta: Record<string, unknown>, closes: unknown[] = [11, 12, 13]) {
  const price = { open: closes, high: closes, low: closes, close: closes, volume: closes.map(() => 100) }
  const timestamp = closes.length ? { timestamp: DAYS.slice(0, closes.length) } : {}
  answer(200, { chart: { result: [{ meta, ...timestamp, indicators: { quote: [closes.length ? price : {}], adjclose: [closes.length ? { adjclose: closes } : {}] } }], error: null } })
}
function answer(status: number, body: unknown) {
  asked = 0
  vi.stubGlobal('fetch', async () => { asked++; return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }) })
}
let ticker = 0
/** A new symbol each time: the route keeps an answer for 30 seconds. */
const chart = async () => {
  const symbol = `ODD${ticker++}`
  const res = await GET(new NextRequest(`http://localhost/api/chart/${symbol}?range=1M`), { params: Promise.resolve({ ticker: symbol }) })
  return { status: res.status, ...(await res.json()) as { candles?: { time: string; close: number }[]; currency?: string | null; error?: string } }
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW })
  for (const level of ['error', 'warn', 'log', 'info'] as const) vi.spyOn(console, level).mockImplementation(() => {})
})
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals() })

it('with all fields there are three days', async () => {
  yahoo(META)
  const { status, candles, currency } = await chart()
  expect([status, currency, candles?.map((c) => c.close)]).toEqual([200, 'USD', [11, 12, 13]])
})

it.each(Object.keys(META))('without "%s" the chart keeps its prices', async (field) => {
  yahoo(Object.fromEntries(Object.entries(META).filter(([key]) => key !== field)))
  const { status, candles } = await chart()
  expect([status, candles?.map((c) => c.close)]).toEqual([200, [11, 12, 13]])
})

it.each([...Object.keys(META), 'tradingPeriods'])('with "%s" in another shape the chart keeps its prices, and what the other fields say', async (field) => {
  for (const odd of ['odd', 7, {}, null, [[]], { pre: 5, regular: 5 }]) {
    yahoo({ ...META, exchangeTimezoneName: 'Pacific/Auckland', [field]: odd }) // there it is the next day already
    const { candles, currency } = await chart()
    expect([odd, candles?.map((c) => c.close)]).toEqual([odd, [11, 12, 13]])
    expect([odd, candles?.[0].time]).toEqual([odd, field === 'exchangeTimezoneName' ? '2026-12-15' : '2026-12-16'])
    if (field !== 'currency') expect([odd, currency]).toEqual([odd, 'USD'])
  }
})

it('a currency that is missing is not named', async () => {
  yahoo({ ...META, currency: null })
  expect(await chart()).toMatchObject({ status: 200, currency: null })
})

it('a price that is no number costs its own day only', async () => {
  yahoo(META, [11, 'n/a', 13])
  expect((await chart()).candles?.map((c) => [c.time, c.close])).toEqual([['2026-12-15', 11], ['2026-12-17', 13]])
})

it('a symbol without prices is not found, which is no failure', async () => {
  yahoo({ symbol: 'X', exchangeName: 'NYQ' }, [])
  expect(await chart()).toMatchObject({ status: 404, error: 'No historical data found for ticker' })
})

it('a symbol that Yahoo does not know is not found either', async () => {
  answer(404, { chart: { result: null, error: { code: 'Not Found', description: 'No data found, symbol may be delisted' } } })
  expect(await chart()).toMatchObject({ status: 404, error: 'No historical data found for ticker' })
})

it('an outage stays a failure, after a second attempt', async () => {
  answer(500, { chart: { result: null, error: { code: 'Internal', description: 'try later' } } })
  expect((await chart()).status).toBe(500)
  expect(asked).toBe(2)
})
