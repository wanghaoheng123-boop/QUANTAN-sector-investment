// @vitest-environment jsdom
/** Q-166: without a bid and an ask there is no implied volatility. The panels say so instead of showing 0.0% and 0.00. */
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import OptionsChainTable from '@/components/options/OptionsChainTable'
import GexChart from '@/components/options/GexChart'
import FlowScanner from '@/components/options/FlowScanner'
import type { EnrichedContract } from '@/lib/options/chain'
import { computeGex } from '@/lib/options/gex'

const expiry = new Date('2026-12-24T18:00:00Z')
const __SYNTHETIC__contract = (iv: number | null): EnrichedContract => {
  const greek = iv === null ? null : 0.41
  return {
    contractSymbol: 'X', strike: 200, lastPrice: 2, change: 0, openInterest: 10, volume: 5, contractSize: 'REGULAR',
    expiration: expiry, lastTradeDate: expiry, inTheMoney: false,
    impliedVolatility: iv, delta: greek, gamma: greek, theta: greek, vega: greek, rho: greek,
  }
}
const table = (call: number | null, put: number | null) => render(
  <OptionsChainTable chain={{
    ticker: 'X', underlyingPrice: 200, expirationDates: [expiry], currentExpiry: new Date('2026-12-24T00:00:00Z'),
    calls: [__SYNTHETIC__contract(call)], puts: [__SYNTHETIC__contract(put)],
  }} />,
)
const blank = () => screen.queryByText(/^IV is blank/)?.textContent
afterEach(cleanup)

it('the table shows dashes, and how many contracts have no volatility', () => {
  const { container } = table(null, null)
  const cells = [...container.querySelectorAll('tbody td')].map((c) => c.textContent)
  expect(cells.slice(0, 2)).toEqual(['—', '—'])
  expect(container.querySelector('tbody')!.textContent).not.toMatch(/0\.0%|0\.00/)
  expect(blank()).toMatch(/^IV is blank for 2 of 2 contracts/)
  cleanup()
  expect(table(0.25, null).container.querySelector('tbody')!.textContent).toMatch(/25\.0%0\.41/)
  expect(blank()).toMatch(/^IV is blank for 1 of 2 contracts/)
  cleanup()
  table(0.25, 0.25)
  expect(blank()).toBeUndefined()
})

describe('the gamma panel', () => {
  const PRICING = { asOfMs: expiry.getTime() - 86_400_000, dividendYield: 0, riskFreeRate: () => 0.04 }
  /** The panel for calls of these open interests and gammas, one strike each. */
  const panel = (...calls: [oi: number, gamma: number | null][]) => render(<GexChart spot={200} gex={computeGex(
    calls.map(([openInterest, gamma], i) => ({ ...__SYNTHETIC__contract(gamma === null ? null : 0.25), strike: 200 + 5 * i, openInterest, gamma })), [], 200, PRICING,
  )} />).container

  it('says from how much of the open interest the total is made, also to a screen reader', () => {
    const container = panel([700, 0.02], [300, null])
    expect(container.textContent).toMatch(/Total GEX:.*from 70% of the open interest/)
    expect(screen.getByRole('img').getAttribute('aria-label')).toMatch(/total GEX \S+ from 70% of the open interest/)
    expect(container.querySelectorAll('rect')).toHaveLength(1)
  })

  it('99.9% is not all of it, and all of it needs no note', () => {
    expect(panel([999, 0.02], [1, null]).textContent).toContain('from 99% of the open interest')
    expect(panel([700, 0.02], [300, 0.01]).textContent).not.toMatch(/from \d+%/)
  })

  it('below half there is no total and no flip', () => {
    expect(panel([500, 0.02], [500, null]).textContent).toContain('Total GEX')
    const { textContent } = panel([499, 0.02], [501, null])
    expect(textContent).toMatch(/^No gamma exposure to show: only 49% of the open interest has an implied volatility/)
    expect(textContent).toMatch(/a bid and an ask/)
    expect(textContent).not.toMatch(/Total GEX|flip/i)
  })

  it('no volatility at all, no open interest and an expiry that is over each get their own reason', () => {
    expect(panel([100, null]).textContent).toContain('only 0% of the open interest')
    expect(panel([0, 0.02]).textContent).toBe('No gamma exposure to show: this expiry has no open interest.')
    expect(panel([100, 0]).textContent).toBe('No gamma exposure to show: the gamma of every contract in this expiry is zero.')
  })

  it('strikes that cancel out are a chart with a total of zero', () => {
    const at = (strike: number) => ({ ...__SYNTHETIC__contract(0.25), strike, gamma: 0.02 })
    const { container } = render(<GexChart gex={computeGex([at(200)], [at(210)], 200, PRICING)} spot={200} />)
    expect(container.textContent).toContain('Total GEX:')
    expect(container.querySelectorAll('rect')).toHaveLength(2)
  })
})

it('the flow panel shows a dash for a contract without a volatility', () => {
  const item: Parameters<typeof FlowScanner>[0]['items'][0] = {
    contractSymbol: 'X', side: 'CALL', strike: 200, expiration: expiry, volume: 900, openInterest: 100, volumeToOI: 9,
    impliedVolatility: null, lastPrice: 2, bid: null, ask: null, oiZero: false, oiMissing: false,
  }
  const { container } = render(<FlowScanner items={[item, { ...item, contractSymbol: 'Y', impliedVolatility: 0.25 }]} delayedMinutes={null} />)
  const [without, given] = [...container.querySelectorAll('tbody tr')].map((row) => row.textContent)
  expect(without).toContain('—')
  expect(without).not.toMatch(/%/)
  expect(given).toContain('25.0%')
})
