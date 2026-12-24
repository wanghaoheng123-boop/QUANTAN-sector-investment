'use client'

/**
 * AnalysisTab — sector attribution + risk-return matrix + period split
 * for the backtest page Analysis tab.
 *
 * Q-054-NEW (Phase 16 S2): extracted from app/backtest/page.tsx. Pure
 * presentational (no state, no effects); composes PeriodSplitPanel.
 *
 * Pre-extract: the function lived at app/backtest/page.tsx:358. The diff
 * is a pure move — body identical, only imports differ.
 */

import { formatSignedPercent } from '@/lib/format'
import type { BacktestResult, ExcludedMember } from '@/lib/backtest/engine'
import {
  SHARPE_DIFF_LABEL, formatHeadlineSharpe, formatProfitFactor, formatSharpeDiff, headlineSharpeTitle, pairedSharpe,
  riskFreeNote, sharpeDiffTitle,
} from '@/lib/backtest/formatMetrics'
import { CLAIM_Z } from '@/lib/quant/excessSharpe'
import { PeriodSplitPanel } from './PeriodSplitPanel'
import { isUntradeable, withoutExcludedMembers } from '@/lib/backtest/resultFlags'

/**
 * Q-143: a Sharpe is coloured only against its own comparator, and only when
 * the difference is at least CLAIM_Z (3) standard errors — the |t| > 3.0 bar
 * of Harvey, Liu & Zhu (2016) that CLAUDE.md I5 sets for a claim. It was
 * emerald at ≥ 1, amber at ≥ 0, red below — thresholds with no source and no
 * null. The first Q-143 version coloured at 2 SE; across ~54 rows at once
 * that colours at least one row by chance on most refreshes (red-team R2), and
 * the committed fixtures coloured exactly that chance row (NVDA, z −2.56).
 * Below the bar the cell is neutral and the title says the result is
 * indistinguishable from holding the same name — one threshold for words and
 * colour (red-team R6; there was a separate 2-SE wording band).
 */
function sharpeTone(r: BacktestResult): string {
  const z = pairedSharpe(r) != null ? r.sharpeDiffZ : null
  if (z == null || !Number.isFinite(z)) return 'text-slate-300'
  if (z >= CLAIM_Z) return 'text-emerald-400'
  if (z <= -CLAIM_Z) return 'text-red-400'
  return 'text-slate-300'
}

const NO_RATIO_TITLE = 'No position was ever opened, so there is no return series to grade'
const UNPAIRED_TITLE = 'Not shown without its buy-and-hold comparator (too few observations, a flat series, or a response older than the comparator)'

interface SectorRow {
  sector: string
  color: string
  totalReturn: number
  annReturn: number
  avgTrades: number
  tickers: string[]
}

