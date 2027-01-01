/**
 * Q-215 — yahoo-finance2 checks an answer against a list of known values and throws all of it away
 * when one row has another. Seen from Yahoo on 2026-12-23: a price target that "Removes" (MSFT, JPM,
 * XOM, KO, INTC), which cost the page every figure. The real route and the real library on a fake
 * network. All figures are invented.
 */
import { afterEach, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/lib/api/rateLimit', () => ({ applyRateLimit: vi.fn(() => null) }))
afterEach(() => { vi.unstubAllGlobals() })

it('company data survives a row that the library does not know', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
    const { pathname } = new URL(String(input instanceof Request ? input.url : input))
    if (pathname === '/v1/test/getcrumb') return new Response('test-crumb')
    if (pathname.startsWith('/v10/finance/quoteSummary/')) {
      return Response.json({ quoteSummary: { error: null, result: [{
        summaryProfile: { sector: 'Technology', industry: 'Software', maxAge: 86400, companyOfficers: [] },
        upgradeDowngradeHistory: { maxAge: 86400, history: [
          { epochGradeDate: 1_797_000_000, firm: 'X', toGrade: 'Y', fromGrade: 'Z', action: 'main', priceTargetAction: 'Removes', currentPriceTarget: 0, priorPriceTarget: 1 },
        ] },
        earningsHistory: { maxAge: 86400, history: [] },
      }] } })
    }
    if (pathname.startsWith('/v')) return new Response('', { status: 500 })
    return new Response('<html></html>', { headers: { 'set-cookie': 'A3=test; Domain=.yahoo.com; Path=/; Max-Age=86400' } })
  })
  const { GET } = await import('@/app/api/fundamentals/[ticker]/route')

  const res = await GET(new NextRequest('http://localhost/api/fundamentals/TEST'), { params: Promise.resolve({ ticker: 'TEST' }) })

  expect(res.status).toBe(200)
  expect(JSON.stringify(await res.json())).toContain('Software')
})
