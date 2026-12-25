// @vitest-environment jsdom
/**
 * Q-250 — the VWAP card summed from the first loaded candle, so the same price stood above the
 * average on one timeframe button and below it on another. Prices are invented.
 */
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import BtcQuantLab from '@/components/crypto/BtcQuantLab'

const __SYNTHETIC__candles = (closes: number[], volume: number) =>
  closes.map((close, i) => ({ time: 1_700_000_000 + i * 86_400, open: close, high: close, low: close, close, volume }))

/** The card: its label, its value and the words below it. */
function card(closes: number[], volume = 10): string {
  vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new TypeError('not mocked'))))
  render(<BtcQuantLab candles={__SYNTHETIC__candles(closes, volume)} />)
  fireEvent.click(screen.getByRole('button', { name: 'Analysis' }))
  const text = screen.getByText('VWAP (20 bars)').parentElement!.textContent!
  cleanup()
  return text
}

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const recent = [...Array<number>(19).fill(1000), 1100]

it('reads the same however many older candles are loaded', () => {
  const short = card(recent)
  expect(short).toContain('$1,005')
  expect(short).toContain('ABOVE VWAP')
  expect(card([...Array<number>(280).fill(3000), ...recent])).toBe(short)
})

it('without volume there is no average: a dash, no direction', () => {
  const text = card(recent, 0)
  expect(text).toContain('—')
  expect(text).toContain('INSUFFICIENT DATA')
  expect(text).not.toMatch(/ABOVE|BELOW/)
})
