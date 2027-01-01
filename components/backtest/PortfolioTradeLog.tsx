'use client'

/**
 * PortfolioTradeLog — the Trades tab, restricted to the portfolio's members.
 *
 * Q-167 (red-team F4): the tab rendered `results.flatMap(r => r.closedTrades)`,
 * so a member the server excluded from the portfolio figures (CAT, stale data)
 * still contributed its trades — 242 rows under a Win Rate card computed on
 * 238. Same membership as the cards, and the omission is named.
 */

import TradeLog from './TradeLog'
import type { BacktestResult, ExcludedMember } from '@/lib/backtest/engine'
import { withoutExcludedMembers } from '@/lib/backtest/resultFlags'

export function PortfolioTradeLog({ results, excludedMembers = [] }: {
  results: BacktestResult[]
  /** Optional so a cached response from before the field existed still renders. */
  excludedMembers?: readonly ExcludedMember[]
}) {
  const trades = withoutExcludedMembers(results, excludedMembers).flatMap((r) => r.closedTrades)
  return (
    <div className="space-y-3">
      {excludedMembers.length > 0 && (
        <p role="status" data-testid="trades-excluded-members" className="text-[11px] text-amber-300">
          Not listed:{' '}
          {excludedMembers.map((m) => (m.reason === 'stale'
            ? `${m.ticker} (data ends ${m.lastBarDate ?? 'unknown'})`
            : `${m.ticker} (no usable dates)`)).join(', ')} — left out of the portfolio figures, so its trades are
          not counted in the win rate above either.
        </p>
      )}
      <TradeLog trades={trades} />
    </div>
  )
}
