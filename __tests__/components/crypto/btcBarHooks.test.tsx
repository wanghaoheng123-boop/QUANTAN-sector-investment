// @vitest-environment jsdom
/**
 * Q-231 — the Bitcoin page keeps one series per timeframe, in order.
 *
 * The live stream's opening message repeats bars the page already has. They were
 * appended, so the last bars stood in the array twice and RSI, ATR and the
 * averages were computed over them. And after a change of timeframe the old bars
 * stayed under the new label, with the new stream's bars behind them.
 */
import { act, render, renderHook, screen, waitFor } from '@testing-library/react'
import { useRef, useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import BtcChartPanel from '@/components/crypto/BtcChartPanel'
import { useBtcCandles } from '@/components/crypto/hooks/useBtcCandles'
import { useBtcKlineWs } from '@/components/crypto/hooks/useBtcKlineWs'

const DAY = 86_400
const T0 = Date.UTC(2026, 2, 1) / 1000
const bar = (time: number, close: number) => ({ time, open: 100, high: 130, low: 90, close, volume: 5 })
const daily = [0, 1, 2, 3].map((i) => bar(T0 + i * DAY, 100 + i))
const hourly = [0, 1, 2].map((i) => bar(T0 + 3 * DAY + i * 3600, 110 + i))

class FakeSocket {
  static all: FakeSocket[] = []
  sent: string[] = []
  onopen?: () => void
  onmessage?: (e: { data: string }) => void
  onclose?: () => void
  constructor() { FakeSocket.all.push(this) }
  send(m: string) { this.sent.push(m) }
  /** The browser reports a close that the page asked for as well. */
  close() { this.onclose?.() }
  bars(type: 'snapshot' | 'update', rows: { time: number; close: number }[]) {
    this.onmessage?.({
      data: JSON.stringify({
        channel: 'ohlc', type,
        data: rows.map((r) => ({ ...bar(r.time, r.close), interval_begin: new Date(r.time * 1000).toISOString() })),
      }),
    })
  }
}

/** The two hooks wired as app/crypto/btc/page.tsx wires them. */
function usePage() {
  const [range, setRange] = useState('1d')
  const rangeRef = useRef(range)
  rangeRef.current = range
  const candles = useBtcCandles()
  const stream = useBtcKlineWs({ activeRangeRef: rangeRef, candleCacheRef: candles.candleCacheRef, setCandles: candles.setCandles, onHole: candles.fetchCandles })
  return {
    ...candles,
    show(interval: string) {
      setRange(interval)
      rangeRef.current = interval
      candles.fetchCandles(interval)
      stream.connectKlineWs(interval)
    },
  }
}

let answer: (url: string, init?: RequestInit) => Promise<Response>
const ourServer = (url: string) => url.includes('/api/crypto/btc')

beforeEach(() => {
  FakeSocket.all = []
  vi.stubGlobal('WebSocket', FakeSocket)
  vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => answer(String(url), init)))
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const socket = () => FakeSocket.all.at(-1)!

describe('one series per timeframe', () => {
  it('bars the stream repeats replace the ones on the page; none stands there twice', async () => {
    answer = async () => Response.json({ candles: daily })
    const { result } = renderHook(usePage)
    act(() => result.current.show('1d'))
    await waitFor(() => expect(result.current.candles).toEqual(daily))

    act(() => socket().bars('snapshot', [...daily.slice(1, 3), { ...daily[3], close: 125 }]))
    expect(result.current.candles).toEqual([...daily.slice(0, 3), bar(daily[3].time, 125)])

    act(() => socket().bars('update', [{ time: T0 + 4 * DAY, close: 126 }]))
    expect(result.current.candles.map((c) => c.time)).toEqual([0, 1, 2, 3, 4].map((i) => T0 + i * DAY))
    expect(result.current.candleCacheRef.current.get('1d')).toEqual(result.current.candles)
  })

  it('every bar of the opening message is used, so a gap since the last load is filled', async () => {
    answer = async () => Response.json({ candles: daily.slice(0, 1) })
    const { result } = renderHook(usePage)
    act(() => result.current.show('1d'))
    await waitFor(() => expect(result.current.candles).toHaveLength(1))
    const missed = [1, 2, 3, 4, 5].map((i) => bar(T0 + i * DAY, 110 + i))
    act(() => socket().bars('snapshot', missed))
    expect(result.current.candles).toEqual([daily[0], ...missed])
  })

  it('a new timeframe never shows, or mixes with, the bars of the old one', async () => {
    let release = (_: Response) => {}
    answer = async () => Response.json({ candles: daily })
    const { result } = renderHook(usePage)
    act(() => result.current.show('1d'))
    await waitFor(() => expect(result.current.candles).toEqual(daily))

    answer = () => new Promise((done) => { release = done })
    act(() => result.current.show('1h'))
    expect(result.current.candles).toEqual([])
    act(() => socket().bars('snapshot', hourly))
    expect(result.current.candles).toEqual(hourly)
    // A last message of the closed daily stream.
    act(() => FakeSocket.all[0].bars('update', [{ time: T0 + 4 * DAY, close: 126 }]))
    expect(result.current.candles).toEqual(hourly)
    await act(async () => release(Response.json({ candles: hourly })))
    expect(result.current.candles).toEqual(hourly)

    act(() => result.current.show('1d'))
    expect(result.current.candles).toEqual(daily)
  })

  it('kept bars come back with their exchange and their note', async () => {
    answer = async () => Response.json({ candles: daily, source: 'Coinbase', note: 'Kraken did not answer.' })
    const { result } = renderHook(usePage)
    act(() => result.current.show('1d'))
    await waitFor(() => expect(result.current.source).toBe('Coinbase'))
    answer = async () => Response.json({ candles: hourly, source: 'Kraken' })
    act(() => result.current.show('1h'))
    expect(result.current.source).toBeNull() // nothing on show yet
    await waitFor(() => expect(result.current.source).toBe('Kraken'))
    expect(result.current.restFallbackNote).toBeNull()

    answer = () => new Promise(() => {})
    act(() => result.current.show('1d'))
    expect(result.current).toMatchObject({ candles: daily, source: 'Coinbase', restFallbackNote: 'Kraken did not answer.' })
  })
})

describe('when our own server does not answer', () => {
  const T = Math.floor(Date.now() / 1000 / DAY) * DAY
  const row = (i: number) => [T - i * DAY, '100', '130', '90', '110', '105', '5', 9]

  it('the page asks the exchanges itself, with the same check of the bar length', async () => {
    answer = async (url) => {
      if (ourServer(url)) return Response.json({ error: 'down' }, { status: 400 })
      expect(url).toContain('api.kraken.com')
      expect(url).toContain('interval=1440')
      return Response.json({ error: [], result: { XXBTZUSD: [row(2), row(1), row(0)], last: 0 } })
    }
    const { result } = renderHook(usePage)
    act(() => result.current.show('1d'))
    await waitFor(() => expect(result.current.candles).toHaveLength(3))
    expect(result.current.restFallbackNote).toBe('Our server could not supply the bars. These come directly from Kraken.')
    expect(result.current.fetchError).toBeNull()
    act(() => socket().bars('update', [{ time: T, close: 111 }]))
    expect(result.current.candles.map((c) => c.close)).toEqual([110, 110, 111])
  })

  describe('a server or an exchange that stays silent', () => {
    const silent = (init?: RequestInit) => new Promise<Response>((_, reject) => {
      init!.signal!.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
    })
    const later = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })
    beforeEach(() => { vi.useFakeTimers({ now: T * 1000 + 3_600_000 }) })
    afterEach(() => { vi.useRealTimers() })

    it('is given 12 seconds, once; then the next source is asked', async () => {
      const asked: string[] = []
      answer = async (url, init) => {
        asked.push(new URL(url, 'http://localhost').host)
        if (url.includes('coinbase')) return Response.json([2, 1, 0].map((i) => [T - i * DAY, 90, 130, 100, 110, 5]).reverse())
        return silent(init)
      }
      const { result } = renderHook(usePage)
      act(() => result.current.show('1d'))
      await later(11_900)
      expect(asked).toEqual(['localhost'])
      await later(200)
      expect(asked).toEqual(['localhost', 'api.kraken.com'])
      await later(12_000)
      expect(asked).toEqual(['localhost', 'api.kraken.com', 'api.exchange.coinbase.com'])
      expect(result.current.candles).toHaveLength(3)
      expect(result.current.restFallbackNote).toMatch(/directly from Coinbase/)
      expect(result.current.loading).toBe(false)
    })

    it('when nobody answers, the page says so', async () => {
      answer = (_, init) => silent(init)
      const { result } = renderHook(usePage)
      act(() => result.current.show('1d'))
      await later(36_100)
      expect(result.current.fetchError).toBe('Our server did not answer.')
      expect(result.current.loading).toBe(false)
    })

    it('a change of timeframe cancels the request, without a message', async () => {
      let first: AbortSignal | null | undefined
      answer = (_, init) => { first ??= init!.signal; return silent(init) }
      const { result } = renderHook(usePage)
      act(() => result.current.show('1d'))
      await later(5_000)
      answer = async () => Response.json({ candles: hourly })
      expect(first!.aborted).toBe(false)
      act(() => result.current.show('1h'))
      expect(first!.aborted).toBe(true)
      await later(40_000)
      expect(result.current.candles).toEqual(hourly)
      expect(result.current.fetchError).toBeNull()
      expect(result.current.restFallbackNote).toBeNull()
    })
  })

  it('a change of timeframe between two tries cancels the second one', async () => {
    vi.useFakeTimers()
    const signals: AbortSignal[] = []
    answer = async (url, init) => {
      if (url.includes('interval=1d')) signals.push(init!.signal!)
      return url.includes('interval=1h') ? Response.json({ candles: hourly }) : Response.json({}, { status: 500 })
    }
    const { result } = renderHook(usePage)
    act(() => result.current.show('1d'))
    await act(async () => { await vi.advanceTimersByTimeAsync(100) })
    act(() => result.current.show('1h'))
    await act(async () => { await vi.advanceTimersByTimeAsync(3_000) })
    vi.useRealTimers()
    expect(signals.slice(1).every((s) => s.aborted)).toBe(true)
    expect(result.current.candles).toEqual(hourly)
  })

  it('bars of another length are not shown; the error is', async () => {
    answer = async (url) => {
      if (ourServer(url)) return Response.json({ userMessage: 'No bars.' }, { status: 400 })
      return Response.json({ error: [], result: { XXBTZUSD: [row(8), row(4), row(0)], last: 0 } })
    }
    const { result } = renderHook(usePage)
    act(() => result.current.show('1d'))
    await waitFor(() => expect(result.current.fetchError).toBe('No bars.'))
    expect(result.current.candles).toEqual([])
  })
})

