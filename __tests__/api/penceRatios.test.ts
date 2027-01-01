/**
 * Q-229 — through the real route: a price in pence next to earnings in pounds. Yahoo's
 * defaultKeyStatistics divides the two as they are, so its ratios are 100 times too high;
 * its quote has them right. Every number is invented.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const { quoteMock, quoteSummaryMock, chartMock } = vi.hoisted(() => ({ quoteMock: vi.fn(), quoteSummaryMock: vi.fn(), chartMock: vi.fn() }))
vi.mock('yahoo-finance2', () => ({ default: class { quote = quoteMock; quoteSummary = quoteSummaryMock; chart = chartMock } }))
vi.mock('@/lib/api/rateLimit', () => ({ applyRateLimit: vi.fn(() => null) }))

import { GET } from '@/app/api/fundamentals/[ticker]/route'

const summary = (financialCurrency: string) => ({
  __SYNTHETIC__: true,
  summaryProfile: { sector: 'Energy', industry: 'Oil' },
  financialData: { financialCurrency, returnOnEquity: 0.2 },
  defaultKeyStatistics: { forwardEps: 0.5, forwardPE: 1000, priceToBook: 200, enterpriseValue: 7e9 },
})
const quote = { __SYNTHETIC__: true, quoteType: 'EQUITY', marketCap: 9e9, regularMarketPrice: 500, currency: 'GBp', forwardPE: 10, trailingPE: 12, priceToBook: 2 }

async function get(ticker = 'X.L') {
  const res = await GET(new NextRequest(`http://localhost/api/fundamentals/${ticker}`), { params: Promise.resolve({ ticker }) })
  expect(res.status).toBe(200)
  return res.json()
}

beforeEach(() => {
  chartMock.mockResolvedValue({ __SYNTHETIC__: true, quotes: [], meta: { currency: 'GBp' } })
  quoteSummaryMock.mockResolvedValue(summary('GBP'))
  quoteMock.mockResolvedValue(quote)
})

describe('a share quoted in pence', () => {
  it('has the ratios of the quote, and a score that does not call it expensive', async () => {
    const body = await get()
    expect(body.market).toMatchObject({ forwardPE: 10, priceToBook: 2 })
    expect(body.marketGaps).toEqual([])
    expect(body.researchScore.pillars[0]).toMatchObject({ state: 'observed', detail: expect.not.stringMatching(/high multiple/i) })
  })
  it('has no value from earnings per share: they are in the reporting currency', async () => {
    expect((await get()).anchors.forwardEarningsHeuristic).toBeNull()
    quoteMock.mockResolvedValue({ ...quote, currency: 'USD' })
    expect((await get()).anchors.forwardEarningsHeuristic).toBeNull()
    quoteMock.mockResolvedValue({ ...quote, currency: 'GBP' })
    expect((await get()).anchors.forwardEarningsHeuristic).toBe(5)
  })
  it('without a quote shows no ratio, not the wrong one', async () => {
    quoteMock.mockRejectedValue(new Error('down'))
    expect((await get()).market).toMatchObject({ forwardPE: null, priceToBook: null })
  })
  it('a price in Israeli agorot with a report in dollars has no forward P/E: Yahoo does not convert that one', async () => {
    quoteMock.mockResolvedValue({ ...quote, currency: 'ILA' })
    quoteSummaryMock.mockResolvedValue(summary('USD'))
    const body = await get()
    expect(body.market).toMatchObject({ forwardPE: null, trailingPE: null })
    expect(body.researchScore.pillars[0].state).not.toBe('observed')
    quoteSummaryMock.mockResolvedValue(summary('ILS'))
    expect((await get()).market).toMatchObject({ forwardPE: 10, trailingPE: quote.trailingPE })
  })
  // Its P/E would be that of what it holds, and the score rates one company.
  it('a fund gets no P/E and no score from one', async () => {
    quoteMock.mockResolvedValue({ ...quote, quoteType: 'ETF' })
    const body = await get()
    expect(body.market).toMatchObject({ trailingPE: null, forwardPE: null })
    expect(body.researchScore.pillars[0].state).toBe('missing')
  })
  it('pence and pounds are one currency; pounds and dollars are not', async () => {
    quoteMock.mockResolvedValue({ ...quote, trailingPE: undefined })
    expect((await get()).market.priceToBook).toBe(2)
    quoteSummaryMock.mockResolvedValue(summary('USD'))
    expect(await get()).toMatchObject({ market: { priceToBook: null }, marketGaps: expect.arrayContaining([expect.stringMatching(/^No P\/B: .*another currency/)]) })
  })
  it('a figure that does not fit P/E times return on equity is refused with the reason', async () => {
    quoteMock.mockResolvedValue({ ...quote, priceToBook: 30 })
    expect(await get()).toMatchObject({ market: { priceToBook: null }, marketGaps: expect.arrayContaining([expect.stringMatching(/does not fit its own P\/E/)]) })
  })
  // Yahoo has a market value for a few of them, so the name counts too.
  it.each([['X', undefined], ['X-PD', 9e9]])('a preferred share gets neither P/B nor enterprise value: %s, market value %s', async (ticker, marketCap) => {
    quoteMock.mockResolvedValue({ ...quote, marketCap })
    const body = await get(ticker)
    expect(body.market).toMatchObject({ priceToBook: null, enterpriseValue: null, trailingPE: null, forwardPE: null })
    expect(body.marketGaps).toEqual([expect.stringMatching(/^No P\/B: .*preferred share/), expect.stringMatching(/^No enterprise value: .*preferred share/)])
    // Also when Yahoo sends no P/B to refuse.
    quoteMock.mockResolvedValue({ ...quote, marketCap, priceToBook: undefined })
    expect((await get(ticker)).market.enterpriseValue).toBeNull()
  })
  it.each(['BRK-B', 'X-P.L', 'PD', 'X-PD.CO'])('%s is not taken for one', async (ticker) => {
    expect((await get(ticker)).market).toMatchObject({ priceToBook: 2, enterpriseValue: 7e9 })
  })
  it('enterprise value: only when debt and market value are in one currency and count the same shares', async () => {
    const reason = expect.stringMatching(/^No enterprise value: /)
    expect((await get()).market.enterpriseValue).toBe(7e9)
    quoteSummaryMock.mockResolvedValue(summary('USD'))
    expect(await get()).toMatchObject({ market: { enterpriseValue: null }, marketGaps: expect.arrayContaining([reason]) })
    // The same currency, but a book value per share that belongs to another share: so does the share count.
    quoteSummaryMock.mockResolvedValue(summary('GBP'))
    quoteMock.mockResolvedValue({ ...quote, priceToBook: 30 })
    expect(await get()).toMatchObject({ market: { enterpriseValue: null }, marketGaps: expect.arrayContaining([reason]) })
  })
  it('an enterprise value Yahoo did not send needs no explanation', async () => {
    quoteSummaryMock.mockResolvedValue({ ...summary('USD'), defaultKeyStatistics: {} })
    expect((await get()).marketGaps.filter((g: string) => /enterprise/.test(g))).toEqual([])
  })
})
