'use client'

import { useState, useMemo } from 'react'
import type { BacktestResult } from '@/lib/backtest/engine'
import { isUntradeable } from '@/lib/backtest/resultFlags'
import { MetricTooltip } from '@/components/MetricTooltip'
import { SortableTh, type SortDirection } from '@/components/ui/SortableTh'
import { formatPercent, formatSignedPercent, UI_LOCALE } from '@/lib/format'
import { sectorBadge } from '@/lib/sectorColors'
import {
  SHARPE_DIFF_LABEL, formatHeadlineSharpe, formatSharpeDiff, headlineSharpeTitle, pairedSharpe, riskFreeNote, sharpeDiffTitle,
} from '@/lib/backtest/formatMetrics'

interface Props {
  results: BacktestResult[]
  sectorColors: Record<string, string>
}

type SortKey = 'ticker' | 'sector' | 'totalReturn' | 'annualizedReturn' | 'sharpeRatio' | 'comparatorSharpe' | 'sharpeDiff' | 'avgGrossExposure' | 'maxDrawdown' | 'winRate' | 'totalTrades' | 'excessReturn'

function fmtPct(v: number, sign = true): string {
  return sign ? formatSignedPercent(v) : formatPercent(v)
}

function fmtRatio(v: number | null | undefined): string {
  return v == null || Number.isNaN(v) ? '—' : v === Infinity ? '∞' : v.toFixed(2)
}

/** Columns whose values are text: they sort by locale order, ascending first. */
const STRING_KEYS = new Set<SortKey>(['ticker', 'sector'])

/** Q-302: the figure a cell shows, or null where it shows "—". Sorting reads this. */
function shownValue(r: BacktestResult, key: Exclude<SortKey, 'ticker' | 'sector'>): number | null {
  if ((key === 'totalReturn' || key === 'annualizedReturn' || key === 'excessReturn') && isUntradeable(r)) return null
  if ((key === 'sharpeRatio' || key === 'comparatorSharpe' || key === 'sharpeDiff') && pairedSharpe(r) == null) return null
  if (key === 'maxDrawdown') return r.maxDrawdown > 0 ? -r.maxDrawdown : null
  const v = r[key]
  return v != null && Number.isFinite(v) ? v : null
}