describe('the live stream', () => {
  it.each([['1m', 1], ['5m', 5], ['15m', 15], ['1h', 60], ['4h', 240], ['1d', 1440], ['1w', 10080]])(
    'asks for %s bars',
    (interval, minutes) => {
      answer = () => new Promise(() => {})
      const { result } = renderHook(usePage)
      act(() => result.current.show(interval))
      act(() => socket().onopen?.())
      expect(JSON.parse(socket().sent[0]).params.interval).toBe(minutes)
    },
  )

  it.each([['after it broke off', true], ['while it runs', false]])('stopped %s, it does not come back', (_, broken) => {
    vi.useFakeTimers()
    const { result } = renderHook(() => useBtcKlineWs({ activeRangeRef: { current: '1d' }, candleCacheRef: { current: new Map() }, setCandles: () => {}, onHole: () => {} }))
    act(() => result.current.connectKlineWs('1d'))
    if (broken) act(() => socket().onclose?.())
    act(() => result.current.disconnectKlineWs())
    act(() => { vi.advanceTimersByTime(10_000) })
    vi.useRealTimers()
    expect(FakeSocket.all).toHaveLength(1)
  })

  // Q-241: the opening message holds ten bars. After a longer break the bars between are missing.
  it.each([
    ['asks for the bars at once when some are missing before the first new one', [5, 6], 2],
    ['asks for nothing when the first new bar follows the last one', [4, 5], 1],
    ['asks for nothing when bars are repeated', [2, 3, 4], 1],
  ])('%s', async (_name, days, requests) => {
    answer = async () => Response.json({ candles: daily, source: 'Kraken' })
    const { result } = renderHook(usePage)
    act(() => result.current.show('1d'))
    await waitFor(() => expect(result.current.candles).toEqual(daily))
    const asked = () => vi.mocked(fetch).mock.calls.length
    expect(asked()).toBe(1)
    act(() => socket().bars('snapshot', days.map((d) => ({ time: T0 + d * DAY, close: 120 }))))
    // The next message follows the first, so one hole is one request.
    act(() => socket().bars('update', [{ time: T0 + days.at(-1)! * DAY, close: 121 }]))
    expect(asked()).toBe(requests)
    await waitFor(() => expect(result.current.loading).toBe(false))
  })

  it('is not opened for months: Kraken has none', () => {
    answer = () => new Promise(() => {})
    const { result } = renderHook(usePage)
    act(() => result.current.show('1M'))
    expect(FakeSocket.all).toHaveLength(0)
  })
})

describe('the chart names its bars', () => {
  it.each([['1m', '1-minute bars'], ['1M', 'monthly bars'], ['1d', 'daily bars']])('%s: %s', (activeRange, words) => {
    render(
      <BtcChartPanel
        candles={[]} loading={false} fetchError={null} restFallbackNote={null} wsConnected={false}
        activeRange={activeRange} indicatorConfig={{}} activeIndicator="ema" onIndicatorPresetChange={() => {}}
        vis={{} as never} onVisToggle={() => {}}
      />,
    )
    expect(screen.getByText(words)).toBeTruthy()
  })
})
