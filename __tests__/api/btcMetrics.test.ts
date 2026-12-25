/** Q-174: the funding interval comes from Bybit's reply and is never assumed. */
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/api/rateLimit', () => ({ applyRateLimit: async () => null }))

async function metrics(ticker: Record<string, string> | null, asked = 1) {
  vi.resetModules()
  vi.stubGlobal('fetch', vi.fn(async (url: string) =>
    url.includes('/v5/market/tickers')
      ? new Response(JSON.stringify(ticker ? { retCode: 0, result: { list: [ticker] } } : { retCode: 10001 }))
      : new Response('{}'),
  ))
  const { GET } = await import('@/app/api/crypto/btc/metrics/route')
  let body: unknown
  for (let i = 0; i < asked; i++) body = await (await GET(new Request('http://localhost/api/crypto/btc/metrics'))).json()
  return body
}

describe('GET /api/crypto/btc/metrics', () => {
  afterEach(() => vi.unstubAllGlobals())

  it.each([[1, 'the first answer'], [2, 'a stored one']])('passes on the interval and the time of the next payment, in %s x %s', async (asked) => {
    const ticker = { fundingRate: '0.0001', fundingIntervalHour: '4', nextFundingTime: String(Date.UTC(2026, 11, 25, 16)) }
    expect(await metrics(ticker, asked)).toMatchObject({ fundingRate: 0.0001, fundingIntervalHours: 4, nextFundingTime: '2026-12-25T16:00:00.000Z' })
  })

  it.each([
    ['none', { fundingRate: '0.0001' }],
    ['an empty one', { fundingRate: '0.0001', fundingIntervalHour: '' }],
    ['zero', { fundingRate: '0.0001', fundingIntervalHour: '0' }],
    ['text', { fundingRate: '0.0001', fundingIntervalHour: 'eight' }],
  ])('says null when Bybit names %s', async (_name, ticker) => {
    expect(await metrics(ticker)).toMatchObject({ fundingRate: 0.0001, fundingIntervalHours: null })
  })

  it('says null when Bybit does not answer', async () => {
    expect(await metrics(null)).toMatchObject({ degraded: true, fundingRate: null, fundingIntervalHours: null })
  })
})