export default function InstrumentTable({ results, sectorColors }: Props) {
  const [sortKey, setSortKey] = useState<SortKey>('annualizedReturn')
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc')
  const [filterSector, setFilterSector] = useState<string>('All')

  const sectors = useMemo(() => {
    const s = new Set(results.map(r => r.sector))
    return ['All', ...Array.from(s).sort()]
  }, [results])

  const filtered = useMemo(() => {
    let rows = results
    if (filterSector !== 'All') rows = rows.filter(r => r.sector === filterSector)
    rows = [...rows].sort((a, b) => {
      // Q-168: Ticker and Sector went through `bv - av` on strings — NaN, so
      // the comparator returned no order and those headers sorted nothing.
      if (STRING_KEYS.has(sortKey)) {
        const cmp = String(a[sortKey] ?? '').localeCompare(String(b[sortKey] ?? ''), UI_LOCALE)
        return sortDir === 'desc' ? -cmp : cmp
      }
      const key = sortKey as Exclude<SortKey, 'ticker' | 'sector'>
      const av = shownValue(a, key)
      const bv = shownValue(b, key)
      if (av == null && bv == null) return 0
      if (av == null) return 1
      if (bv == null) return -1
      return sortDir === 'desc' ? bv - av : av - bv
    })
    return rows
  }, [results, sortKey, sortDir, filterSector])

  const ariaSort = (key: SortKey): SortDirection =>
    sortKey === key ? (sortDir === 'desc' ? 'descending' : 'ascending') : 'none'

  const cols: { key: SortKey; label: string; align?: string; metricKey?: string }[] = [
    { key: 'ticker', label: 'Ticker', align: 'text-left' },
    { key: 'sector', label: 'Sector', align: 'text-left' },
    { key: 'totalReturn', label: 'Return', align: 'text-right' },
    { key: 'annualizedReturn', label: 'Ann. Return', align: 'text-right', metricKey: 'annualizedReturn' },
    { key: 'sharpeRatio', label: 'Sharpe', align: 'text-right', metricKey: 'sharpe' },
    // Q-143: never a Sharpe alone — buy-and-hold of the same name on the same
    // construction, the difference with its SE, and the capital at risk.
    { key: 'comparatorSharpe', label: 'B&H Sharpe', align: 'text-right' },
    // Q-143 R1: Δ is the UNADJUSTED pair's difference; a Lo-based headline is marked "(Lo)".
    { key: 'sharpeDiff', label: SHARPE_DIFF_LABEL, align: 'text-right' },
    { key: 'avgGrossExposure', label: 'Invested', align: 'text-right' },
    { key: 'maxDrawdown', label: 'Max DD', align: 'text-right', metricKey: 'maxDrawdown' },
    { key: 'winRate', label: 'Win Rate', align: 'text-right', metricKey: 'winRate' },
    { key: 'totalTrades', label: 'Trades', align: 'text-right' },
    // 'Excess', not 'Alpha' — a raw return difference with no risk adjustment
    // and no significance test (CLAUDE.md I5, Q-103).
    { key: 'excessReturn', label: 'Excess', align: 'text-right', metricKey: 'excessVsBuyHold' },
  ]

  return (
    <div className="space-y-3">
      {/* Filters */}
      <div className="flex flex-wrap gap-2">
        <select
          value={filterSector}
          onChange={e => setFilterSector(e.target.value)}
          aria-label="Filter by sector"
          className="bg-slate-800 text-slate-300 text-xs rounded-lg px-3 py-1.5 border border-slate-700"
        >
          {sectors.map(s => <option key={s} value={s}>{s}</option>)}
        </select>
        <span className="text-xs text-slate-400 self-center">{filtered.length} instruments</span>
      </div>
      {/* Q-143 red-team R1: the rate the Sharpe pairs below were computed with. */}
      <p data-testid="sharpe-rf" className="text-[11px] text-slate-400">{riskFreeNote(results.map((r) => r.sharpeBasis))}</p>

      <div className="overflow-x-auto rounded-xl border border-slate-800">
        <table className="w-full text-xs">
          {/* F6.4 (Phase 13 S2): caption + scope for screen readers — WCAG 1.3.1. */}
          <caption className="sr-only">Per-instrument backtest results — ticker, sector, total return, annualized return, Sharpe ratio, max drawdown, win rate, trade count, and excess vs benchmark. Click any column header to sort.</caption>
          <thead className="bg-slate-900 border-b border-slate-800">
            <tr>
              {/* F4 (WS-F a11y) made these real buttons; Q-168 (UX-9) moves them
                  onto the shared SortableTh, which also keeps the direction
                  glyph out of the button's accessible name ("Ticker⇅"). */}
              {cols.map(col => (
                <SortableTh
                  key={col.key}
                  label={col.label}
                  sort={ariaSort(col.key)}
                  // The worst drawdown, like the best of the other figures, comes with the first click.
                  firstDirection={STRING_KEYS.has(col.key) || col.key === 'maxDrawdown' ? 'ascending' : 'descending'}
                  onSortChange={(next) => {
                    setSortKey(col.key)
                    setSortDir(next === 'descending' ? 'desc' : 'asc')
                  }}
                  className={`px-3 py-2.5 ${col.align ?? 'text-right'} text-slate-400 uppercase tracking-wider font-medium select-none`}
                >
                  {col.metricKey && <MetricTooltip metricKey={col.metricKey} compact />}
                </SortableTh>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/50">
            {filtered.map(r => {
              const sectorColor = sectorColors[r.sector] ?? '#94a3b8'
              // Q-136: a sizing-rule refusal, not a 0% strategy result.
              const untradeable = isUntradeable(r)
              return (
                <tr key={r.ticker} className="hover:bg-slate-800/30 transition-colors">
                  <td className="px-3 py-2.5 font-mono font-bold text-white">
                    {r.ticker}
                    {untradeable && (
                      <span
                        className="ml-2 text-[9px] font-sans font-normal text-amber-300 border border-amber-500/40 rounded px-1 py-0.5"
                        title={`Never opened a position: all ${r.unaffordableEntries} BUY signals were worth less than one unit at the per-position allocation. Excluded from the portfolio figures.`}
                      >
                        not tradeable at this size
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2.5">
                    <span className="text-[10px] px-1.5 py-0.5 rounded" style={sectorBadge(sectorColor)}>
                      {r.sector}
                    </span>
                  </td>
                  <td className={`px-3 py-2.5 font-mono text-right font-medium ${r.totalReturn >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
                    {untradeable ? '—' : fmtPct(r.totalReturn)}
                  </td>
                  <td className={`px-3 py-2.5 font-mono text-right font-medium ${r.annualizedReturn >= 0 ? 'text-emerald-300' : 'text-red-400'}`}>
                    {untradeable ? '—' : fmtPct(r.annualizedReturn)}
                  </td>
                  <td className="px-3 py-2.5 font-mono text-right text-slate-300"
                    title={pairedSharpe(r) != null ? headlineSharpeTitle(r.sharpeBasis?.strategyBasis, r.sharpeBasis?.strategyIid) : undefined}>
                    {pairedSharpe(r) != null ? formatHeadlineSharpe(r.sharpeRatio, r.sharpeBasis?.strategyBasis) : fmtRatio(null)}
                  </td>
                  <td className="px-3 py-2.5 font-mono text-right text-slate-400"
                    title={pairedSharpe(r) != null ? headlineSharpeTitle(r.sharpeBasis?.comparatorBasis, r.sharpeBasis?.comparatorIid) : undefined}>
                    {pairedSharpe(r) != null ? formatHeadlineSharpe(r.comparatorSharpe, r.sharpeBasis?.comparatorBasis) : fmtRatio(null)}
                  </td>
                  <td className="px-3 py-2.5 font-mono text-right text-slate-400" title={sharpeDiffTitle(r)}>
                    {formatSharpeDiff(r)}
                  </td>
                  <td className="px-3 py-2.5 font-mono text-right text-slate-400">
                    {r.avgGrossExposure != null && Number.isFinite(r.avgGrossExposure) ? `${(r.avgGrossExposure * 100).toFixed(1)}%` : '—'}
                  </td>
                  <td className="px-3 py-2.5 font-mono text-right text-red-400">
                    {r.maxDrawdown > 0 ? formatSignedPercent(-r.maxDrawdown, 1) : '—'}
                  </td>
                  {/* Q-167 (QV-2): winRate is null with no closed trades; the
                      sort above already puts nulls last. 
                      Q-168 (QV-2): one neutral colour — it was emerald at >= 50%,
                      against a ~58.5% same-hold base rate, on a median of 4 trades. */}
                  <td className={`px-3 py-2.5 font-mono text-right ${r.winRate != null ? 'text-slate-300' : 'text-slate-400'}`}>
                    {r.winRate != null ? `${(r.winRate * 100).toFixed(0)}%` : '—'}
                  </td>
                  <td className="px-3 py-2.5 font-mono text-right text-slate-400">
                    {r.totalTrades}
                  </td>
                  <td className={`px-3 py-2.5 font-mono text-right font-medium ${r.excessReturn > 0 ? 'text-cyan-400' : r.excessReturn < 0 ? 'text-orange-400' : 'text-slate-400'}`}>
                    {untradeable ? '—' : fmtPct(r.excessReturn)}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </div>
  )
}