export function AnalysisTab({ results: all, sectorColors, excludedMembers = [] }: {
  results: BacktestResult[]
  sectorColors: Record<string, string>
  /** Q-167: optional so a cached response from before the field existed still renders. */
  excludedMembers?: readonly ExcludedMember[]
}) {
  // Q-136 red-team F2: this tab re-averaged EVERY result in the browser, so an
  // instrument that never opened a position (BTC) came back as a "Crypto 0.0%"
  // sector row, a 0.0% risk/return row beside a -59.5% excess, and a choice in
  // the period panel — after the server had excluded it. One rule, shared.
  // Q-167: the same applies to a member the server excluded from the dated
  // combine (stale data). The Overview heatmap renders the server's
  // sectorSummary, which already excludes it; re-averaging it in here would
  // show a different sector figure on the next tab.
  const results = withoutExcludedMembers(all, excludedMembers).filter((r) => !isUntradeable(r))
  const omitted = all.filter(isUntradeable).map((r) => r.ticker)

  // ── Sector performance table ──────────────────────────────────────────────
  const sectorRows: SectorRow[] = Object.entries(
    results.reduce<Record<string, { ret: number; ann: number; trades: number; winRate: number; sharpe: number | null; tickers: string[]; count: number }>>((acc, r) => {
      if (!acc[r.sector]) acc[r.sector] = { ret: 0, ann: 0, trades: 0, winRate: 0, sharpe: null, tickers: [], count: 0 }
      const s = acc[r.sector]
      s.ret += r.totalReturn
      s.ann += r.annualizedReturn
      s.trades += r.totalTrades
      s.tickers.push(r.ticker)
      s.count++
      return acc
    }, {})
  ).map(([sector, data]) => ({
    sector,
    color: sectorColors[sector] ?? '#64748b',
    totalReturn: data.ret / Math.max(data.count, 1),
    annReturn: data.ann / Math.max(data.count, 1),
    avgTrades: Math.round(data.trades / Math.max(data.count, 1)),
    tickers: data.tickers,
  })).sort((a, b) => b.annReturn - a.annReturn)

  return (
    <div className="space-y-6">
      {omitted.length > 0 && (
        <p role="status" data-testid="analysis-omitted" className="text-[11px] text-amber-300">
          Not shown here: {omitted.join(', ')} — never opened a position (one unit costs more than a position&apos;s allocation).
        </p>
      )}
      {excludedMembers.length > 0 && (
        <p role="status" data-testid="analysis-excluded-members" className="text-[11px] text-amber-300">
          {/* Q-167 F6: the reason decides the sentence — an 'undated' member
              has no history that "stops before" anything. */}
          Not shown here:{' '}
          {excludedMembers.map((m) => (m.reason === 'stale'
            ? `${m.ticker} (data ends ${m.lastBarDate ?? 'unknown'})`
            : `${m.ticker} (no usable dates)`)).join(', ')} — left out of the portfolio figures, because
          their dates cannot be lined up with the rest of the portfolio&apos;s.
        </p>
      )}
      {/* Sector Performance Table */}
      <div className="bg-slate-900/60 rounded-2xl border border-slate-800 p-6">
        <h2 className="text-sm font-semibold text-white mb-4 uppercase tracking-wider text-slate-400">
          Performance Attribution by Sector
        </h2>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <caption className="sr-only">Performance attribution by sector — annualised return, total return, and ranking</caption>
            <thead>
              <tr className="border-b border-slate-800">
                {['Sector', 'Ann. Return', 'Total Return', 'Avg Trades', 'vs B&H α', 'Rank'].map(h => (
                  <th key={h} scope="col" className="px-4 py-2 text-left text-slate-400 uppercase tracking-wider">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/50">
              {sectorRows.map((row, i) => (
                <tr key={row.sector} className="hover:bg-slate-800/30">
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-2">
                      <div className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: row.color }} />
                      <span className="text-slate-300 font-medium">{row.sector}</span>
                      <span className="text-slate-400 text-[10px]">({row.tickers.length} instr.)</span>
                    </div>
                  </td>
                  <td className={`px-4 py-3 font-mono font-bold ${row.annReturn >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
                    {formatSignedPercent(row.annReturn, 1)}
                  </td>
                  <td className={`px-4 py-3 font-mono ${row.totalReturn >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
                    {formatSignedPercent(row.totalReturn, 1)}
                  </td>
                  <td className="px-4 py-3 font-mono text-slate-400">{row.avgTrades}</td>
                  <td className="px-4 py-3 font-mono text-cyan-400">
                    {i === 0 ? '🏆 Top' : i === sectorRows.length - 1 ? '📉 Bot' : '—'}
                  </td>
                  <td className="px-4 py-3">
                    <span className={`text-xs px-2 py-0.5 rounded font-bold ${i < 3 ? 'bg-emerald-500/20 text-emerald-400' : 'bg-slate-800 text-slate-400'}`}>
                      #{i + 1}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Risk/Return Matrix */}
      <div className="bg-slate-900/60 rounded-2xl border border-slate-800 p-6">
        <h2 className="text-sm font-semibold text-white mb-4 uppercase tracking-wider text-slate-400">
          Risk/Return Map
        </h2>
        {/* Q-143 red-team R1: the rate the Sharpe pairs below were computed with. */}
        <p data-testid="sharpe-rf" className="mb-3 text-[11px] text-slate-400">{riskFreeNote(results.map((r) => r.sharpeBasis))}</p>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <caption className="sr-only">Risk/return matrix — per-ticker annualised return, drawdown, Sharpe and Sortino each beside buy-and-hold of the same name, the Sharpe difference with its standard error, average invested share, win rate, and excess vs buy-and-hold</caption>
            <thead>
              <tr className="border-b border-slate-800">
                {['Ticker', 'Sector', 'Ann. Ret', 'Max DD', 'Sharpe', 'B&H Sharpe', SHARPE_DIFF_LABEL, 'Sortino', 'B&H Sortino', 'Invested', 'Win Rate', 'PF', 'B&H Ret', 'Excess'].map(h => (
                  <th key={h} scope="col" className="px-3 py-2 text-left text-slate-400 uppercase tracking-wider">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/50">
              {[...results]
                .sort((a, b) => b.annualizedReturn - a.annualizedReturn)
                .map(r => {
                  const sectorColor = sectorColors[r.sector] ?? '#64748b'
                  return (
                    <tr key={r.ticker} className="hover:bg-slate-800/30">
                      <td className="px-3 py-2 font-mono font-bold text-white">{r.ticker}</td>
                      <td className="px-3 py-2">
                        <span className="text-[10px] px-1.5 py-0.5 rounded" style={{ color: sectorColor, backgroundColor: sectorColor + '20' }}>
                          {r.sector}
                        </span>
                      </td>
                      <td className={`px-3 py-2 font-mono font-bold ${r.annualizedReturn >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
                        {formatSignedPercent(r.annualizedReturn, 1)}
                      </td>
                      <td className="px-3 py-2 font-mono text-red-400">
                        {formatSignedPercent(-Math.abs(r.maxDrawdown), 1)}
                      </td>
                      {/*
                        I1/I2 (Q110-Q4, 2026-09-05) — a missing risk metric must
                        say WHY, not merely go blank. Twenty of 56 instruments
                        never open a position over the window, and a bare "—"
                        beside a real drawdown reads as a data failure. Until
                        this fix those twenty rendered Sortino −15.87 — the
                        constant −sqrt(252), which is what the formula collapses
                        to on a flat series — next to a Sharpe that already said
                        "—". Nulling the number without naming the reason would
                        trade a confidently wrong figure for a silent one, and I2
                        is explicit that a state must be VISIBLE, not just
                        non-misleading.
                      */}
                      <td className={`px-3 py-2 font-mono ${sharpeTone(r)}`}
                        title={pairedSharpe(r) != null ? headlineSharpeTitle(r.sharpeBasis?.strategyBasis, r.sharpeBasis?.strategyIid) : undefined}>
                        {pairedSharpe(r) != null
                          ? formatHeadlineSharpe(r.sharpeRatio, r.sharpeBasis?.strategyBasis)
                          : <span className="text-slate-500" title={r.totalTrades === 0 ? NO_RATIO_TITLE : UNPAIRED_TITLE}>{r.totalTrades === 0 ? 'no trades' : '—'}</span>}
                      </td>
                      <td className="px-3 py-2 font-mono text-slate-400"
                        title={pairedSharpe(r) != null ? headlineSharpeTitle(r.sharpeBasis?.comparatorBasis, r.sharpeBasis?.comparatorIid) : undefined}>
                        {pairedSharpe(r) != null ? formatHeadlineSharpe(r.comparatorSharpe, r.sharpeBasis?.comparatorBasis) : '—'}
                      </td>
                      <td className="px-3 py-2 font-mono text-slate-400" title={sharpeDiffTitle(r)}>
                        {formatSharpeDiff(r)}
                      </td>
                      {/* Q-143: Sortino has no standard error here, so it is
                          never coloured — it sits beside buy-and-hold's. */}
                      <td className="px-3 py-2 font-mono text-slate-300">
                        {r.sortinoRatio != null && r.comparatorSortino != null
                          ? r.sortinoRatio.toFixed(2)
                          : <span className="text-slate-500" title={r.totalTrades === 0 ? NO_RATIO_TITLE : UNPAIRED_TITLE}>{r.totalTrades === 0 ? 'no trades' : '—'}</span>}
                      </td>
                      <td className="px-3 py-2 font-mono text-slate-400">
                        {r.sortinoRatio != null && r.comparatorSortino != null ? r.comparatorSortino.toFixed(2) : '—'}
                      </td>
                      <td className="px-3 py-2 font-mono text-slate-400">
                        {r.avgGrossExposure != null && Number.isFinite(r.avgGrossExposure) ? `${(r.avgGrossExposure * 100).toFixed(1)}%` : '—'}
                      </td>
                      {/* Q-167 (QV-2): a zero-trade row rendered "0%" here — a
                          measured-looking loss rate for an instrument that never
                          traded. winRate is now null, shown like the Sharpe cells. 
                      Q-168 (QV-2): one neutral colour — it was emerald at >= 50%,
                      against a ~58.5% same-hold base rate, on a median of 4 trades. */}
                      <td className={`px-3 py-2 font-mono ${r.winRate != null ? 'text-slate-300' : 'text-slate-400'}`}>
                        {r.winRate != null
                          ? `${(r.winRate * 100).toFixed(0)}%`
                          : <span className="text-slate-500" title="No position was ever closed, so there is no win rate">no trades</span>}
                      </td>
                      <td className="px-3 py-2 font-mono text-slate-400">
                        {formatProfitFactor(r.profitFactor)}
                      </td>
                      <td className={`px-3 py-2 font-mono ${r.bnhReturn >= 0 ? 'text-slate-300' : 'text-red-300'}`}>
                        {formatSignedPercent(r.bnhReturn, 1)}
                      </td>
                      <td className={`px-3 py-2 font-mono font-bold ${r.excessReturn >= 0 ? 'text-cyan-400' : 'text-orange-400'}`}>
                        {formatSignedPercent(r.excessReturn, 1)}
                      </td>
                    </tr>
                  )
                })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Performance by period */}
      <PeriodSplitPanel results={results} />
    </div>
  )
}
