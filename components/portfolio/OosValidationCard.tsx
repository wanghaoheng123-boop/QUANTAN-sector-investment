import type { PortfolioResultsOutcome } from '@/lib/backtest/portfolioResults'
import { costBpsPerSide } from '@/lib/backtest/executionModel'

/**
 * Hold-out block only. No in-sample ranking, no "best" configuration, and no
 * performance statistic (I5: a strategy figure may not reach a page without
 * DSR, PBO and a trial-registry entry). Neutral colours throughout: nothing
 * here is a success state.
 *
 * Provenance of the prior-use sentence: T-0003 (2026-07-11) selected K=10/H=60
 * on 2025 and 2026 test folds, and T-0009 shipped H=60 on segments including
 * 2025 and 2026H1 (`.quantlab/TRIAL_REGISTRY.jsonl`). The execution cost is
 * read from the CURRENT execution model; the results file does not record it.
 */
export function OosValidationCard({ result }: { result: PortfolioResultsOutcome }) {
  if (!result.ok) {
    return (
      <div className="rounded-lg border border-slate-800 bg-slate-900/50 p-4 text-sm">
        <p className="text-xs text-slate-400 uppercase">Hold-out backtest (not a fresh test)</p>
        <p className="text-lg text-slate-300">—</p>
        <p className="text-slate-400">{result.reason}</p>
      </div>
    )
  }
  const o = result.oos
  return (
    <div className="rounded-lg border border-slate-800 bg-slate-900/50 p-4 space-y-2 text-sm">
      <p className="text-xs text-slate-400 uppercase">Hold-out backtest (not a fresh test)</p>
      <p className="text-slate-300">
        Platform BUY signal, {o.maxHoldDays}-day time exit, up to {o.maxConcurrentPositions} positions,{' '}
        {o.instruments}-name present-day survivor list, net of {costBpsPerSide()} bp per side.
      </p>
      <p className="text-slate-300">
        {o.trades} trades from {o.oosFrom} to the end of the data available on {o.computedOn}
        {o.endOfDataTrades ? ` (${o.endOfDataTrades} of the ${o.trades} trades closed at end of data)` : ''}
        ; not re-run since, and the price history has been rewritten by weekly refreshes since then.
      </p>
      <p className="text-slate-400">
        Picked in-sample from at least {o.configsCompared} configurations in this run, which has no
        trial-registry entry. The {o.maxHoldDays}-day hold had already been chosen on this same
        2025–2026 data by earlier experiments (T-0003, T-0009), so this period is not untouched.
      </p>
      <p className="text-slate-400">PBO is not computed. No claim of skill is supported.</p>
    </div>
  )
}
