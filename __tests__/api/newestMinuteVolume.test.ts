/**
 * Q-312 — on 2 January 2027 Yahoo gave our server the volume of the whole session in the newest minute of 25 of 51
 * futures, and the true one to another computer at the same time. In gold that bar was 68 times the tallest other one.
 * Every number is invented.
 */
import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { withoutDayVolume } from '@/lib/data/yahooBars'

const at = (time: string, i: number, volume: number | null) => ({ time: Date.parse(time) / 1000 + i * 60, open: 5, high: 6, low: 4, close: 5, volume })
/** Ten minutes of 20 each, from a moment on. */
const ten = (time: string) => Array.from({ length: 10 }, (_, i) => at(time, i, 20))
const NIGHT = '2027-01-15T08:00Z'
const volumes = (bars: ReturnType<typeof at>[], instrumentType = 'FUTURE') => withoutDayVolume(bars, { instrumentType }).map(({ volume }) => volume)
const twenties = Array.from({ length: 10 }, () => 20)

describe('withoutDayVolume', () => {
  it('a newest bar above 0.9 times the rest of its session has the volume of the session: unknown', () => {
    expect(volumes([...ten(NIGHT), at(NIGHT, 10, 181)])).toEqual([...twenties, null])
    expect(volumes([...ten(NIGHT), at(NIGHT, 10, 180)])).toEqual([...twenties, 180])
  })

  // Cocoa: the last row of a session often has no volume, and then the one before it had that of the session.
  it('judges the newest bar that has a volume', () => {
    expect(volumes([...ten(NIGHT), at(NIGHT, 10, 9000), at(NIGHT, 11, null), at(NIGHT, 12, null)])).toEqual([...twenties, null, null, null])
  })

  it('leaves older bars, prices and other instruments as they are', () => {
    const bars = [...ten(NIGHT), at(NIGHT, 10, 9000), at(NIGHT, 11, 30)]
    expect(withoutDayVolume(bars, { instrumentType: 'FUTURE' })).toEqual(bars)
    expect(withoutDayVolume(bars.slice(0, 11), { instrumentType: 'FUTURE' })).toEqual([...bars.slice(0, 10), { ...bars[10], volume: null }])
    expect(volumes(bars.slice(0, 11), 'EQUITY')).toEqual([...twenties, 9000])
    expect(volumes([])).toEqual([])
    expect(volumes([at(NIGHT, 0, null)])).toEqual([null])
  })

  it('needs ten other bars with a volume: the first ones of a session can be this uneven', () => {
    expect(volumes([...ten(NIGHT).slice(1), at(NIGHT, 10, 9000)]).at(-1)).toBe(9000)
    expect(volumes([at(NIGHT, 0, null), ...ten(NIGHT).slice(1), at(NIGHT, 10, 9000)]).at(-1)).toBe(9000)
  })

  // A session begins at 18:00 in New York: with the day before, most of an evening's wrong volumes would pass.
  it.each([['winter', '2027-01-14T22:50Z', '2027-01-14T23:00Z'], ['summer', '2026-07-14T21:50Z', '2026-07-14T22:00Z']])('compares with its own session only, in %s', (_name, before, start) => {
    const busy = ten(before).map((bar) => ({ ...bar, volume: 50_000 }))
    expect(volumes([...busy, ...ten(start), at(start, 10, 9000)]).at(-1)).toBeNull()
    expect(volumes([...busy, ...ten(start).slice(1), at(start, 10, 9000)]).at(-1)).toBe(9000)
  })
})

describe('the chart', () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-17T20:00:30Z') }); vi.resetModules() })
  afterEach(() => { vi.useRealTimers(); vi.doUnmock('yahoo-finance2') })

  it.each([
    ['1m', 'GC=F', null], ['3m', 'GC=F', null], ['5m', 'GC=F', 90_000], ['1m', 'KO', 90_000],
  ])('%s of %s: the newest volume', async (range, ticker, volume) => {
    const step = { '1m': 60, '3m': 60, '5m': 300 }[range]! * 1000
    // The last of three minutes ends at 20:00.
    const end = Date.parse('2026-12-17T20:00Z') - step
    const quotes = Array.from({ length: 60 }, (_, i) => ({ date: new Date(end - (59 - i) * step), open: 5, high: 6, low: 4, close: 5, volume: i === 59 ? 90_000 : 20 }))
    vi.doMock('yahoo-finance2', () => ({ default: class { chart = async () => ({ quotes, meta: { instrumentType: ticker === 'KO' ? 'EQUITY' : 'FUTURE', currency: 'USD', exchangeTimezoneName: 'America/New_York' } }) } }))
    const { GET } = await import('@/app/api/chart/[ticker]/route')
    const res = await GET(new NextRequest(`http://localhost/api/chart/${encodeURIComponent(ticker)}?range=${range}`), { params: Promise.resolve({ ticker }) })
    const { candles } = await res.json()
    expect(candles.at(-1).volume).toBe(volume)
    expect(candles.at(-2).volume).toBe(range === '3m' ? 60 : 20)
  })
})
