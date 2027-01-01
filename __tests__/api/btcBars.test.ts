/**
 * Q-231 — /api/crypto/btc: a bar is as long as its label says.
 *
 * CoinGecko chooses its own bar length: the page's "1D" bars were four days
 * long, "1H" four hours, "5m" and "15m" thirty minutes, and "1M" was daily bars.
 * RSI, ATR and the averages were computed on them. No test looked at the time
 * between two bars.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Every test asks from the same address.
vi.mock('@/lib/api/rateLimit', () => ({ applyRateLimit: async () => null }))

const DAY = 86_400
/** 2026-03-11 (a Wednesday) 10:20 UTC. */
const NOW = Date.UTC(2026, 2, 11, 10, 20) / 1000

type Bar = { time: number; open: number; high: number; low: number; close: number; volume: number }

/** `count` bars of `seconds`, the last one still open. Invented prices, a different volume per bar. */
const bars = (seconds: number, count: number): Bar[] =>
  Array.from({ length: count }, (_, i) => {
    const close = 100 + (i % 7)
    return { time: Math.floor(NOW / seconds) * seconds - (count - 1 - i) * seconds, open: 101, high: 120 + ((i * 7) % 11), low: 90 - ((i * 5) % 13), close, volume: 2 + i }
  })

const kraken = (rows: Bar[]) => ({
  error: [],
  result: { XXBTZUSD: rows.map((b) => [b.time, `${b.open}`, `${b.high}`, `${b.low}`, `${b.close}`, '100', `${b.volume}`, 5]), last: 1 },
})
/** Newest first, as Coinbase sends them. */
const coinbase = (rows: Bar[]) => rows.map((b) => [b.time, b.low, b.high, b.open, b.close, b.volume]).reverse()

type Exchange = (url: URL) => unknown
/** Each refuses a length it does not have, as the real ones do. */
const krakenOk: Exchange = (u) => {
  const minutes = Number(u.searchParams.get('interval'))
  return [1, 5, 15, 30, 60, 240, 1440, 10080, 21600].includes(minutes)
    ? kraken(bars(minutes * 60, 721))
    : { error: ['EGeneral:Invalid arguments'] }
}
const coinbaseOk: Exchange = (u) => {
  const seconds = Number(u.searchParams.get('granularity'))
  return [60, 300, 900, 3600, 21600, 86400].includes(seconds)
    ? coinbase(bars(seconds, 300))
    : { message: 'Unsupported granularity' }
}
const down: Exchange = () => { throw new Error('down') }

const asked: string[] = []
function exchanges(k: Exchange, c: Exchange) {
  vi.stubGlobal('fetch', vi.fn(async (input: string) => {
    const url = new URL(input)
    asked.push(url.hostname)
    if (url.hostname === 'api.kraken.com') return Response.json(k(url))
    if (url.hostname === 'api.exchange.coinbase.com') return Response.json(c(url))
    // CoinGecko's own choice for a year of history: four days a bar, volume unknown.
    return Response.json(bars(4 * DAY, 92).map((b) => [b.time * 1000, b.open, b.high, b.low, b.close]))
  }))
}

async function get(interval: string, limit = 500) {
  const { GET } = await import('@/app/api/crypto/btc/route')
  const { NextRequest } = await import('next/server')
  const res = await GET(new NextRequest(`http://localhost/api/crypto/btc?interval=${interval}&limit=${limit}`))
  return { status: res.status, body: await res.json() as { interval: string; candles: Bar[]; source: string; note?: string; userMessage?: string } }
}
const steps = (c: Bar[]) => [...new Set(c.slice(1).map((b, i) => b.time - c[i].time))]

