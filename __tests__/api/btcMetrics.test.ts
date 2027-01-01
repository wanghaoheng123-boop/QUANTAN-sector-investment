/**
 * Q-247: funding rate and open interest come from OKX. Bybit gave the live site's servers no answer
 * (7 of 7 calls on 2026-12-25), so both were empty there. The interval and the resting rate come from OKX's reply and are never
 * assumed. Shapes as OKX sent them on 2026-12-25; the numbers are invented.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/api/rateLimit', () => ({ applyRateLimit: async () => null }))

const at = (hour: number, minute = 0) => String(Date.UTC(2026, 11, 25, hour, minute))
const FUNDING = { fundingRate: '0.00004', interestRate: '0.0001', fundingTime: at(16), nextFundingTime: at(24), nextFundingRate: '', ts: at(13) }
const reply = {
  'public/funding-rate': [FUNDING] as unknown[],
  'public/open-interest': [{ oi: '30', oiCcy: '3', oiUsd: '250000', ts: at(13) }] as unknown[],
  'long-short-account-ratio': [[at(12, 55), '1.5'], [at(12, 50), '9']] as unknown[],
}
let asked: string[] = []

beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: Number(at(13)) }) })
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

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
  it.each([[1, 'the first answer'], [2, 'a stored one']])('gives every figure, in %s x %s', async (times) => {
    const body = await metrics({}, times)
    expect(body).toMatchObject({
      fundingRate: 0.00004, restingFundingRate: 0.0001, fundingIntervalHours: 8,
      // OKX calls the payment that is coming `fundingTime`, and the one after it `nextFundingTime`.
      nextFundingTime: '2026-12-25T16:00:00.000Z',
      openInterest: 250_000, longShortRatio: 1.5, longAccountPct: 0.6, shortAccountPct: 0.4, source: 'OKX',
      asOf: '2026-12-25T12:55:00.000Z', // the oldest of the three
    })
    expect(body.degraded).toBeUndefined()
    expect(asked).toEqual([
      'https://www.okx.com/api/v5/public/funding-rate?instId=BTC-USDT-SWAP',
      'https://www.okx.com/api/v5/public/open-interest?instType=SWAP&instId=BTC-USDT-SWAP',
      'https://www.okx.com/api/v5/rubik/stat/contracts/long-short-account-ratio?ccy=BTC',
    ])
  })

  // OKX publishes the resting rate for 8 hours. On 2026-12-25, 242 of 329 contracts on 4 hours stood at half of it, none at all of it.
  it('the resting rate is for one payment', async () => {
    expect(await metrics({ 'public/funding-rate': [{ ...FUNDING, nextFundingTime: at(20) }] })).toMatchObject({ fundingIntervalHours: 4, restingFundingRate: 0.00005 })
  })

  it.each([
    ['no second time', { nextFundingTime: undefined }],
    ['an empty second time', { nextFundingTime: '' }],
    ['the same time twice', { nextFundingTime: at(16) }],
    ['a first time of zero', { fundingTime: '0' }],
    ['a first time that is no date', { fundingTime: '9e15' }],
    ['no resting rate', { interestRate: undefined }],
  ])('with %s it keeps the rate and says what is missing', async (_name, change) => {
    const body = await metrics({ 'public/funding-rate': [{ ...FUNDING, ...change }] })
    expect(body).toMatchObject({ fundingRate: 0.00004, restingFundingRate: null, degraded: true, userMessage: 'OKX did not give the payment times or the resting rate. Try again shortly.' })
    expect([null, 8]).toContain(body.fundingIntervalHours)
  })

  it.each([
    ['public/funding-rate', [{ ...FUNDING, ts: at(12, 29) }], 'fundingRate', 'the funding rate'],
    ['public/open-interest', [{ oiUsd: '250000', ts: at(12, 29) }], 'openInterest', 'open interest'],
    ['long-short-account-ratio', [[at(12, 29), '1.5']], 'longShortRatio', 'the long/short ratio'],
    ['public/open-interest', [{ oiUsd: '250000' }], 'openInterest', 'open interest'],
    ['public/open-interest', [{ oiUsd: '0', ts: at(13) }], 'openInterest', 'open interest'],
    ['long-short-account-ratio', [[at(13), '-0.5']], 'longShortRatio', 'the long/short ratio'],
    ['public/open-interest', [{ oiUsd: '250000', ts: at(13, 2) }], 'openInterest', 'open interest'],
    ['public/funding-rate', [{ ...FUNDING, minFundingRate: '-0.003', maxFundingRate: '0.003', fundingRate: '0.004' }], 'fundingRate', 'the funding rate'],
    ['public/funding-rate', [{ ...FUNDING, minFundingRate: '-0.003', maxFundingRate: '0.003', fundingRate: '-0.004' }], 'fundingRate', 'the funding rate'],
  ])('%s with an old stamp, no stamp, a future stamp or an impossible value is missing: %j', async (path, rows, field, name) => {
    expect(await metrics({ [path]: rows })).toMatchObject({ [field]: null, degraded: true, userMessage: `OKX did not give ${name}. Try again shortly.` })
  })

  it('a funding row that is not current gives no resting rate and no payment time either', async () => {
    const old = { ...FUNDING, ts: at(12, 29) }
    expect(await metrics({ 'public/funding-rate': [old] })).toMatchObject({ fundingRate: null, restingFundingRate: null, fundingIntervalHours: null, nextFundingTime: null })
  })

  it('a rate inside the limits that OKX sends with it is shown', async () => {
    expect(await metrics({ 'public/funding-rate': [{ ...FUNDING, minFundingRate: '-0.003', maxFundingRate: '0.003', fundingRate: '-0.003' }] })).toMatchObject({ fundingRate: -0.003, restingFundingRate: 0.0001 })
  })

  it.each([[429, 2], [404, 1]])('after HTTP %i it asks %i time(s)', async (status, tries) => {
    vi.resetModules()
    const call = vi.fn(async (_url: string) => new Response('', { status }))
    vi.stubGlobal('fetch', call)
    const { GET } = await import('@/app/api/crypto/btc/metrics/route')
    await GET(new Request('http://localhost/api/crypto/btc/metrics'))
    expect(call.mock.calls.filter(([url]) => url.includes('open-interest'))).toHaveLength(tries)
  })

  it('a call that hangs holds the other figures back for 11 seconds at most', async () => {
    const limits: number[] = []
    vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => { limits.push(ms); return AbortSignal.abort(new DOMException('late', 'TimeoutError')) })
    vi.resetModules()
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => { init.signal!.throwIfAborted() }))
    const { GET } = await import('@/app/api/crypto/btc/metrics/route')
    expect(await (await GET(new Request('http://localhost/api/crypto/btc/metrics'))).json()).toMatchObject({ degraded: true, source: 'Unavailable', asOf: null })
    expect(limits).toEqual(Array(6).fill(5_000)) // three figures, two tries each
    vi.restoreAllMocks()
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
    expect(await metrics({ 'public/funding-rate': [{ ...FUNDING, fundingRate: '', interestRate: '' }], 'public/open-interest': [{ oiUsd: '', ts: at(13) }] }))
      .toMatchObject({ fundingRate: null, restingFundingRate: null, openInterest: null, degraded: true })
  })

  it('says so when OKX answers nothing', async () => {
    expect(await metrics({ 'public/funding-rate': undefined, 'public/open-interest': undefined, 'long-short-account-ratio': undefined }))
      .toMatchObject({ degraded: true, source: 'Unavailable', userMessage: 'OKX did not give the funding rate, open interest, the long/short ratio. Try again shortly.' })
  })
})
