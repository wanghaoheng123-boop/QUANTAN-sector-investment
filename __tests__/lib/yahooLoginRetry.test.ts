/**
 * Q-215 — the Yahoo library logs in once and shares that request between all calls. Version
 * 3.13.2 also kept a failed login: every later quote of that server failed until it restarted.
 * Q-222 — it also takes whatever text comes with status 200 for the login code, and keeps it.
 * This runs the real library, with our options, on a fake network. The price is invented.
 */
import { afterEach, expect, it, vi } from 'vitest'
import YahooFinance from 'yahoo-finance2'
import { yahooOptions } from '@/lib/data/yahooOptions'

afterEach(() => { vi.unstubAllGlobals() })

// One case for all: the library keeps its login as long as it is loaded.
it('a failed login is tried again by the next request, also when the failure looks like an answer', async () => {
  const CODE = 'aB1.c/D-_e\\u002F'.padEnd(64, 'x') // unusual and long, and still a code
  let login: (() => Response) | null = null
  const asked: string[] = []
  vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
    const url = new URL(String(input instanceof Request ? input.url : input))
    asked.push(url.pathname)
    if (!login) throw new TypeError('fetch failed')
    if (url.pathname === '/v1/test/getcrumb') return login()
    if (url.pathname === '/v7/finance/quote') {
      if (url.searchParams.get('crumb') !== CODE) return Response.json({ finance: { result: null, error: { code: 'Unauthorized', description: 'Invalid Crumb' } } }, { status: 401 })
      return Response.json({ quoteResponse: { error: null, result: [{
        symbol: 'TEST', quoteType: 'EQUITY', language: 'en-US', region: 'US', exchange: 'NMS', fullExchangeName: 'NasdaqGS', market: 'us_market',
        marketState: 'REGULAR', exchangeTimezoneName: 'America/New_York', exchangeTimezoneShortName: 'EST', gmtOffSetMilliseconds: -18_000_000,
        esgPopulated: false, tradeable: false, triggerable: true, customPriceAlertConfidence: 'HIGH', priceHint: 2, regularMarketPrice: 123,
        sourceInterval: 15, exchangeDataDelayedBy: 0,
      }] } })
    }
    return new Response('<html></html>', { headers: { 'set-cookie': 'A3=test; Domain=.yahoo.com; Path=/; Max-Age=86400' } })
  })
  const yahoo = new YahooFinance(yahooOptions)

  await expect(yahoo.quote('TEST')).rejects.toThrow('fetch failed')
  for (const text of ['<html></html>', 'Too Many Requests', 'Unauthorized\n', '{"finance":{"result":null}}', 'x'.repeat(65)]) {
    login = () => new Response(text)
    await expect(yahoo.quote('TEST'), text).rejects.toThrow('Failed to get crumb')
  }
  login = () => new Response(CODE)
  expect((await yahoo.quote('TEST')).regularMarketPrice).toBe(123)
  expect(asked).toContain('/v1/test/getcrumb')
})
