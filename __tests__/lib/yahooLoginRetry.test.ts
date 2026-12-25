/**
 * Q-215 — the Yahoo library logs in once and shares that request between all calls. Version
 * 3.13.2 also kept a failed login: every later quote of that server failed until it restarted.
 * This runs the real library on a fake network. The price is invented.
 */
import { expect, it, vi } from 'vitest'
import YahooFinance from 'yahoo-finance2'

it('a failed login is tried again by the next request', async () => {
  let online = false
  const asked: string[] = []
  const fetch = vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(String(input instanceof Request ? input.url : input))
    asked.push(url.pathname)
    if (!online) throw new TypeError('fetch failed')
    if (url.pathname === '/v1/test/getcrumb') return new Response('test-crumb')
    if (url.pathname === '/v7/finance/quote') {
      return Response.json({ quoteResponse: { error: null, result: [{
        symbol: 'TEST', quoteType: 'EQUITY', language: 'en-US', region: 'US', exchange: 'NMS', fullExchangeName: 'NasdaqGS', market: 'us_market',
        marketState: 'REGULAR', exchangeTimezoneName: 'America/New_York', exchangeTimezoneShortName: 'EST', gmtOffSetMilliseconds: -18_000_000,
        esgPopulated: false, tradeable: false, triggerable: true, customPriceAlertConfidence: 'HIGH', priceHint: 2, regularMarketPrice: 123,
        sourceInterval: 15, exchangeDataDelayedBy: 0,
      }] } })
    }
    return new Response('<html></html>', { headers: { 'set-cookie': 'A3=test; Domain=.yahoo.com; Path=/; Max-Age=86400' } })
  })
  const yahoo = new YahooFinance({ fetch: fetch as typeof globalThis.fetch, suppressNotices: ['yahooSurvey'] })

  await expect(yahoo.quote('TEST')).rejects.toThrow('fetch failed')
  online = true
  expect((await yahoo.quote('TEST')).regularMarketPrice).toBe(123)
  expect(asked).toContain('/v1/test/getcrumb')
})
