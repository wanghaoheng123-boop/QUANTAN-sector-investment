'use client'

/**
 * Performance by period — the Analysis tab's per-instrument split.
 *
 * Q-139: this panel was titled "Walk-Forward / Overfitting Check" and showed
 * "Rolling Quarterly Performance" and an "In-Sample Ann. Return". The engine
 * fits nothing, so there is no in-sample period; the "quarters" were four
 * ~1-year slices; and "B&H Ann. Return" printed a TOTAL return. It now says
 * what it computes (lib/backtest/periodSplit.ts), and the component is renamed
 * PeriodSplitPanel so its name does not repeat the claim.
 *
 * Q-054-NEW (Phase 16 S2): extracted from app/backtest/page.tsx; owns its
 * ticker-select state.
 *
 * Q-143 (2026-12-05): the periods are computed on the SERVER
 * (`BacktestResult.periodSplit`, lib/backtest/periodSplit.ts), because the
 * excess Sharpe needs the position-value and buy-and-hold curves, which are
 * not sent to the browser. Each period's Sharpe is shown beside buy-and-hold
 * of the same name over the same period, with the difference and its standard
 * error. A response without the split (served from a cache older than the
 * field) shows "—" and says why; it is NOT recomputed here from the equity
 * curve, which is what produced the old idle-cash-penalised figure.
 */

import { useEffect, useMemo, useState } from 'react'
import type { BacktestResult, PeriodStats } from '@/lib/backtest/engine'
import { tradingDaysPerYear } from '@/lib/backtest/calendar'
import { CLAIM_Z } from '@/lib/quant/excessSharpe'
import { INDISTINGUISHABLE_TEXT, formatHeadlineSharpe, riskFreeNote } from '@/lib/backtest/formatMetrics'

const PERIODS = 4

function pct(v: number | null | undefined, digits = 1): string {
  return v == null || !Number.isFinite(v) ? '—' : `${(v * 100).toFixed(digits)}%`
}
function ratio(v: number | null | undefined): string {
  return v == null || !Number.isFinite(v) ? '—' : v.toFixed(2)
}
function signed(v: number): string {
  return `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(2)}`
}

