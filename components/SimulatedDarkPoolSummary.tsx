import { formatCompactNumber } from '@/lib/format'
import type { DarkPoolPrint } from '@/lib/sectors'
import { unwrapSynthetic, type Synthetic } from '@/lib/synthetic'

/**
 * Two totals of the SIMULATED prints (lib/mockData.ts), with their label. The
 * label lives here so that no page can show the figures without it (Q-232); the
 * owner decides whether the figures stay at all (Q-089).
 */
export default function SimulatedDarkPoolSummary({ prints }: { prints: Synthetic<DarkPoolPrint[]> }) {
  const rows = unwrapSynthetic(prints, 'SimulatedDarkPoolSummary')
  if (rows.length === 0) return null
  return (
    <div>
      <h3 className="text-xs font-medium text-slate-400 uppercase tracking-widest mb-1">Dark Pool Summary</h3>
      <p className="text-[11px] text-amber-300/80 mb-3">Illustrative: simulated prints, not market data.</p>
      <div className="grid grid-cols-2 gap-3">
        <div className="bg-slate-900/60 rounded-xl p-3.5 border border-slate-800">
          <div className="text-xs text-slate-400 mb-1">Total Block Vol</div>
          <div className="text-lg font-bold text-white font-mono">
            {formatCompactNumber(rows.reduce((sum, p) => sum + p.size, 0))}
          </div>
        </div>
        <div className="bg-slate-900/60 rounded-xl p-3.5 border border-slate-800">
          <div className="text-xs text-slate-400 mb-1">Simulated prints tagged BULLISH (random)</div>
          <div className="text-lg font-bold text-slate-200 font-mono">
            {rows.filter((p) => p.sentiment === 'BULLISH').length}
            <span className="text-slate-400 text-sm font-normal">/{rows.length}</span>
          </div>
        </div>
      </div>
    </div>
  )
}
