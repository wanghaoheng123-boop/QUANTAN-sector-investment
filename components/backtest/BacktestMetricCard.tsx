/**
 * BacktestMetricCard — small presentational tile for the backtest page key
 * metrics strip.
 *
 * Q-054-NEW (Phase 16 S2): extracted from app/backtest/page.tsx as part of
 * the god-component decomposition. Pure presentational; no state, no effects.
 *
 * This is the single-tile primitive that `KeyMetricsStrip` composes into the
 * backtest page's metric row. (The old `BacktestMetricsGrid.tsx` 3-tile
 * variant from Phase 15 Q-019 was removed as dead code — superseded by
 * KeyMetricsStrip.)
 *
 * Q-168 (diag-ux UX-7): `metricKey` is REQUIRED — every tile carries its
 * definition from lib/metricGlossary.ts beside the label. The strip had zero
 * glossary use although the glossary defined most of its figures.
 */

import type { ReactNode } from 'react'
import { MetricTooltip } from '@/components/MetricTooltip'

export interface BacktestMetricCardProps {
  label: string
  /** Key into lib/metricGlossary.ts; rendered as the definition tooltip. */
  metricKey: string
  value: string
  sub?: ReactNode
  color?: string
}

export function BacktestMetricCard({ label, metricKey, value, sub, color }: BacktestMetricCardProps) {
  return (
    <div data-metric-key={metricKey} className="bg-slate-900/60 rounded-xl p-4 border border-slate-800">
      <div className="flex items-start text-xs text-slate-400 mb-1 uppercase tracking-wider">
        <span>{label}</span>
        <MetricTooltip metricKey={metricKey} compact />
      </div>
      <div className={`text-xl font-bold font-mono ${color ?? 'text-white'}`}>{value}</div>
      {sub && <div className="text-[10px] text-slate-400 mt-0.5">{sub}</div>}
    </div>
  )
}
