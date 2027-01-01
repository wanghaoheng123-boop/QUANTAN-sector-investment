/**
 * Q-309 — a symbol that Yahoo does not know is no fault of the server. Two routes answered 502 and wrote an
 * error into the log, among the real ones. The texts are Yahoo's own (live log, 2027-01-01).
 */
import { NextRequest } from 'next/server'
import { beforeEach, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ chart: vi.fn(), quoteSummary: vi.fn(), quote: vi.fn() }))
vi.mock('yahoo-finance2', () => ({ default: class { chart = mocks.chart; quoteSummary = mocks.quoteSummary; quote = mocks.quote } }))
vi.mock('@/lib/api/rateLimit', () => ({ applyRateLimit: vi.fn(() => null) }))

const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
beforeEach(() => { vi.clearAllMocks(); vi.spyOn(console, 'warn').mockImplementation(() => {}); mocks.quote.mockResolvedValue(undefined) })

const ROUTES = {
  chart: () => import('@/app/api/chart/[ticker]/route'),
  analytics: () => import('@/app/api/analytics/[ticker]/route'),
  fundamentals: () => import('@/app/api/fundamentals/[ticker]/route'),
}
const bars = Array.from({ length: 300 }, (_, i) => ({ date: new Date(Date.UTC(2026, 0, 1) + i * 86_400_000), open: 100, high: 101, low: 99, close: 100 + (i % 3), volume: 1 }))
/** Yahoo's charts, except that those of `symbol` fail. */
const chartsWithout = (lost: (symbol: string) => boolean, message: string) =>
  mocks.chart.mockImplementation(async (symbol: string) => { if (lost(symbol)) throw new Error(message); return { quotes: bars, meta: {} } })

async function ask(route: keyof typeof ROUTES, chartError: string, summaryError: string, lost = (_symbol: string) => true) {
  chartsWithout(lost, chartError)
  mocks.quoteSummary.mockRejectedValue(new Error(summaryError))
  const { GET } = await ROUTES[route]()
  const res = await GET(new NextRequest(`http://localhost/api/${route}/NOSUCH`), { params: Promise.resolve({ ticker: 'NOSUCH' }) })
  return { status: res.status, text: await res.text() }
}

it.each(Object.keys(ROUTES) as (keyof typeof ROUTES)[])('/api/%s: not found, and no error in the log', async (route) => {
  const { status, text } = await ask(route, 'No data found, symbol may be delisted', 'Quote not found for symbol: NOSUCH', (symbol) => symbol !== 'SPY')
  expect(status).toBe(404)
  expect(text).toMatch(/found/i)
  expect(errors).not.toHaveBeenCalled()
})

it('/api/analytics: a good symbol is not called unknown because SPY has no bars', async () => {
  expect((await ask('analytics', 'No data found, symbol may be delisted', '', (symbol) => symbol === 'SPY')).status).toBe(502)
})

it.each(Object.keys(ROUTES) as (keyof typeof ROUTES)[])('/api/%s: a Yahoo that is down stays a server error, in the log too', async (route) => {
  const { status } = await ask(route, 'fetch failed', 'fetch failed')
  expect(status).toBeGreaterThanOrEqual(500)
  expect(errors).toHaveBeenCalled()
})
