/**
 * Q-167 red-team F2/F4/F6 — every /backtest surface that shows a PORTFOLIO
 * quantity uses the same membership as the server's figures, and a figure the
 * server could not compute is shown as missing, with the reason.
 *
 * The chart draws on a canvas, which static markup cannot see, so it is
 * replaced by a list of the instruments it was handed.
 */
import { describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { BacktestResult, ExcludedMember, Trade } from '@/lib/backtest/engine'

vi.mock('@/components/backtest/EquityCurveChart', () => ({
  default: ({ instruments }: { instruments: { ticker: string }[] }) => (
    <ul data-testid="chart-instruments">{instruments.map((i) => <li key={i.ticker}>{`chart:${i.ticker}`}</li>)}</ul>
  ),
}))

const { OverviewTab } = await import('@/components/backtest/OverviewTab')
const { PortfolioTradeLog } = await import('@/components/backtest/PortfolioTradeLog')
const { AnalysisTab } = await import('@/components/backtest/AnalysisTab')
const { KeyMetricsStrip } = await import('@/components/backtest/KeyMetricsStrip')
const { withoutExcludedMembers } = await import('@/lib/backtest/resultFlags')

function trade(over: Partial<Trade>): Trade {
  return {
    date: '2026-01-05', ticker: 'AAA', sector: 'Tech', action: 'BUY',
    entryPrice: 100, exitPrice: 110, shares: 100, value: 10_000,
    regime: 'FIRST_DIP', dipSignal: 'STRONG_DIP', confidence: 70,
    pnlPct: 0.1, reason: '__SYNTHETIC__ fixture', exitReason: 'time_exit',
    exitDate: '2026-04-01', netPnl: 978, ...over,
  }
}

function result(over: Partial<BacktestResult>): BacktestResult {
  return {
    ticker: 'AAA', sector: 'Tech', initialPrice: 100, finalPrice: 110,
    totalReturn: 0.05, annualizedReturn: 0.012, sharpeRatio: 0.3, sortinoRatio: 0.4,
    maxDrawdown: 0.02, winRate: 1, profitFactor: 1.4, avgTradeReturn: 0.01,
    totalTrades: 1, closedTrades: [trade({})], openTrade: null, dailyReturns: [],
    equityCurve: [1, 2], equityDates: ['2026-01-05', '2026-01-06'], positionValueCurve: [0, 0], lastBarDate: '2026-01-06',
    days: 1200, confidenceAvg: 70, bnhReturn: 0.4, excessReturn: -0.35, unaffordableEntries: 0,
    ...over,
  }
}

const CAT_STALE: ExcludedMember = { ticker: 'CAT', reason: 'stale', lastBarDate: '2026-10-09', sessionsBehind: 34 }
const cat = result({
  ticker: 'CAT', sector: 'Industrials', annualizedReturn: 0.9,
  closedTrades: [trade({ ticker: 'CAT', exitPrice: 80, pnlPct: -0.2, netPnl: -2_018 })],
})

describe('F4: membership helper', () => {
  it('drops exactly the excluded members, and is a no-op without any', () => {
    const rs = [result({}), cat]
    expect(withoutExcludedMembers(rs, [CAT_STALE]).map((r) => r.ticker)).toEqual(['AAA'])
    expect(withoutExcludedMembers(rs, undefined)).toEqual(rs)
  })
})

describe('F4: the Trades tab uses the portfolio\'s members', () => {
  it('omits an excluded member\'s trades and names it', () => {
    const html = renderToStaticMarkup(<PortfolioTradeLog results={[result({}), cat]} excludedMembers={[CAT_STALE]} />)
    expect(html).toContain('data-testid="trades-excluded-members"')
    expect(html).toContain('CAT (data ends 2026-10-09)')
    const winning = html.match(/Winning Trades<\/div><div[^>]*>(\d+)</)?.[1]
    const losing = html.match(/Losing Trades<\/div><div[^>]*>(\d+)</)?.[1]
    // CAT's losing trade would make this 1.
    expect([winning, losing]).toEqual(['1', '0'])
  })
})

describe('F4: the Overview equity chart uses the portfolio\'s members', () => {
  it('does not chart an excluded member as a top performer, and names it', () => {
    const html = renderToStaticMarkup(
      <OverviewTab results={[result({}), cat]} sectorSummary={{}} initialCapital={100_000}
        signalPath="regime-only" excludedMembers={[CAT_STALE]} />,
    )
    expect(html).toContain('chart:AAA')
    expect(html).not.toContain('chart:CAT')
    expect(html).toContain('data-testid="overview-excluded-members"')
  })
})

describe('F6: the Analysis tab names WHY a member is out', () => {
  it('an undated member is not described as data that "stops before" the others', () => {
    const html = renderToStaticMarkup(
      <AnalysisTab sectorColors={{}} results={[result({}), result({ ticker: 'UND' })]}
        excludedMembers={[{ ticker: 'UND', reason: 'undated', lastBarDate: null, sessionsBehind: null }]} />,
    )
    expect(html).toContain('UND (no usable dates)')
    expect(html).not.toContain('stops before')
  })
})

describe('F2: no portfolio figure renders as +0.00% when the combine could not run', () => {
  it('KeyMetricsStrip shows the reason instead of figures', () => {
    const html = renderToStaticMarkup(
      <KeyMetricsStrip instrumentCount={2} portfolio={{
        totalInstruments: 2, avgReturn: null, avgAnnReturn: null, bnhAvg: null, alpha: null,
        maxPortfolioDd: null, winRate: null, totalTrades: 0,
        portfolioUnavailableReason: 'the included instruments share only 20 common dates (at least 31 are needed)',
      }} />,
    )
    expect(html).toContain('No portfolio figures')
    expect(html).toContain('20 common dates')
    expect(html).not.toMatch(/0\.00%/)
  })
})
