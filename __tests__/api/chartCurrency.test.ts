/**
 * Q-195 — the chart answer states the unit of its own candles, so the chart does
 * not wait for a separate quote request to know it. Drives the real handler with
 * the vendor library mocked; every number is invented.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const { chartMock } = vi.hoisted(() => ({ chartMock: vi.fn() }))
vi.mock('yahoo-finance2', () => ({ default: class { chart = chartMock; quote = vi.fn() } }))

const __SYNTHETIC__answer = (meta: Record<string, unknown> | undefined) => ({
  meta,
  quotes: Array.from({ length: 6 }, (_, i) => ({
    date: new Date(Date.now() - (60 - i) * 60_000), open: 100, high: 101, low: 99, close: 100, volume: 10,
  })),
})

let ip = 0
async function get(ticker: string, range: string) {
  const { GET } = await import('@/app/api/chart/[ticker]/route')
  const res = await GET(
    new NextRequest(`http://localhost/api/chart/${encodeURIComponent(ticker)}?range=${range}`, { headers: { 'x-real-ip': `10.9.3.${++ip}` } }),
    { params: Promise.resolve({ ticker }) },
  )
  expect(res.status).toBe(200)
  return (await res.json()) as Record<string, unknown>
}

describe('GET /api/chart/[ticker] — the unit of the candles', () => {
  beforeEach(() => { vi.resetModules(); chartMock.mockReset() })

  it.each([
    ['pence', 'VOD.L', { currency: 'GBp', instrumentType: 'EQUITY' }, 'GBp'],
    ['dollars', 'AAPL', { currency: 'USD', instrumentType: 'EQUITY' }, 'USD'],
    ['an index is points, whatever Yahoo says', '^VIX', { currency: 'USD', instrumentType: 'INDEX' }, null],
    ['an index future is points too', 'ES=F', { currency: 'USD', instrumentType: 'FUTURE' }, null],
    ['gold is dollars', 'GC=F', { currency: 'USD', instrumentType: 'FUTURE' }, 'USD'],
    ['no currency named', 'AAPL', { instrumentType: 'EQUITY' }, null],
    ['no meta at all', 'AAPL', undefined, null],
  ])('%s', async (_name, ticker, meta, currency) => {
    chartMock.mockResolvedValue(__SYNTHETIC__answer(meta))
    expect(await get(ticker, '1Y')).toHaveProperty('currency', currency)
  })

  it('the 3-minute path applies the index rule as well', async () => {
    chartMock.mockResolvedValue(__SYNTHETIC__answer({ currency: 'USD', instrumentType: 'INDEX' }))
    expect(await get('^VIX', '3m')).toHaveProperty('currency', null)
    chartMock.mockResolvedValue(__SYNTHETIC__answer({ currency: 'USD', instrumentType: 'FUTURE' }))
    expect(await get('ES=F', '3m')).toHaveProperty('currency', null)
  })

  it.each(['1Y', '3m'])('the stored copy states it too (%s)', async (range) => {
    chartMock.mockResolvedValue(__SYNTHETIC__answer({ currency: 'GBp', instrumentType: 'EQUITY' }))
    expect(await get('VOD.L', range)).toMatchObject({ _cached: false, currency: 'GBp' })
    expect(await get('VOD.L', range)).toMatchObject({ _cached: true, currency: 'GBp' })
  })
})
