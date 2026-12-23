/**
 * Q-177 — trailing P/E through the real route handler and the real builder
 * (only Yahoo is mocked). The builder's own tests pass whatever they hand it, so
 * they could not see that the ROUTE never supplied the field: the tile showed a
 * dash in production while the fixtures carried a P/E Yahoo does not send.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const { quoteMock, quoteSummaryMock, chartMock } = vi.hoisted(() => ({
  quoteMock: vi.fn(),
  quoteSummaryMock: vi.fn(),
  chartMock: vi.fn(),
}))

vi.mock('yahoo-finance2', () => ({
  default: class YahooFinance {
    quote = quoteMock
    quoteSummary = quoteSummaryMock
    chart = chartMock
  },
}))
vi.mock('@/lib/api/rateLimit', () => ({ applyRateLimit: vi.fn(() => null) }))
vi.mock('@/lib/api/reliability', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/api/reliability')>(),
  withRetry: vi.fn((fn: () => Promise<unknown>) => fn()),
}))

import { GET } from '@/app/api/fundamentals/[ticker]/route'

/** __SYNTHETIC__ fixture: a deterministic 320-session daily series. */
function chart() {
  const quotes = []
  let level = 100
  for (let i = 0; i < 320; i++) {
    level *= 1 + 0.0015 + Math.sin(i * 0.7) * 0.004
    quotes.push({ date: new Date(Date.UTC(2024, 0, 1) + i * 86400_000), open: level, high: level + 0.4, low: level - 0.4, close: level, volume: 1e6 })
  }
  return { __SYNTHETIC__: true, quotes, meta: { currency: 'USD' } }
}

/** __SYNTHETIC__ fixture: no trailingPE in defaultKeyStatistics, as Yahoo answers. */
const SUMMARY = {
  __SYNTHETIC__: true,
  summaryProfile: { longName: 'X Corp', sector: 'Technology', industry: 'Software' },
  financialData: { freeCashflow: 8e9, targetMeanPrice: 180, financialCurrency: 'USD' },
  defaultKeyStatistics: { sharesOutstanding: 1e9, forwardEps: 8, forwardPE: 18.75, trailingEps: 6 },
}

async function get(ticker: string) {
  const res = await GET(new NextRequest(new URL(`/api/fundamentals/${ticker}`, 'http://localhost:3000')), { params: Promise.resolve({ ticker }) })
  expect(res.status).toBe(200)
  return res.json()
}

beforeEach(() => {
  vi.clearAllMocks()
  chartMock.mockResolvedValue(chart())
  quoteSummaryMock.mockResolvedValue(SUMMARY)
})

describe('fundamentals route — trailing P/E reaches the response', () => {
  it('a profitable company: the quote row’s trailing P/E', async () => {
    quoteMock.mockResolvedValue({ __SYNTHETIC__: true, regularMarketPrice: 150, currency: 'USD', quoteType: 'EQUITY', trailingPE: 25, epsTrailingTwelveMonths: 6 })
    const body = await get('ACME')
    expect(body.market.trailingPE).toBe(25)
    expect(body.trailingPEUnavailableReason).toBeNull()
  })

  it('a loss-maker: null with "negative earnings"', async () => {
    quoteMock.mockResolvedValue({ __SYNTHETIC__: true, regularMarketPrice: 150, currency: 'USD', quoteType: 'EQUITY', epsTrailingTwelveMonths: -3 })
    const body = await get('LOSS')
    expect(body.market.trailingPE).toBeNull()
    expect(body.trailingPEUnavailableReason).toBe('negative earnings')
  })

  it('a fund: the P/E is in the payload, and the score still has no total', async () => {
    quoteSummaryMock.mockResolvedValue({ __SYNTHETIC__: true, defaultKeyStatistics: {} })
    quoteMock.mockResolvedValue({ __SYNTHETIC__: true, regularMarketPrice: 150, currency: 'USD', quoteType: 'ETF', trailingPE: 21, epsTrailingTwelveMonths: 7 })
    const body = await get('FUND')
    expect(body.market.trailingPE).toBe(21)
    expect(body.researchScore.total).toBeNull()
  })

  it('quote() fails: 200, "quote unavailable", and the forward P/E is still scored', async () => {
    quoteMock.mockRejectedValue(new Error('quote down'))
    const body = await get('ACME')
    expect(body.market.trailingPE).toBeNull()
    expect(body.trailingPEUnavailableReason).toBe('quote unavailable')
    expect(body.researchScore.pillars[0].state).toBe('observed')
  })

  it('no price-derived anchor and a stated source for the trailing P/E', async () => {
    quoteMock.mockResolvedValue({ __SYNTHETIC__: true, regularMarketPrice: 150, currency: 'USD', quoteType: 'EQUITY', trailingPE: 25, epsTrailingTwelveMonths: 6 })
    const body = await get('ACME')
    expect(body.anchors.forwardEarningsHeuristic).toBeNull()
    expect(body.forwardEarningsAnchorRefusal).toMatch(/is the current price again/)
    expect(body.dataLineage.sources.join('\n')).toMatch(/Yahoo Finance quote: .*trailing P\/E/)
  })
})
