/**
 * Q-312 — on 2 January 2027 Yahoo gave our server the volume of the whole day in the newest minute of four futures,
 * and a true one to another computer at the same time. The bar stood a thousand times above all others.
 * Every number is invented.
 */
import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { withoutDayVolume } from '@/lib/data/yahooBars'

const minute = (i: number, volume: number | null) => ({ time: 1_800_000_000 + i * 60, open: 5, high: 6, low: 4, close: 5, volume })
const ten = Array.from({ length: 10 }, (_, i) => minute(i, 20))
const newest = (...bars: ReturnType<typeof minute>[]) => withoutDayVolume([...ten, ...bars]).at(-1)?.volume

describe('withoutDayVolume', () => {
  it('a newest bar above half the sum of its day has the volume of the day: unknown', () => {
    expect(newest(minute(10, 101))).toBeNull()
    expect(newest(minute(10, 100))).toBe(100)
  })

  it('changes nothing else', () => {
    const bars = [...ten, minute(10, 9000), minute(11, 30)]
    expect(withoutDayVolume(bars)).toEqual(bars)
    expect(withoutDayVolume([...ten, minute(10, 9000)]).slice(0, 10)).toEqual(ten)
    expect(withoutDayVolume([])).toEqual([])
  })

  it('needs ten earlier bars with a volume: the first ones of a day can be this uneven', () => {
    expect(withoutDayVolume([...ten.slice(1), minute(10, 9000)]).at(-1)?.volume).toBe(9000)
    expect(withoutDayVolume([...ten.slice(1), minute(9, null), minute(10, 9000)]).at(-1)?.volume).toBe(9000)
  })

  it('only the 24 hours before count', () => {
    const DAY = 1440
    expect(newest(minute(DAY, 101))).toBeNull()
    expect(newest(minute(DAY + 1, 101))).toBe(101)
  })
})

describe('the chart', () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-17T20:00:30Z') }); vi.resetModules() })
  afterEach(() => { vi.useRealTimers(); vi.doUnmock('yahoo-finance2') })

  it.each([
    ['1m', 'GC=F', null], ['3m', 'GC=F', 40], ['5m', 'GC=F', 90_000], ['1m', 'KO', 90_000],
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
