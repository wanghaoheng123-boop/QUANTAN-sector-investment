import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

const { chartMock } = vi.hoisted(() => ({
  chartMock: vi.fn(),
}))

vi.mock('yahoo-finance2', () => ({
  default: class YahooFinance {
    chart = chartMock
  },
}))

vi.mock('@/lib/api/rateLimit', () => ({
  applyRateLimit: vi.fn(() => null),
}))

import { GET } from '@/app/api/sector-rotation/route'

function request() {
  return new NextRequest(new URL('http://localhost:3000/api/sector-rotation'))
}

describe('GET /api/sector-rotation', () => {
  beforeEach(() => {
    chartMock.mockReset()
  })

  it('returns sector scores when chart data is sufficient', async () => {
    const closes = Array.from({ length: 260 }, (_, i) => 100 + i * 0.1)
    chartMock.mockResolvedValue({
      quotes: closes.map((close, i) => ({
        date: new Date(Date.now() - (closes.length - 1 - i) * 86_400_000),
        open: close, high: close, low: close, close, volume: 1000,
      })),
    })

    const res = await GET(request())
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(Array.isArray(body.scores)).toBe(true)
    expect(body.scores.length).toBeGreaterThan(0)
    expect(body.scores[0]).toMatchObject({
      sector: expect.any(String),
      etf: expect.any(String),
      composite: expect.any(Number),
      signal: expect.stringMatching(/OVERWEIGHT|NEUTRAL|UNDERWEIGHT/),
    })
  })

  it('says so when Yahoo has no close for a day after the one it ranks (Q-211)', async () => {
    vi.useFakeTimers({ now: new Date('2026-12-23T16:00:00Z'), toFake: ['Date'] }) // Wednesday, during the session
    try {
      const day = (back: number) => new Date(Date.parse('2026-12-23T14:30:00Z') - back * 86_400_000)
      const priced = (date: Date) => ({ date, open: 100, high: 100, low: 100, close: 100, volume: 1000 })
      const answer = (yesterday: object) => ({
        quotes: [...Array.from({ length: 260 }, (_, i) => priced(day(261 - i))), { ...priced(day(1)), ...yesterday }, priced(day(0))],
        meta: {
          instrumentType: 'ETF', exchangeTimezoneName: 'America/New_York', regularMarketPrice: 100, regularMarketTime: new Date('2026-12-23T15:59:00Z'),
          currentTradingPeriod: { regular: { start: new Date('2026-12-23T14:30:00Z'), end: new Date('2026-12-23T21:00:00Z') } },
        },
      })
      chartMock.mockResolvedValue(answer({}))
      expect(await (await GET(request())).json()).toMatchObject({ session: '2026-12-22' })
      expect(await (await GET(request())).json()).not.toHaveProperty('degraded')

      chartMock.mockResolvedValue(answer({ open: null, high: null, low: null, close: null }))
      expect(await (await GET(request())).json()).toMatchObject({
        session: '2026-12-21', degraded: true, error: { message: 'Yahoo has no close for 2026-12-22; ranks are as of 2026-12-21.' },
      })
    } finally {
      vi.useRealTimers()
    }
  })

  it('surfaces excluded sectors when Yahoo chart fails (partial degrade)', async () => {
    chartMock.mockRejectedValue(new Error('upstream failure'))
    const res = await GET(request())
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.scores).toEqual([])
    expect(body.excludedSectors.length).toBeGreaterThan(0)
    expect(body.excludedSectors[0].reason).toBe('fetch_failed')
  })
})
