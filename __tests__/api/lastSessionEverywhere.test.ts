/**
 * Q-201 — for hours after a close Yahoo's newest daily row has no close, while the
 * same answer's `meta` has the price. The moving-average board, the sector ranking
 * and the Quant Lab routes dropped that row and worked on the day before.
 * Every price here is invented.
 */
import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { chartMock } = vi.hoisted(() => ({ chartMock: vi.fn() }))
vi.mock('yahoo-finance2', () => ({
  default: class { chart = chartMock; quote = async () => null; quoteSummary = async () => ({}) },
}))

const DAY = 86_400_000
const LAST = Date.parse('2026-12-22T14:30:00Z')
const SESSIONS = 300
/** A slow rise and then a fall of a fifth in the last session, which no reader can miss. */
const closeOf = (i: number) => (i === SESSIONS - 1 ? 320 : 100 + i)

/** `closeIn`: where Yahoo has the last session's close at this moment. */
function __SYNTHETIC__answer(closeIn: 'row' | 'meta' | 'nowhere') {
  const quotes = Array.from({ length: SESSIONS }, (_, i) => {
    const close = closeOf(i)
    const last = i === SESSIONS - 1
    return { date: new Date(LAST - (SESSIONS - 1 - i) * DAY), open: close, high: close + 80, low: close - 1, close: last && closeIn !== 'row' ? null : close, volume: 1000 }
  })
  const meta = { exchangeTimezoneName: 'America/New_York', instrumentType: 'EQUITY', currency: 'USD' }
  return { quotes, meta: closeIn === 'nowhere' ? meta : { ...meta, regularMarketPrice: closeOf(SESSIONS - 1), regularMarketTime: new Date('2026-12-22T21:00:00Z') } }
}

let ip = 0
const request = (path: string) => new NextRequest(`http://localhost${path}`, { headers: { 'x-real-ip': `10.20.1.${++ip}` } })
const params = { params: Promise.resolve({ ticker: 'AAPL' }) }

const ROUTES: Record<string, () => Promise<Response>> = {
  'ma-deviation': async () => (await import('@/app/api/ma-deviation/route')).GET(request('/api/ma-deviation')),
  'sector-rotation': async () => (await import('@/app/api/sector-rotation/route')).GET(request('/api/sector-rotation')),
  analytics: async () => (await import('@/app/api/analytics/[ticker]/route')).GET(request('/api/analytics/AAPL'), params),
  fundamentals: async () => (await import('@/app/api/fundamentals/[ticker]/route')).GET(request('/api/fundamentals/AAPL'), params),
}

/** The route's answer without the times it was made at. The module is loaded anew: one of them keeps a copy. */
async function answerOf(route: string, closeIn: 'row' | 'meta' | 'nowhere') {
  vi.resetModules()
  chartMock.mockResolvedValue(__SYNTHETIC__answer(closeIn))
  const res = await ROUTES[route]()
  expect(res.status).toBe(200)
  return JSON.parse(await res.text(), (key, value) => (/(At|_cachedAt)$/.test(key) ? undefined : value))
}

beforeEach(() => { vi.spyOn(console, 'warn').mockImplementation(() => {}) })

describe.each(Object.keys(ROUTES))('/api/%s', (route) => {
  it('works on the last session as soon as Yahoo knows its price', async () => {
    expect(await answerOf(route, 'meta')).toEqual(await answerOf(route, 'row'))
  })

  it('(control) the last session changes the answer', async () => {
    expect(await answerOf(route, 'nowhere')).not.toEqual(await answerOf(route, 'row'))
  })
})

it('the board shows the last session\'s price', async () => {
  expect((await answerOf('ma-deviation', 'meta')).rows[0]).toMatchObject({ price: 320, tradingDays: SESSIONS })
})

it('a stock and SPY are paired by the exchange\'s day: Sydney\'s Monday opens on the UTC Sunday', async () => {
  const at = (hour: string) => ({ ...__SYNTHETIC__answer('row'), quotes: __SYNTHETIC__answer('row').quotes.map((q) => ({ ...q, date: new Date(`${q.date.toISOString().slice(0, 10)}T${hour}:00Z`) })) })
  const spy = at('14:30')
  const sydney = at('23:00')
  // Sydney's bar for the same trading day is stamped 15.5 hours earlier, on the UTC day before.
  const shifted = { quotes: sydney.quotes.map((q) => ({ ...q, date: new Date(q.date.getTime() - DAY) })), meta: { ...sydney.meta, exchangeTimezoneName: 'Australia/Sydney' } }
  vi.resetModules()
  chartMock.mockImplementation(async (symbol: string) => (symbol === 'SPY' ? spy : shifted))
  const body = await (await ROUTES.analytics()).json()
  expect(body.correlationVsSpy1y).toBeCloseTo(1, 10)
})
