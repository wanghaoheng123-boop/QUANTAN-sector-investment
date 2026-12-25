// @vitest-environment jsdom
/** Q-252 — the buttons EMA, VWAP, BB, Fib and All on the Bitcoin chart changed their own colour and nothing else. */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import BtcPage from '@/app/crypto/btc/page'

const T0 = Date.UTC(2026, 2, 1) / 1000
const __SYNTHETIC__bars = Array.from({ length: 60 }, (_, i) => ({ time: T0 + i * 86_400, open: 100, high: 110, low: 90, close: 100, volume: 5 }))

vi.mock('next/dynamic', () => ({
  default: () => ({ indicators }: { indicators: Record<string, boolean> }) =>
    <p data-testid="lines">{Object.keys(indicators).filter((k) => indicators[k]).join(' ')}</p>,
}))
vi.mock('@/components/crypto/hooks/useBtcPriceWs', () => ({ useBtcPriceWs: () => ({ btcPrice: null, feed: null }) }))
vi.mock('@/components/crypto/hooks/useBtcKlineWs', () => ({ useBtcKlineWs: () => ({ wsConnected: false, connectKlineWs() {}, disconnectKlineWs() {} }) }))
vi.mock('@/components/crypto/hooks/useBtcCandles', () => ({
  useBtcCandles: () => ({ candles: __SYNTHETIC__bars, setCandles() {}, loading: false, fetchError: null, restFallbackNote: null, source: 'Kraken', fetchCandles() {}, candleCacheRef: { current: {} } }),
}))
afterEach(cleanup)

const lines = () => screen.getByTestId('lines').textContent
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }))

it('each button shows its own lines, and EMA goes back to the start', () => {
  render(<BtcPage />)
  expect(lines()).toBe('ema20 ema50 volSma')
  press('VWAP')
  expect(lines()).toBe('vwap volSma')
  press('BB')
  expect(lines()).toBe('bollingerBands volSma')
  press('Fib')
  expect(lines()).toBe('fibonacci volSma')
  press('All')
  expect(lines()).toMatch(/^ema\S+( ema\S+)+ vwap bollingerBands fibonacci volSma$/)
  press('EMA')
  expect(lines()).toBe('ema20 ema50 volSma')
})

it('the switches show what the button turned on, and still work one by one', () => {
  render(<BtcPage />)
  press('BB')
  expect(screen.getByRole('button', { name: /^BB\(20,2\)/ })).toHaveAttribute('aria-pressed', 'true')
  expect(screen.getByRole('button', { name: 'BB' })).toHaveAttribute('aria-pressed', 'true')
  press('Show EMA20')
  expect(lines()).toBe('ema20 bollingerBands volSma')
  expect(screen.getByRole('button', { name: 'BB' })).toHaveAttribute('aria-pressed', 'false')
})
