import {
  CANNED_SCENARIOS,
  currentExposure,
  runAllScenarios,
  type PositionStub,
} from '@/lib/scenarios/engine'
import { formatCurrency, formatSignedCurrency, formatSignedPercent } from '@/lib/format'

export const metadata = { title: 'Risk Scenarios' }

/**
 * Demo book. Share lines carry no vega or gamma (shares have none). The one
 * option line is a long SPY put: 1 contract x 100 multiplier, per-share delta
 * -0.30, gamma 0.004, vega $0.60 per vol point. Option premium is not counted
 * in NAV, which counts shares only.
 */
const DEMO_POSITIONS: PositionStub[] = [
  { ticker: 'SPY', shares: 100, price: 500 },
  { ticker: 'AAPL', shares: 50, price: 200 },
  { ticker: 'SPY', shares: 0, price: 500, delta: -30, gamma: 0.4, vega: 60 },
]

export default function ScenariosPage() {
  const results = runAllScenarios(DEMO_POSITIONS)
  const nav = DEMO_POSITIONS.reduce((a, p) => a + p.shares * p.price, 0)
  const exposure = currentExposure(DEMO_POSITIONS)
  const deltaLine = Object.entries(exposure.dollarDeltaByUnderlying)
    .map(([t, d]) => `${t} ${formatCurrency(d, 0)}`)
    .join(' · ')

  return (
    <div className="max-w-5xl mx-auto px-4 py-8 space-y-6">
      <div className="flex items-center gap-3">
        <h1 className="text-2xl font-semibold text-slate-100">Stress scenarios</h1>
        <span className="rounded border border-amber-500/50 px-2 py-0.5 text-xs font-semibold text-amber-300">
          ILLUSTRATIVE
        </span>
      </div>
      <p className="text-sm text-slate-400">
        Demo book, not your positions: 100 SPY shares, 50 AAPL shares and 1 long
        SPY put (per-share delta −0.30, gamma 0.004, vega $0.60 per vol point).
        Shares carry no vega. Vega is summed across underlyings, assuming their
        implied vols move by the same number of points. The {CANNED_SCENARIOS.length} shocks are
        hypothetical and hand-set, not measured replays of any past episode.
        One-day horizon; every holding takes the equity shock 1:1; no rate
        sensitivity is modelled for these positions. NAV is the {formatCurrency(nav, 0)} of
        shares; the put&apos;s premium is not included, so P&amp;L % is slightly overstated.
        P&amp;L is a second-order (delta, gamma, vega) approximation with no theta; for the
        larger shocks it can differ widely from repricing the put.
      </p>
      <p className="text-sm text-slate-300" data-testid="current-exposure">
        Current exposure (unshocked), dollar delta per underlying: {deltaLine}
        {exposure.totalVega !== null && (
          <> · total vega {formatSignedCurrency(exposure.totalVega)} per vol point</>
        )}
      </p>
      <div className="overflow-x-auto rounded-lg border border-slate-800">
        <table className="min-w-full text-sm text-left">
          <thead className="bg-slate-900 text-slate-300">
            <tr>
              <th className="px-4 py-2">Scenario</th>
              <th className="hidden sm:table-cell px-4 py-2">Source</th>
              <th className="px-4 py-2">P&amp;L (USD)</th>
              <th className="px-4 py-2">P&amp;L % of NAV</th>
            </tr>
          </thead>
          <tbody>
            {results.map((r) => (
              <tr key={r.scenarioId} className="border-t border-slate-800 text-slate-200">
                <td className="px-4 py-2">{r.label}</td>
                <td className="hidden sm:table-cell px-4 py-2" data-source={r.source.kind}>Hypothetical</td>
                <td className="px-4 py-2 whitespace-nowrap">{formatSignedCurrency(r.portfolioPnl)}</td>
                <td className={`px-4 py-2 ${r.portfolioPnlPct === null ? '' : 'whitespace-nowrap'}`}>
                  {r.portfolioPnlPct === null
                    ? `— (${r.pnlPctUnavailableReason})`
                    : formatSignedPercent(r.portfolioPnlPct)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
