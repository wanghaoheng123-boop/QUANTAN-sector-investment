/** Q-230 — the Financials tab's figures through the real route. Every number is invented. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const { quoteMock, quoteSummaryMock, chartMock } = vi.hoisted(() => ({ quoteMock: vi.fn(), quoteSummaryMock: vi.fn(), chartMock: vi.fn() }))
vi.mock('yahoo-finance2', () => ({ default: class { quote = quoteMock; quoteSummary = quoteSummaryMock; chart = chartMock } }))
vi.mock('@/lib/api/rateLimit', () => ({ applyRateLimit: vi.fn(() => null) }))

import { GET } from '@/app/api/fundamentals/[ticker]/route'

const figure = (type: string, raw: number) => ({ meta: { type: [type] }, [type]: [{ asOfDate: '2025-12-31', currencyCode: 'USD', reportedValue: { raw } }] })
const fetchMock = vi.fn()
async function get() {
  const res = await GET(new NextRequest('http://localhost/api/fundamentals/X.SA'), { params: Promise.resolve({ ticker: 'X.SA' }) })
  expect(res.status).toBe(200)
  return res.json()
}

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock)
  fetchMock.mockImplementation(async () => Response.json({ __SYNTHETIC__: true, timeseries: { result: [
    figure('annualTotalAssets', 900), figure('annualGrossProfit', 40), figure('annualCostOfRevenue', 60), figure('annualNetIncome', 7),
  ] } }))
  chartMock.mockResolvedValue({ __SYNTHETIC__: true, quotes: [], meta: { currency: 'BRL' } })
  quoteMock.mockResolvedValue({ __SYNTHETIC__: true, quoteType: 'EQUITY', regularMarketPrice: 50, currency: 'BRL', forwardPE: 10, trailingPE: 12, priceToBook: 2 })
  quoteSummaryMock.mockResolvedValue({
    __SYNTHETIC__: true,
    financialData: { financialCurrency: 'BRL', freeCashflow: 5e8, debtToEquity: 40, returnOnEquity: 0.2 },
    defaultKeyStatistics: { sharesOutstanding: 1e8, impliedSharesOutstanding: 1e8 },
    // As Yahoo answers since 2024: dates, half of the income figures, zeros for the rest.
    incomeStatementHistory: { incomeStatementHistory: [{ endDate: new Date('2025-12-31T00:00:00Z'), totalRevenue: 39, grossProfit: 0, netIncome: 6 }] },
    balanceSheetHistory: { balanceSheetStatements: [{ endDate: new Date('2025-12-31T00:00:00Z') }] },
  })
})
afterEach(() => vi.unstubAllGlobals())

it('has the date, the currency and the figures of each year', async () => {
  const body = await get()
  expect(body.incomes).toEqual([{ endDate: '2025-12-31', revenue: 100, grossProfit: 40, netIncome: 7 }])
  expect(body.balances).toEqual([expect.objectContaining({ endDate: '2025-12-31', totalAssets: 900, longTermDebt: null })])
  // The company data say BRL; the statements themselves say USD.
  expect(body.statementsCurrency).toBe('USD')
  expect(body.statementsNote).toBeNull()
  expect(body.dataLineage.sources.join(' ')).toMatch(/fundamentals-timeseries/)
})

it("a bank's revenue comes from the older service when both agree", async () => {
  fetchMock.mockImplementation(async () => Response.json({ __SYNTHETIC__: true, timeseries: { result: [figure('annualOperatingRevenue', 40), figure('annualNetIncome', 7)] } }))
  expect((await get()).incomes).toEqual([{ endDate: '2025-12-31', revenue: 39, grossProfit: null, netIncome: 7 }])
})

it('a failed statement call costs only the statements', async () => {
  const good = await get()
  fetchMock.mockImplementation(async () => new Response('no', { status: 500 }))
  const body = await get()
  expect(body).toMatchObject({ incomes: [], balances: [], statementsNote: expect.stringMatching(/could not be loaded/) })
  for (const part of ['market', 'health', 'dcf', 'researchScore', 'anchors']) expect(body[part], part).toEqual(good[part])
})
