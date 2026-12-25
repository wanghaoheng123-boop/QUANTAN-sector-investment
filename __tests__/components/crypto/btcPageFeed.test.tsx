// @vitest-environment jsdom
/** Q-236 — the Quant Lab tab computes over the same live bars as the chart. The feed used to stop when it opened. Prices invented. */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import BtcPage from '@/app/crypto/btc/page'

vi.mock('@/components/crypto/BtcChartPanel', () => ({ default: () => null }))
vi.mock('@/components/crypto/hooks/useBtcPriceWs', () => ({ useBtcPriceWs: () => ({ btcPrice: null, feed: null }) }))

const DAY = 86_400
const T0 = Date.UTC(2026, 2, 1) / 1000
const __SYNTHETIC__bars = Array.from({ length: 60 }, (_, i) => ({ time: T0 + i * DAY, open: 100, high: 900, low: 90, close: 100 + (i % 2), volume: 5 }))
const LAST = __SYNTHETIC__bars[59]

class FakeSocket {
  static open: FakeSocket[] = []
  onmessage?: (e: { data: string }) => void
  constructor() { FakeSocket.open.push(this) }
  send() {}
  close() { FakeSocket.open = FakeSocket.open.filter((s) => s !== this) }
}
let barRequests = 0
let barsWork = true
let source = 'Kraken'

beforeEach(() => {
  vi.useFakeTimers()
  FakeSocket.open = []
  barRequests = 0
  barsWork = true
  source = 'Kraken'
  vi.stubGlobal('WebSocket', FakeSocket)
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (/\/api\/crypto\/btc\?/.test(url)) {
      barRequests++
      if (barsWork) return Response.json({ candles: __SYNTHETIC__bars, source })
    }
    return Response.json({ userMessage: 'Kraken and Coinbase did not answer.' }, { status: 400 })
  }))
  for (const level of ['warn', 'error'] as const) vi.spyOn(console, level).mockImplementation(() => {})
})
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

const settle = (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })
const rsi = () => Number(/^RSI\(14\)([\d.]+)/.exec(screen.getByText('RSI(14)').parentElement!.textContent!)![1])

async function openQuantLab() {
  render(<BtcPage />)
  await settle()
  fireEvent.click(screen.getByRole('tab', { name: 'Quant Lab' }))
  await settle()
  fireEvent.click(screen.getByRole('button', { name: 'Analysis' }))
}

it('a new price from the stream changes the indicators while the Quant Lab is open', async () => {
  await openQuantLab()
  expect(rsi()).toBeLessThan(60)
  expect(FakeSocket.open).toHaveLength(1)
  act(() => FakeSocket.open[0].onmessage!({ data: JSON.stringify({
    channel: 'ohlc', data: [{ ...LAST, close: 800, interval_begin: new Date(LAST.time * 1000).toISOString() }],
  }) }))
  expect(rsi()).toBeGreaterThan(90)
})

it('the bars are asked for again every 75 seconds on both tabs, and a change of tab asks for nothing', async () => {
  await openQuantLab()
  expect(barRequests).toBe(1)
  await settle(76_000)
  expect(barRequests).toBe(2)
  fireEvent.click(screen.getByRole('tab', { name: 'Chart' }))
  await settle()
  expect(barRequests).toBe(2)
  await settle(75_000)
  expect(barRequests).toBe(3)
  expect(FakeSocket.open).toHaveLength(1)
})

it('a gap between the bars and the stream makes the page ask for the bars again (Q-241)', async () => {
  await openQuantLab()
  const send = (days: number) => act(() => FakeSocket.open[0].onmessage!({ data: JSON.stringify({
    channel: 'ohlc', data: [{ ...LAST, interval_begin: new Date((LAST.time + days * DAY) * 1000).toISOString() }],
  }) }))
  send(1)
  await settle()
  expect(barRequests).toBe(1)
  send(4)
  await settle()
  expect(barRequests).toBe(2)
})

it('when the bars cannot be renewed, the Quant Lab says so', async () => {
  await openQuantLab()
  expect(screen.queryByText(/could not be renewed/)).toBeNull()
  barsWork = false
  await settle(90_000)
  expect(screen.getByText('The price bars could not be renewed: Kraken and Coinbase did not answer.')).toBeInTheDocument()
  expect(rsi()).toBeLessThan(60)
})

it('nor into bars the browser fetched from Coinbase itself', async () => {
  const today = Math.floor(Date.now() / 1000 / DAY) * DAY
  vi.stubGlobal('fetch', vi.fn(async (url: string) => String(url).includes('coinbase')
    ? Response.json(Array.from({ length: 60 }, (_, i) => [today - i * DAY, 90, 900, 100, 101, 5]))
    : Response.json({}, { status: 503 })))
  render(<BtcPage />)
  await settle()
  expect(FakeSocket.open).toHaveLength(1)
  await settle(3_000)
  expect(FakeSocket.open).toHaveLength(0)
})

it('Kraken\'s stream is not mixed into bars from Coinbase, whose volumes are several times larger', async () => {
  source = 'Coinbase'
  await openQuantLab()
  expect(FakeSocket.open).toHaveLength(0)
  source = 'Kraken'
  await settle(76_000)
  expect(FakeSocket.open).toHaveLength(1)
  expect(barRequests).toBe(2)
})
