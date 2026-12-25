/** Q-228: Yahoo refuses one-minute bars for more than 8 days a request, and 3m asked for 10: it never had a chart. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const { chartMock } = vi.hoisted(() => ({ chartMock: vi.fn() }))
vi.mock('yahoo-finance2', () => ({ default: class { chart = chartMock } }))
vi.mock('@/lib/api/rateLimit', () => ({ applyRateLimit: vi.fn(async () => null) }))

const DAY_MS = 86_400_000

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  chartMock.mockImplementation(async (_symbol: string, { period1, interval }: { period1: Date; interval: string }) => {
    if (interval === '1m' && Date.now() - period1.getTime() > 8 * DAY_MS) throw new Error('Only 8 days worth of 1m granularity data are allowed')
    return { meta: { currency: 'USD' }, quotes: [{ date: new Date('2026-12-23T15:00Z'), open: 500, high: 510, low: 490, close: 505, volume: 7 }] }
  })
})
afterEach(() => { vi.restoreAllMocks() })

it.each(['1m', '3m', '5m', '1H', '1D', '1Y', 'ALL'])('Yahoo accepts what %s asks for', async (range) => {
  const { GET } = await import('@/app/api/chart/[ticker]/route')
  const res = await GET(new NextRequest(`http://localhost/api/chart/KO?range=${range}`), { params: Promise.resolve({ ticker: 'KO' }) })
  expect(res.status).toBe(200)
  expect((await res.json()).candles).toHaveLength(1)
})
