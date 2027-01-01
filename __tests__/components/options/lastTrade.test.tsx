// @vitest-environment jsdom
/** Q-305 — a last price of weeks ago stood beside today's without a word, and a missing ratio was a bare dash. Invented figures. */
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import OptionsChainTable from '@/components/options/OptionsChainTable'
import PutCallRatio from '@/components/options/PutCallRatio'
import type { EnrichedChain, EnrichedContract } from '@/lib/options/chain'

const expiry = new Date('2027-01-15T00:00:00Z')
const contract = (strike: number, over: Partial<EnrichedContract>): EnrichedContract => ({
  contractSymbol: `C${strike}`, strike, lastPrice: strike / 100, change: 0, volume: 7, openInterest: 9, bid: 1, ask: 1.1, contractSize: 'REGULAR',
  expiration: expiry, lastTradeDate: new Date('2026-12-31T20:00:00Z'), idle: false, impliedVolatility: 0.3, roughVolatility: false,
  inTheMoney: false, delta: 0.5, gamma: 0.1, theta: -0.1, vega: 0.1, rho: 0.1, ...over,
})
const show = (calls: EnrichedContract[], puts: EnrichedContract[] = []) => {
  // The page gets the chain as JSON, so its dates are text.
  const chain = JSON.parse(JSON.stringify({ ticker: 'X', underlyingPrice: 100, expirationDates: [expiry], currentExpiry: expiry, calls, puts })) as EnrichedChain
  render(<OptionsChainTable chain={chain} onExpiry={() => {}} loading={null} error={null} />)
}
afterEach(cleanup)
const NOTE = /A date under a last price is the day of that trade/

describe('the last price of an option', () => {
  it('has the day of its trade when that was before the latest session, for a call and a put', () => {
    const old = { idle: true, volume: 0, lastTradeDate: new Date('2026-12-02T20:59:00Z') }
    show([contract(110, old), contract(120, {})], [contract(130, { ...old, lastTradeDate: new Date('2025-11-05T15:00:00Z') })])
    expect(screen.getByText('$1.10').closest('td')).toHaveTextContent('$1.10last traded 2026-12-02')
    expect(screen.getByText('$1.30').closest('td')).toHaveTextContent('$1.30last traded 2025-11-05')
    expect(screen.getByText('$1.20').closest('td')).toHaveTextContent(/^\$1\.20$/)
    expect(screen.getByText(NOTE)).toBeInTheDocument()
  })

  it('says so when the day is not known', () => {
    show([contract(110, { idle: true, volume: undefined, lastTradeDate: null })])
    expect(screen.getByText('$1.10').closest('td')).toHaveTextContent('$1.10last traded: no date')
  })

  it('needs no note when every contract traded in the latest session', () => {
    show([contract(110, {})])
    expect(screen.queryByText(NOTE)).toBeNull()
  })
})

describe('PutCallRatio', () => {
  it.each([
    [0.5, null, 'P/C Vol Ratio: 0.50'],
    [0, null, 'P/C Vol Ratio: 0.00'],
    [0.5, 'no_volume', 'P/C Vol Ratio: 0.50'],
    [null, 'no_call_volume', 'P/C Vol Ratio: — (no call traded in the latest session)'],
    [null, 'no_volume', 'P/C Vol Ratio: — (nothing traded in the latest session)'],
    [null, 'volume_unknown', 'P/C Vol Ratio: — (volume not known)'],
    [null, 'no_call_oi', 'P/C Vol Ratio: — (no open calls)'],
    [null, 'no_open_interest', 'P/C Vol Ratio: — (no open interest)'],
    [null, undefined, 'P/C Vol Ratio: —'],
    [null, 'something_new', 'P/C Vol Ratio: —'],
  ])('%s %s', (value, reason, text) => {
    const { container } = render(<PutCallRatio label="P/C Vol Ratio" value={value} reason={reason} />)
    expect(container).toHaveTextContent(new RegExp(`^${text.replace(/[().]/g, '\\$&')}$`))
  })
})
