/** Q-197 — /api/chart completes the last session and says which day last traded. Every price is invented. */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const { chartMock } = vi.hoisted(() => ({ chartMock: vi.fn() }))
vi.mock('yahoo-finance2', () => ({ default: class { chart = chartMock; quote = vi.fn() } }))

const bar = (date: string, close: number | null) => ({ date: new Date(date), open: 500, high: 510, low: 490, close, volume: 7 })
const __SYNTHETIC__answer = {
  meta: { currency: 'USD', instrumentType: 'EQUITY', exchangeTimezoneName: 'America/New_York', regularMarketPrice: 507, regularMarketTime: new Date('2026-12-22T21:00Z') },
  quotes: [bar('2026-12-21T14:30Z', 501), bar('2026-12-22T14:30Z', null)],
}

let ip = 0
async function get(range: string) {
  const { GET } = await import('@/app/api/chart/[ticker]/route')
  const res = await GET(new NextRequest(`http://localhost/api/chart/AAPL?range=${range}`, { headers: { 'x-real-ip': `10.9.7.${++ip}` } }), { params: Promise.resolve({ ticker: 'AAPL' }) })
  expect(res.status).toBe(200)
  return await res.json()
}

describe('GET /api/chart/[ticker] — the last session', () => {
  beforeEach(() => { vi.resetModules(); chartMock.mockReset().mockResolvedValue(__SYNTHETIC__answer) })

  it.each(['1D', '1W', '1M', '3M', '6M', '1Y'])('%s: the finished session is on the chart, also in the stored copy', async (range) => {
    for (const _cached of [false, true]) {
      const body = await get(range)
      expect(body).toMatchObject({ _cached, lastTradeDay: '2026-12-22', missingDay: null })
      expect(body.candles.at(-1)).toMatchObject({ time: '2026-12-22', close: 507 })
    }
  })

  it('a day without prices is named, also in the stored copy', async () => {
    const empty = { ...bar('2026-12-22T14:30Z', null), open: null, high: null, low: null, volume: null }
    chartMock.mockResolvedValue({ meta: { ...__SYNTHETIC__answer.meta, regularMarketTime: new Date('2026-12-23T15:00Z') }, quotes: [bar('2026-12-21T14:30Z', 501), empty, bar('2026-12-23T14:30Z', 507)] })
    for (const _cached of [false, true]) expect(await get('1Y')).toMatchObject({ _cached, missingDay: '2026-12-22' })
  })

  it.each(['1m', '3m', '5m', '1H', '2Y', 'ALL'])('%s: its bars are not days, so it names no day and completes nothing', async (range) => {
    for (const _cached of [false, true]) {
      const body = await get(range)
      expect(body).toMatchObject({ _cached, lastTradeDay: null, missingDay: null })
      expect(body.candles).toHaveLength(1)
    }
  })
})
