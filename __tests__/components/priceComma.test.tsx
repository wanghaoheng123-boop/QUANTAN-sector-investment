/** Q-279 — a price of four digits or more has its comma, and a missing one is "—", not "$—". Every figure is invented. */
import { expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import TradeLog from '@/components/backtest/TradeLog'
import OptionsChainTable from '@/components/options/OptionsChainTable'
import FlowScanner from '@/components/options/FlowScanner'
import SectorCard from '@/components/SectorCard'
import type { Trade } from '@/lib/backtest/engine'
import { SECTORS } from '@/lib/sectors'

const textOf = (element: React.ReactElement) => renderToStaticMarkup(element).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')

it('in the trade log', () => {
  const trade = { date: '2026-01-05', ticker: 'AAA', sector: 'Tech', action: 'BUY', entryPrice: 1234.5, exitPrice: 2345.6, shares: 3, value: 3703.5, regime: 'FIRST_DIP', dipSignal: 'STRONG_DIP', confidence: 70, pnlPct: 0.9, reason: '__SYNTHETIC__', exitReason: 'time_exit', exitDate: '2026-04-01', netPnl: 1 } as Trade
  expect(textOf(<TradeLog trades={[trade]} />)).toContain('BUY $1,234.50 $2,345.60 +90.00%')
})

it('in the options flow, also of the strike', () => {
  const item = (lastPrice: unknown) => ({ contractSymbol: 'C', side: 'call', strike: 6350, expiration: '2027-01-15', volume: 900, openInterest: 10, impliedVolatility: 0.3, lastPrice, volumeToOI: 90 })
  const flow = (lastPrice: unknown) => textOf(<FlowScanner items={[item(lastPrice)] as unknown as Parameters<typeof FlowScanner>[0]['items']} delayedMinutes={15} />)
  expect(flow(1234.5)).toMatch(/\$6,350\.00 .* \$1,234\.50/)
  expect(flow(null)).toMatch(/30\.0% — $/) // Not "$—", and not "$0.00".
})

it('on the card of a sector', () => {
  const card = (price: number | null) => textOf(<SectorCard sector={SECTORS[0]} quote={{ price, change: 5, changePct: 0.4 } as Parameters<typeof SectorCard>[0]['quote']} />)
  expect(card(1234.5)).toMatch(/Technology \$1,234\.50 .*Prev close \$1,229\.50 Last \$1,234\.50/)
  expect(card(null)).toMatch(/^[^$]* — [^$]*$/)
})

it('in the options chain: the price of the share and of a contract', () => {
  const call = { contractSymbol: 'C', strike: 1250, lastPrice: 2345.6, impliedVolatility: 0.3, delta: 0.5, openInterest: 1, volume: 1, expiration: '2027-01-15T18:00:00Z' }
  const chain = { ticker: 'X', underlyingPrice: 1234.5, expirationDates: ['2027-01-15'], currentExpiry: '2027-01-15', calls: [call], puts: [{ ...call, lastPrice: null }] }
  const text = textOf(<OptionsChainTable onExpiry={() => {}} loading={null} error={null} chain={chain as unknown as Parameters<typeof OptionsChainTable>[0]['chain']} />)
  expect(text).toContain('$2,345.60 1250')
  expect(text).toMatch(/Spot: *\$1,234\.50 /)
  expect(text.match(/\$/g)).toHaveLength(2)
})
