import type { PortfolioResultsOutcome } from '@/lib/backtest/portfolioResults'

/**
 * Out-of-sample block only. No in-sample ranking, no "best" configuration.
 * The closing sentence follows the CLAUDE.md I5 permitted wording: it states
 * what was measured and makes no claim of skill.
 */
export function OosValidationCard({ result }: { result: PortfolioResultsOutcome }) {
  if (!result.ok) {
    return (
      <div className="rounded-lg border border-slate-800 bg-slate-900/50 p-4 text-sm">
        <p className="text-xs text-slate-400 uppercase">Out-of-sample validation</p>
        <p className="text-lg text-slate-300">—</p>
        <p className="text-slate-400">{result.reason}</p>
      </div>
    )
  }
  const { oos } = result
  return (
    <div className="rounded-lg border border-slate-800 bg-slate-900/50 p-4 space-y-2 text-sm">
      <p className="text-xs text-slate-400 uppercase">Out-of-sample validation</p>
      <p className="text-lg text-slate-100">
        {oos.trades} trades · Sharpe {oos.sharpe.toFixed(2)}
      </p>
      <p className="text-slate-400">
        Window: from {oos.oosFrom}.{' '}
        {oos.configsCompared !== null
          ? `One configuration chosen in-sample from ${oos.configsCompared} configurations compared.`
          : 'Number of configurations compared is not recorded in the file.'}
      </p>
      <p className="text-slate-400">
        Present-day survivor list; the Sharpe ratio is not deflated and PBO is
        not computed for this block. No claim of skill is supported.
      </p>
      {oos.computedAt && <p className="text-xs text-slate-500">Computed {oos.computedAt}</p>}
    </div>
  )
}
