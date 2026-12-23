// @vitest-environment jsdom
/** Q-166: without a bid and an ask there is no implied volatility. The panels say so instead of showing 0.0% and 0.00. */
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import OptionsChainTable from '@/components/options/OptionsChainTable'
import GexChart from '@/components/options/GexChart'
import FlowScanner from '@/components/options/FlowScanner'
import type { EnrichedContract } from '@/lib/options/chain'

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
const WHY = /Yahoo has no bid and ask/
afterEach(cleanup)

it('the table shows dashes and the reason when no contract has a volatility', () => {
  const { container } = table(null, null)
  const cells = [...container.querySelectorAll('tbody td')].map((c) => c.textContent)
  expect(cells.slice(0, 2)).toEqual(['—', '—'])
  expect(container.querySelector('tbody')!.textContent).not.toMatch(/0\.0%|0\.00/)
  expect(screen.getByText(WHY)).toBeTruthy()
})

it('and no reason when at least one has', () => {
  const { container } = table(0.25, null)
  expect(container.querySelector('tbody')!.textContent).toMatch(/25\.0%0\.41/)
  expect(screen.queryByText(WHY)).toBeNull()
})

it('the gamma panel gives the reason instead of a total of zero', () => {
  const gex: Parameters<typeof GexChart>[0]['gex'] = { totalGex: 0, strikeGex: [{ strike: 200, gex: 0 }], zeroGammaLevel: null, zeroGammaLevels: [], zeroGammaReason: 'no_gamma', zeroGammaRange: null }
  render(<GexChart gex={gex} spot={200} />)
  expect(screen.getByText(WHY)).toBeTruthy()
  expect(screen.queryByText(/Total GEX/)).toBeNull()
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