beforeEach(() => {
  asked.length = 0
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW * 1000)
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

const LENGTHS = { '1m': 60, '5m': 300, '15m': 900, '1h': 3600, '4h': 4 * 3600, '1d': DAY, '1w': 7 * DAY } as const

describe.each(Object.entries(LENGTHS))('%s bars', (interval, seconds) => {
  it('come from Kraken, the exchange of the live stream, with that length and real volume', async () => {
    exchanges(krakenOk, coinbaseOk)
    const { status, body } = await get(interval)
    expect(status).toBe(200)
    expect(body.interval).toBe(interval)
    expect(body.source).toBe('Kraken')
    expect(body.note).toBeUndefined()
    expect(body.candles).toHaveLength(500)
    expect(steps(body.candles)).toEqual([seconds])
    expect(body.candles.at(-1)).toEqual(bars(seconds, 721).at(-1))
    expect(asked).toEqual(['api.kraken.com'])
  })

  it('have the same length from Coinbase when Kraken is down, and the page is told', async () => {
    exchanges(down, coinbaseOk)
    const { status, body } = await get(interval)
    expect(status).toBe(200)
    expect(body.source).toBe('Coinbase')
    expect(body.note).toMatch(/Coinbase/)
    expect(body.candles.length).toBeGreaterThan(40)
    expect(steps(body.candles)).toEqual([seconds])
    // Same starting points as Kraken's, whose weeks begin on Thursdays.
    expect(body.candles.at(-1)!.time).toBe(bars(seconds, 1)[0].time)
  })

  it('are refused when an exchange sends another length', async () => {
    exchanges(() => kraken(bars(seconds * 4, 100)), coinbaseOk)
    expect((await get(interval)).body.source).toBe('Coinbase')
    exchanges(() => kraken(bars(seconds / 2, 100)), () => coinbase(bars(4 * DAY, 100)))
    const { status, body } = await get(interval)
    expect(status).toBe(503)
    expect(body.candles).toBeUndefined()
    expect(body.userMessage).not.toMatch(/CoinGecko/)
  })
})

describe('months', () => {
  it('are calendar months grouped from daily bars, without a cut-off first one', async () => {
    exchanges(krakenOk, coinbaseOk)
    const { body } = await get('1M')
    const starts = body.candles.map((c) => new Date(c.time * 1000).toISOString())
    // 721 days back from 11 March 2026 is 21 March 2024: that month is incomplete.
    expect(starts[0]).toBe('2024-04-01T00:00:00.000Z')
    expect(starts.at(-1)).toBe('2026-03-01T00:00:00.000Z')
    expect(starts).toHaveLength(24)

    const days = bars(DAY, 721).filter((d) => new Date(d.time * 1000).toISOString().startsWith('2026-02'))
    expect(days).toHaveLength(28)
    expect(body.candles.at(-2)).toEqual({
      time: days[0].time,
      open: days[0].open,
      high: Math.max(...days.map((d) => d.high)),
      low: Math.min(...days.map((d) => d.low)),
      close: days.at(-1)!.close,
      volume: days.reduce((sum, d) => sum + d.volume, 0),
    })
  })

  it('counts the limit in months, not in the days they are made of', async () => {
    exchanges(krakenOk, coinbaseOk)
    expect((await get('1M', 12)).body.candles).toHaveLength(12)
  })

  it('refuses months made of anything but days', async () => {
    exchanges(() => kraken(bars(4 * DAY, 200)), down)
    expect((await get('1M')).status).toBe(503)
  })
})

describe('what an exchange may send', () => {
  it('Coinbase puts low and high before open and close', async () => {
    exchanges(down, coinbaseOk)
    expect((await get('1h')).body.candles).toEqual(bars(3600, 300))
  })

  it('bars of two lengths in one answer are refused: the page had four-day bars with daily ones behind them', async () => {
    const mixed = bars(DAY, 100)
    mixed[50] = { ...mixed[50], time: mixed[50].time - 6 * 3600 }
    exchanges(() => kraken(mixed), down)
    expect((await get('1d')).status).toBe(503)
  })

  it('a month whose first day is missing still starts on the 1st', async () => {
    const feb1 = Date.UTC(2026, 1, 1) / 1000
    exchanges(() => kraken(bars(DAY, 721).filter((b) => b.time !== feb1)), down)
    expect((await get('1M')).body.candles.at(-2)!.time).toBe(feb1)
  })

  it('minutes without a trade are missing, not a different length', async () => {
    exchanges(() => kraken(bars(60, 721).filter((_, i) => i % 5 !== 0)), down)
    const { status, body } = await get('1m')
    expect(status).toBe(200)
    expect(steps(body.candles)).toEqual([60, 120])
  })

  it('rows that are not a price bar are left out', async () => {
    const good = bars(3600, 50)
    const answer = kraken(good)
    const rows = answer.result.XXBTZUSD as unknown[]
    rows.push(null, ['x'], [NOW, '1', '0.5', '0.4', '1', '1', '1', 1], [NOW, null, null, null, null, null, null, 0])
    exchanges(() => answer, down)
    expect((await get('1h')).body.candles).toEqual(good)
  })

  it.each([
    ['an error', { error: ['EGeneral:Too many requests'], result: {} }],
    ['nothing', { error: [], result: { XXBTZUSD: [], last: 1 } }],
    ['one bar', kraken(bars(DAY, 1))],
    ['another shape', 'maintenance'],
  ])('%s from Kraken is not an answer: Coinbase is asked', async (_, answer) => {
    exchanges(() => answer, coinbaseOk)
    expect((await get('1d')).body.source).toBe('Coinbase')
  })

  it('the log names the reason Kraken gave', async () => {
    exchanges(() => ({ error: ['EGeneral:Too many requests'], result: {} }), coinbaseOk)
    await get('1d')
    expect(console.warn).toHaveBeenCalledWith('[btc] no 1d bars from Kraken:', 'EGeneral:Too many requests')
  })
})
