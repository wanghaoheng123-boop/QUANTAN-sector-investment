// @vitest-environment jsdom
/**
 * Q-260 — prices were rounded to whole dollars in four places. A Bitcoin price at the high of the
 * day could stand above that high, and the scale of the max-pain gauge read "$5" at both ends for
 * a $5 share. All numbers are invented.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import BtcHeader from '@/components/crypto/BtcHeader'
import BtcQuantLab from '@/components/crypto/BtcQuantLab'
import GexChart from '@/components/options/GexChart'
import MaxPainGauge from '@/components/options/MaxPainGauge'
import TradeLog from '@/components/backtest/TradeLog'
import { LiveSignalsPanel } from '@/components/backtest/LiveSignalsPanel'

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

/** Every amount; two neighbouring boxes do not run together. */
const amounts = (box: HTMLElement) => box.innerHTML.replace(/<[^>]+>/g, ' ').match(/\$[\d,.]*\d|\$\w*/g) ?? []

describe('the scale of the max-pain gauge', () => {
  it.each([
    [5, 4.5, ['$4.50', '$4.60', '$5.00', '$5.40']],
    [0.45, 0.5, ['$0.5000', '$0.4140', '$0.4500', '$0.4860']],
    [1500, 1450, ['$1,450.00', '$1,380.00', '$1,500.00', '$1,620.00']],
  ])('at a price of %s: max pain, low end, price, high end', (spot, maxPain, expected) => {
    expect(amounts(render(<MaxPainGauge maxPain={maxPain} spot={spot} />).container)).toEqual(expected)
  })
})

it('the GEX panel, on the same tab as the gauge, writes prices the same way', () => {
  const gex = { strikeGex: [{ strike: 0.5, gex: 10 }], totalGex: 10, coverage: 1, zeroGammaLevels: [], zeroGammaReason: null, zeroGammaRange: null }
  const panel = (part: object, spot: number) => {
    const { container } = render(<GexChart gex={{ ...gex, ...part } as never} spot={spot} />)
    return [amounts(container), container.querySelector('svg[role="img"]')!.getAttribute('aria-label')]
  }
  expect(panel({ zeroGammaLevel: 1450 }, 1500)).toEqual([expect.arrayContaining(['$1,450.00', '$1,500.00']), expect.stringMatching(/flip at \$1,450\.00\. Spot \$1,500\.00\.$/)])
  const searched = (lo: number, hi: number) => panel({ zeroGammaLevel: null, zeroGammaReason: 'range_not_covered', zeroGammaRange: { lo, hi } }, 0.45)
  expect(searched(0.4512, 0.4534)[0]).toEqual(expect.arrayContaining(['$0.4512', '$0.4534', '$0.4500']))
  expect(searched(0.45, 0.45)[1]).toContain('not searched')
})

it('the high and low of the day are as exact as the Bitcoin price above them', () => {
  const at = (high24h: number | null, low24h: number | null) =>
    amounts(render(<BtcHeader btcPrice={{ price: 70_000.4, changePct24h: 1, high24h, low24h } as never} feed={null} />).container)
  expect(at(70_000.4, 69_000.55)).toEqual(['$70,000.40', '$70,000.40', '$69,000.55'])
  expect(at(70_900.6, 69_000.55)).toEqual(['$70,000.40', '$70,900.60', '$69,000.55'])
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
  const text = container.innerHTML.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')
  // Closes rise by 0.50 a day to 1129.75; an average of n of them stands 0.25 * (n - 1) lower.
  const last = 1000.25 + 259 * 0.5
  const average = (n: number) => `$${(last - 0.25 * (n - 1)).toLocaleString('en-US', { minimumFractionDigits: 2 })}`
  expect(text).toContain(`VWAP (20 bars) $${(last - 4.75 - 0.05 / 3).toLocaleString('en-US', { maximumFractionDigits: 2 })}`)
  expect(text).toContain('ATR(14) $0.85') // from the close of a bar to the high of the next
  expect(text).toMatch(/EMA20 \$1,125\.\d\d · EMA50 \$1,117\.\d\d/) // an EMA of n lags like an average of n
  expect(text).toContain('range ($1,120.25–$1,129.75)')
  expect(text).toContain('Upper: $1,130.92 · Lower: $1,119.08') // 1125 ± 2 * 0.5 * sqrt(20 * 21 / 12)
  expect(text).toContain(`200DMA: ${average(200)}`)
  const found = amounts(container)
  expect(found).toHaveLength(9)
  for (const amount of found) expect(amount).toMatch(/^\$[\d,]+\.\d\d$/)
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
