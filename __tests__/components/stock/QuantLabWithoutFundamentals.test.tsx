// @vitest-environment jsdom
/**
 * Q-214 — futures, currency pairs and money market funds have prices and no company figures. Yahoo
 * then answers 404 "No fundamentals data found", and the whole Quant Lab showed an error, its
 * technicals included. The real route and the real library on a fake network; prices are invented.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { NextRequest } from 'next/server'
import QuantLabPanel from '@/components/stock/QuantLabPanel'

vi.mock('@/lib/api/rateLimit', () => ({ applyRateLimit: vi.fn(() => null) }))

const DAY = 86_400
const notFound = { status: 404, body: { quoteSummary: { result: null, error: { code: 'Not Found', description: 'No fundamentals data found for symbol: GC=F' } } } }
let asked: string[] = []

function __SYNTHETIC__chart(bars: number) {
  const last = Math.floor(Date.now() / 1000 / DAY) * DAY - DAY
  const closes = Array.from({ length: bars }, (_, i) => 100 + 5 * Math.sin(i / 9) + i / 50)
  const session = { timezone: 'EST', start: last, end: last + DAY - 60, gmtoffset: -18_000 }
  return { chart: { error: null, result: [{
    meta: {
      currency: 'USD', symbol: 'GC=F', exchangeName: 'CMX', instrumentType: 'FUTURE', firstTradeDate: 967_608_000,
      regularMarketTime: last, regularMarketPrice: 100, gmtoffset: -18_000, timezone: 'EST', exchangeTimezoneName: 'America/New_York',
      priceHint: 1, currentTradingPeriod: { pre: session, regular: session, post: session }, dataGranularity: '1d', range: '', validRanges: ['1d'],
    },
    timestamp: closes.map((_, i) => last - (bars - 1 - i) * DAY),
    indicators: { quote: [{ open: closes, high: closes.map((c) => c + 1), low: closes.map((c) => c - 1), close: closes, volume: closes.map(() => 1000) }], adjclose: [{ adjclose: closes }] },
  }] } }
}

function yahoo({ summary = notFound as { status: number; body: unknown }, bars = 300 } = {}) {
  vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
    const { pathname } = new URL(String(input instanceof Request ? input.url : input), 'http://localhost')
    asked.push(pathname)
    if (pathname === '/v1/test/getcrumb') return new Response('test-crumb')
    if (pathname.startsWith('/v10/finance/quoteSummary/')) return Response.json(summary.body, { status: summary.status })
    if (pathname.startsWith('/v8/finance/chart/') && bars > 0) return Response.json(__SYNTHETIC__chart(bars))
    if (pathname.startsWith('/v')) return new Response('', { status: 500 })
    return new Response('<html></html>', { headers: { 'set-cookie': 'A3=test; Domain=.yahoo.com; Path=/; Max-Age=86400' } })
  })
}

async function answer() {
  const { GET } = await import('@/app/api/fundamentals/[ticker]/route')
  const res = await GET(new NextRequest('http://localhost/api/fundamentals/GC=F'), { params: Promise.resolve({ ticker: 'GC=F' }) })
  // The quote and the yearly tables always fail here, after a retry, and the route may answer before
  // that. A test that ends first leaves them running, and their message reaches a worker that is closing.
  await waitFor(() => {
    const said = vi.mocked(console.warn).mock.calls.join()
    for (const load of ['quote', 'statements']) expect(said).toContain(`fundamentals.${load}_fetch_failed`)
  }, { timeout: 5000 })
  return res
}

beforeEach(() => {
  asked = []
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

it('a security without company figures keeps its technicals, and the panel says what is missing', async () => {
  yahoo()
  const res = await answer()
  expect(res.status).toBe(200)
  const body = await res.json()
  expect(body).toMatchObject({ noFundamentals: true, market: { trailingPE: null }, balances: [], incomes: [] })
  expect(body.technicals.rsi14).toEqual(expect.any(Number))
  // The answer is final: asking a second time costs time and changes nothing.
  expect(asked.filter((path) => path.includes('quoteSummary'))).toHaveLength(1)

  vi.stubGlobal('fetch', async () => Response.json(body))
  render(<QuantLabPanel ticker="GC=F" />)
  const note = /Yahoo has no company figures for GC=F/
  expect(await screen.findByText(note)).toBeInTheDocument()
  // The time is that of our own download. It says nothing about the age of a price.
  expect(screen.getByText(/^Loaded: just now/)).toBeInTheDocument()
  for (const tab of ['Financials', 'Valuation']) {
    fireEvent.click(screen.getByText(tab))
    expect(screen.getByText(note)).toBeInTheDocument()
  }
  fireEvent.click(screen.getByText('Technicals & RS'))
  await waitFor(() => expect(screen.queryByText(note)).toBeNull())
})

it('a security with company figures does not get the note', async () => {
  yahoo({ summary: { status: 200, body: { quoteSummary: { error: null, result: [{ summaryProfile: { sector: 'Technology', maxAge: 86400, companyOfficers: [] } }] } } } })
  expect(await (await answer()).json()).toMatchObject({ noFundamentals: false, narrative: { sector: 'Technology' } })
})

it('without prices either there is nothing to show: the load fails', async () => {
  yahoo({ bars: 0 })
  expect((await answer()).status).toBe(502)
})

it.each([
  ['an outage', { status: 500, body: {} }],
  ['a refusal', { status: 429, body: { quoteSummary: { result: null, error: { code: 'Too Many Requests', description: 'Too Many Requests' } } } }],
  ['an unknown symbol', { status: 404, body: { quoteSummary: { result: null, error: { code: 'Not Found', description: 'Quote not found for symbol: GC=F' } } } }],
])('%s is not taken for "no company figures"', async (_name, summary) => {
  yahoo({ summary })
  expect((await answer()).status).toBe(502)
})
