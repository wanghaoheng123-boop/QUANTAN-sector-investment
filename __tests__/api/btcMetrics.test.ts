/**
 * Q-247: funding rate and open interest come from OKX. Bybit gave the live site's servers no answer
 * (7 of 7 calls on 2026-12-25), so both were empty there. The interval and the resting rate come from OKX's reply and are never
 * assumed. Shapes as OKX sent them on 2026-12-25; the numbers are invented.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/api/rateLimit', () => ({ applyRateLimit: async () => null }))

const at = (hour: number) => String(Date.UTC(2026, 11, 25, hour))
const FUNDING = { fundingRate: '0.00004', interestRate: '0.0001', fundingTime: at(16), nextFundingTime: at(24), nextFundingRate: '' }
const reply = {
  'public/funding-rate': [FUNDING] as unknown[],
  'public/open-interest': [{ oi: '30', oiCcy: '3', oiUsd: '250000' }] as unknown[],
  'long-short-account-ratio': [['1798200000000', '1.5'], ['1798199700000', '9']] as unknown[],
}
let asked: string[] = []

async function metrics(change: Partial<typeof reply> = {}, times = 1) {
  vi.resetModules()
  asked = []
  const data = { ...reply, ...change }
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    asked.push(url)
    const rows = Object.entries(data).find(([path]) => url.includes(path))?.[1]
    return Response.json(rows ? { code: '0', msg: '', data: rows } : { code: '51001', msg: 'no such instrument', data: [] })
  }))
  const { GET } = await import('@/app/api/crypto/btc/metrics/route')
  let body: unknown
  for (let i = 0; i < times; i++) body = await (await GET(new Request('http://localhost/api/crypto/btc/metrics'))).json()
  return body as Record<string, unknown>
}

describe('GET /api/crypto/btc/metrics', () => {
  afterEach(() => vi.unstubAllGlobals())

  it.each([[1, 'the first answer'], [2, 'a stored one']])('gives every figure, in %s x %s', async (times) => {
    const body = await metrics({}, times)
    expect(body).toMatchObject({
      fundingRate: 0.00004, restingFundingRate: 0.0001, fundingIntervalHours: 8,
      // OKX calls the payment that is coming `fundingTime`, and the one after it `nextFundingTime`.
      nextFundingTime: '2026-12-25T16:00:00.000Z',
      openInterest: 250_000, longShortRatio: 1.5, longAccountPct: 0.6, shortAccountPct: 0.4, source: 'OKX',
    })
    expect(body.degraded).toBeUndefined()
    expect(asked).toHaveLength(3)
    expect(asked.every((url) => new URL(url).host === 'www.okx.com')).toBe(true)
  })

  it.each([
    ['no second time', { nextFundingTime: undefined }],
    ['an empty second time', { nextFundingTime: '' }],
    ['the same time twice', { nextFundingTime: at(16) }],
  ])('names no interval when OKX gives %s', async (_name, change) => {
    expect(await metrics({ 'public/funding-rate': [{ ...FUNDING, ...change }] })).toMatchObject({ fundingRate: 0.00004, fundingIntervalHours: null })
  })

  it.each([
    ['public/funding-rate', 'fundingRate', 'the funding rate'],
    ['public/open-interest', 'openInterest', 'open interest'],
    ['long-short-account-ratio', 'longShortRatio', 'the long/short ratio'],
  ])('without %s it says which figure is missing, keeps the others and does not store the answer', async (path, field, name) => {
    const body = await metrics({ [path]: undefined }, 2)
    expect(body).toMatchObject({ [field]: null, degraded: true, userMessage: `OKX did not give ${name}. Try again shortly.`, source: 'OKX' })
    expect(body._cached).not.toBe(true)
    expect(['fundingRate', 'openInterest', 'longShortRatio'].filter((key) => body[key] === null)).toEqual([field])
  })

  it('an empty text is no figure, not a zero', async () => {
    expect(await metrics({ 'public/funding-rate': [{ ...FUNDING, fundingRate: '', interestRate: '' }], 'public/open-interest': [{ oiUsd: '' }] }))
      .toMatchObject({ fundingRate: null, restingFundingRate: null, openInterest: null, degraded: true })
  })

  it('says so when OKX answers nothing', async () => {
    expect(await metrics({ 'public/funding-rate': undefined, 'public/open-interest': undefined, 'long-short-account-ratio': undefined }))
      .toMatchObject({ degraded: true, source: 'Unavailable', userMessage: 'OKX did not give the funding rate, open interest, the long/short ratio. Try again shortly.' })
  })
})