export function PeriodSplitPanel({ results }: { results: BacktestResult[] }) {
  const tickers = useMemo(() => results.map((r) => r.ticker), [results])
  const [selectedTicker, setSelectedTicker] = useState(results[0]?.ticker ?? '')
  // Resync when the parent's `results` prop changes (e.g., ticker selector
  // filter updates upstream). Without this, a previously-picked ticker that
  // no longer appears in `results` left the panel stuck on 'No instrument
  // data available' permanently.
  useEffect(() => {
    if (tickers.length === 0) return
    if (!tickers.includes(selectedTicker)) {
      setSelectedTicker(tickers[0])
    }
  }, [tickers, selectedTicker])
  const selected = results.find(r => r.ticker === selectedTicker)

  const daysPerYear = selected ? tradingDaysPerYear(selected.ticker, selected.sector) : 252
  // Optional at runtime: a CDN-cached response from before Q-143 lacks it.
  const periods: PeriodStats[] | undefined = (selected as (BacktestResult & { periodSplit?: PeriodStats[] }) | undefined)?.periodSplit

  if (!selected) return <div className="text-slate-400 text-sm py-8 text-center">No instrument data available.</div>

  const monthsPerPeriod = periods != null && periods.length > 0 ? Math.round((periods[0].bars / daysPerYear) * 12) : null

  return (
    <div className="bg-slate-900/60 rounded-2xl border border-slate-800 p-6">
      <div className="flex items-center justify-between mb-4">
        <h2 className="text-sm font-semibold text-white uppercase tracking-wider text-slate-400">
          Performance by Period
        </h2>
        <select
          value={selectedTicker}
          onChange={e => setSelectedTicker(e.target.value)}
          aria-label="Instrument"
          className="bg-slate-800 text-slate-300 text-xs rounded px-2 py-1 border border-slate-700"
        >
          {tickers.map(t => <option key={t} value={t}>{t}</option>)}
        </select>
      </div>

      {periods == null && (
        <p className="mb-4 text-xs text-slate-400" role="status">
          Period figures: — (not in this response — it was served from a cache older than the period split;
          recompute the backtest to see them).
        </p>
      )}
      {periods != null && periods.length > 0 && (
        <div className="mb-4">
          <div className="text-xs text-slate-400 mb-2">
            {PERIODS} consecutive periods{monthsPerPeriod != null ? ` of about ${monthsPerPeriod} months` : ''}, oldest first — {selectedTicker}
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {periods.map(p => (
              <div key={p.index} className="bg-slate-800/60 rounded-lg p-3 border border-slate-700/50">
                <div className="text-[10px] text-slate-400 mb-1">Period {p.index}</div>
                <div className={`text-lg font-bold font-mono ${(p.annualizedReturn ?? 0) >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
                  {pct(p.annualizedReturn)}
                </div>
                <div className="text-[10px] text-slate-400 mt-0.5">annualised</div>
                <div className="text-[10px] text-slate-400 mt-0.5">
                  {/* Q-143 R1: "(Lo)" marks a Lo-adjusted headline; Δ below is the unadjusted pair's. Never coloured. */}
                  Sharpe: {formatHeadlineSharpe(p.sharpe, p.sharpeBasisKind)} · B&amp;H {formatHeadlineSharpe(p.comparatorSharpe, p.comparatorBasisKind)}
                </div>
                {p.sharpe != null && p.sharpeDiff != null && p.sharpeDiffSE != null && (
                  <div
                    className="text-[10px] text-slate-400 mt-0.5"
                    title={`Difference of the unadjusted Sharpe ratios and its standard error (Jobson & Korkie 1981, Memmel 2003); z = ${ratio(p.sharpeDiffZ)}.${
                      p.sharpeDiffZ != null && Math.abs(p.sharpeDiffZ) < CLAIM_Z
                        ? ` ${INDISTINGUISHABLE_TEXT}`
                        : ''}`}
                  >
                    Δ (iid, unadjusted) {signed(p.sharpeDiff)} ± {p.sharpeDiffSE.toFixed(2)}
                  </div>
                )}
                <div className="text-[10px] text-slate-400 mt-0.5">
                  Invested {pct(p.avgGrossExposure)} · B&amp;H total {pct(p.comparatorTotalReturn)}
                </div>
                <div className={`text-[10px] mt-0.5 ${p.totalReturn >= 0 ? 'text-emerald-500' : 'text-red-500'}`}>
                  Period total: {pct(p.totalReturn)}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Whole-window figures, all TOTAL returns over the same traded window. */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="bg-slate-800/40 rounded-lg p-3 border border-slate-700/50">
          <div className="text-[10px] text-slate-400 uppercase mb-1">Strategy total return</div>
          <div className={`text-xl font-bold font-mono ${selected.totalReturn >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
            {pct(selected.totalReturn)}
          </div>
        </div>
        <div className="bg-slate-800/40 rounded-lg p-3 border border-slate-700/50">
          <div className="text-[10px] text-slate-400 uppercase mb-1">Buy &amp; hold total return</div>
          <div className={`text-xl font-bold font-mono ${selected.bnhReturn >= 0 ? 'text-slate-300' : 'text-red-300'}`}>
            {pct(selected.bnhReturn)}
          </div>
        </div>
        <div className="bg-slate-800/40 rounded-lg p-3 border border-slate-700/50">
          <div className="text-[10px] text-slate-400 uppercase mb-1">Excess vs buy &amp; hold</div>
          <div className={`text-xl font-bold font-mono ${selected.excessReturn >= 0 ? 'text-cyan-400' : 'text-orange-400'}`}>
            {pct(selected.excessReturn)}
          </div>
        </div>
      </div>

      <div className="mt-3 text-[10px] text-slate-400">
        The strategy has no fitted parameters, so there is no in-sample or out-of-sample period to compare and this
        is not an overfitting test. The single pass is split into consecutive periods to show whether the result
        comes from one stretch of the window. Idle cash earns nothing in this simulation. Sharpe here is the return
        in excess of the risk-free rate on the capital actually invested, so idle cash is neither charged that rate
        nor credited with it, and the figure does not change with position size. Each period&apos;s Sharpe is shown
        beside buy-and-hold of the same name over the same period, on the same basis; a difference
        within {CLAIM_Z} standard errors is indistinguishable from holding the same name.
        {/* Q-143 red-team R1: this footnote named the rate before Q-143 and must again. */}
        {' '}<span data-testid="sharpe-rf">{riskFreeNote([selected.sharpeBasis])}</span>
      </div>
    </div>
  )
}
