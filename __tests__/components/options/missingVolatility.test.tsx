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
const __SYNTHETIC__contract = (iv: number | null, roughVolatility = false): EnrichedContract => {
  const greek = iv === null ? null : 0.41
  return {
    contractSymbol: 'X', strike: 200, lastPrice: 2, change: 0, openInterest: 10, volume: 5, contractSize: 'REGULAR',
    expiration: expiry, idle: false, lastTradeDate: expiry, inTheMoney: false,
    impliedVolatility: iv, roughVolatility, delta: greek, gamma: greek, theta: greek, vega: greek, rho: greek,
  }
}
const table = (call: number | null, put: number | null) => render(
  <OptionsChainTable onExpiry={() => {}} loading={null} error={null} chain={{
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

const ROUGH = /^~ before an IV /
it('a rough volatility carries a ~, and a note that says how many do (Q-290)', () => {
  const { container } = render(
    <OptionsChainTable onExpiry={() => {}} loading={null} error={null} chain={{
      ticker: 'X', underlyingPrice: 200, expirationDates: [expiry], currentExpiry: new Date('2026-12-24T00:00:00Z'),
      calls: [__SYNTHETIC__contract(0.25, true), { ...__SYNTHETIC__contract(0.26), strike: 205 }, { ...__SYNTHETIC__contract(null), strike: 210 }], puts: [__SYNTHETIC__contract(0.25, true)],
    }} />,
  )
  const rows = [...container.querySelectorAll('tbody tr')].map((row) => [...row.querySelectorAll('td')].map((c) => c.textContent))
  expect(rows[0][0]).toBe('~25.0%')
  expect(rows[0].filter((text) => text!.includes('~'))).toHaveLength(2) // the two volatilities, not the deltas
  expect(rows[1][0]).toBe('26.0%')
  expect(screen.getByText(ROUGH).textContent).toMatch(/\(2 of 3 here\): .* leave room for a figure a tenth lower, .* The delta beside it rests on it too\.$/)
  cleanup()
  table(0.25, 0.25)
  expect(screen.queryByText(ROUGH)).toBeNull()
})

it.each([[-0.001, '0.00'], [-0.412, '−0.41'], [0.412, '0.41']])('a delta of %s reads %s: a real minus sign, and none before zero', (delta, printed) => {
  const put = { ...__SYNTHETIC__contract(0.25), delta }
  const { container } = render(<OptionsChainTable onExpiry={() => {}} loading={null} error={null} chain={{
    ticker: 'X', underlyingPrice: 200, expirationDates: [expiry], currentExpiry: new Date('2026-12-24T00:00:00Z'), calls: [], puts: [put],
  }} />)
  expect([...container.querySelectorAll('tbody td')].map((c) => c.textContent)).toContain(printed)
})

describe('the gamma panel', () => {
  const PRICING = { asOfMs: expiry.getTime() - 86_400_000, dividendYield: 0, riskFreeRate: () => 0.04 }
  /** The panel for calls of these open interests and gammas, one strike each. */
  const panel = (...calls: [oi: number, gamma: number | null][]) => render(<GexChart spot={200} gex={computeGex(
    calls.map(([openInterest, gamma], i) => ({ ...__SYNTHETIC__contract(gamma === null ? null : 0.25), strike: 200 + 5 * i, openInterest, gamma })), [], 200, PRICING,
  )} />).container

  const share = (coverage: number) => {
    const { container } = render(<GexChart spot={200} gex={{ ...computeGex([__SYNTHETIC__contract(0.25)], [], 200, PRICING), coverage }} />)
    return container.textContent
  }

  it('says how much of the exposure the total and the flip cover, also to a screen reader', () => {
    expect(share(0.97)).toMatch(/Total GEX:.*Zero-gamma flip:.*About 97% of the exposure is measured/)
    expect(screen.getByRole('img').getAttribute('aria-label')).toMatch(/with about 97% of the exposure measured/)
  })

  it('is exact to the percent: 99.9% is not all of it, and all of it needs no note', () => {
    expect(share(0.57)).toContain('About 57%') // 0.57 * 100 is 56.99… in floating point
    expect(share(0.999)).toContain('About 99%')
    expect(share(1)).not.toMatch(/About .* of the exposure/)
  })

  it('when too much is missing there is no total and no flip', () => {
    const { textContent } = panel([90, 0.02], [90, null])
    expect(textContent).toMatch(/^Gamma exposure is not shown: only about \d\d% of it can be measured, and below 95% the total can be far off\./)
    expect(textContent).toMatch(/out-of-the-money option of its strike has a bid and an ask/)
    expect(textContent).not.toMatch(/Total GEX|flip/i)
  })

  it('nothing measured, no open interest, no price and an expiry that is over each get their own reason', () => {
    expect(panel([100, null]).textContent).toContain('Gamma exposure is not shown: less than 1% of it can be measured')
    expect(panel([0, 0.02]).textContent).toBe('No gamma exposure to show: the vendor reports no open interest for this expiry.')
    expect(panel([0, null]).textContent).toBe('No gamma exposure to show: the vendor reports no open interest for this expiry.')
    // An expiry without a single contract: what the vendor reports is all that is known.
    expect(render(<GexChart spot={200} gex={computeGex([], [], 200, PRICING)} />).container.textContent).toBe('No gamma exposure to show: the vendor reports no open interest for this expiry.')
    expect(render(<GexChart spot={0} gex={computeGex([__SYNTHETIC__contract(0.25)], [], 0, PRICING)} />).container.textContent).toBe('No gamma exposure to show: the price of the underlying is missing.')
    expect(panel([100, 0]).textContent).toBe('No gamma exposure to show: it is zero at every strike of this expiry.')
  })

  it('no level found where enough is measured: the panel names that range', () => {
    const gex = { ...computeGex([__SYNTHETIC__contract(0.25)], [], 200, PRICING), zeroGammaLevel: null, zeroGammaReason: 'range_not_covered' as const, zeroGammaRange: { lo: 191.25, hi: 230 } }
    const { container } = render(<GexChart spot={200} gex={gex} />)
    expect(container.textContent).toContain('— (no crossing between $191.25 and $230.00, searched up to ±15% as long as 95% of the exposure is measured)')
  })

  it('enough is measured at today\'s price only: nothing was searched', () => {
    const gex = { ...computeGex([__SYNTHETIC__contract(0.25)], [], 200, PRICING), zeroGammaLevel: null, zeroGammaReason: 'range_not_covered' as const, zeroGammaRange: { lo: 200, hi: 200.004 } }
    const { container } = render(<GexChart spot={200} gex={gex} />)
    expect(container.textContent).toContain("— (not searched: away from today's price less than 95% of the exposure is measured)")
  })

  it('the total carries its sign: + for calls, − for puts (Q-226)', () => {
    const millions = [{ ...__SYNTHETIC__contract(0.25), gamma: 0.02, openInterest: 50_000 }]
    const total = (calls: typeof millions, puts: typeof millions) => {
      const { container, unmount } = render(<GexChart gex={computeGex(calls, puts, 200, PRICING)} spot={200} />)
      const text = container.textContent ?? ''
      unmount()
      return text
    }
    expect(total(millions, [])).toMatch(/Total GEX:\D*\+[\d.]+M/)
    expect(total([], millions)).toMatch(/Total GEX:\D*−[\d.]+M/)
  })

  it('strikes that cancel out are a chart with a total of zero', () => {
    const at = (strike: number) => ({ ...__SYNTHETIC__contract(0.25), strike, gamma: 0.02 })
    const { container } = render(<GexChart gex={computeGex([at(200)], [at(210)], 200, PRICING)} spot={200} />)
    expect(container.textContent).toContain('Total GEX:')
    expect(container.querySelectorAll('rect')).toHaveLength(2)
  })
})

const FLOW: Parameters<typeof FlowScanner>[0]['items'][0] = {
  contractSymbol: 'X', side: 'CALL', strike: 200, expiration: expiry, volume: 900, openInterest: 100, volumeToOI: 9,
  impliedVolatility: null, roughVolatility: false, lastPrice: 2, bid: null, ask: null, oiZero: false, oiMissing: false,
}
it('the flow panel shows a dash for a contract without a volatility', () => {
  const { container } = render(<FlowScanner items={[FLOW, { ...FLOW, contractSymbol: 'Y', impliedVolatility: 0.25 }]} delayedMinutes={null} />)
  const [without, given] = [...container.querySelectorAll('tbody tr')].map((row) => row.textContent)
  expect(without).toContain('—')
  expect(without).not.toMatch(/%/)
  expect(given).toContain('25.0%')
  expect(container.textContent).not.toContain('~')
})

it('the flow panel marks a rough volatility too, and counts the rows it shows', () => {
  const rows = Array.from({ length: 21 }, (_, i) => ({ ...FLOW, contractSymbol: `C${i}`, impliedVolatility: 0.25, roughVolatility: i === 0 || i === 20 }))
  const { container } = render(<FlowScanner items={rows} delayedMinutes={null} />)
  const cells = [...container.querySelectorAll('tbody tr')].map((row) => row.querySelectorAll('td')[7].textContent)
  expect(cells).toEqual(['~25.0%', ...Array(19).fill('25.0%')])
  expect(screen.getByText(ROUGH).textContent).toMatch(/\(1 of 20 here\): .* for example\.$/)
})
