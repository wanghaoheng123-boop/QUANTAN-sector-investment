// @vitest-environment jsdom
/**
 * Q-260 — prices were rounded to whole dollars in five places. A Bitcoin price at the high of the
 * day could stand above that high, and the scale of the max-pain gauge read "$5" at both ends for
 * a $5 share. All numbers are invented.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import BtcHeader from '@/components/crypto/BtcHeader'
import BtcQuantLab from '@/components/crypto/BtcQuantLab'
import MaxPainGauge from '@/components/options/MaxPainGauge'
import TradeLog from '@/components/backtest/TradeLog'
import { LiveSignalsPanel } from '@/components/backtest/LiveSignalsPanel'

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

/** Every amount; two neighbouring boxes do not run together. */
const amounts = (box: HTMLElement) => box.innerHTML.replace(/<[^>]+>/g, ' ').match(/\$[\d,.]*\d|\$\w*/g) ?? []

describe('the scale of the max-pain gauge', () => {
  it.each([
    [5, ['$5.00', '$4.60', '$5.00', '$5.40']],
    [0.45, ['$0.4500', '$0.4140', '$0.4500', '$0.4860']],
    [1500, ['$1,500.00', '$1,380.00', '$1,500.00', '$1,620.00']],
  ])('at a price of %s', (spot, expected) => {
    expect(amounts(render(<MaxPainGauge maxPain={spot} spot={spot} />).container)).toEqual(expected)
  })
})

it('the high and low of the day are as exact as the Bitcoin price above them', () => {
  const at = (high24h: number | null, low24h: number | null) =>
    amounts(render(<BtcHeader btcPrice={{ price: 70_000.4, changePct24h: 1, high24h, low24h } as never} feed={null} />).container)
  expect(at(70_000.4, 69_000.55)).toEqual(['$70,000.40', '$70,000.40', '$69,000.55'])
  expect(at(null, null)).toEqual(['$70,000.40'])
})

it('the analysis of the Bitcoin chart gives every amount with cents', () => {
  vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new TypeError('not mocked'))))
  const __SYNTHETIC__candles = Array.from({ length: 260 }, (_, i) => {
    const close = 1000.25 + i * 0.5
    return { time: 1_700_000_000 + i * 86_400, open: close, high: close + 0.35, low: close - 0.4, close, volume: 10 }
  })
  const { container } = render(<BtcQuantLab candles={__SYNTHETIC__candles} />)
  fireEvent.click(screen.getByRole('button', { name: 'Analysis' }))
  const found = amounts(container)
  // VWAP, ATR, two averages, both ends of the range, two bands, the 200-day average.
  expect(found).toHaveLength(9)
  for (const amount of found) expect(amount).toMatch(/^\$[\d,]+\.\d\d$/)
  expect(found).toContain('$0.85') // ATR: from the close of a bar to the high of the next
})

it('the live signals give the price with cents', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({
    instruments: [
      { ticker: 'AAA', sector: 'X', price: 16.49, changePct: 1, action: 'HOLD' },
      { ticker: 'BBB', sector: 'X', price: null, changePct: null, action: 'HOLD' },
    ],
  })))
  render(<LiveSignalsPanel />)
  const row = (await screen.findByText('AAA')).closest('tr')!
  expect(amounts(row)).toEqual(['$16.49'])
  expect(amounts(screen.getByText('BBB').closest('tr')!)).toEqual([])
})

it('the value of a trade has two decimals, like its prices', () => {
  const trade = { ticker: 'AAA', date: '2024-01-02', action: 'BUY', entryPrice: 10.5, exitPrice: 11, pnlPct: 0.05, shares: 7, value: 1234.5678, regime: 'X', dipSignal: 'X', confidence: 50 }
  expect(amounts(render(<TradeLog trades={[trade] as never} />).container)).toEqual(['$10.50', '$11.00', '$1,234.57'])
})
