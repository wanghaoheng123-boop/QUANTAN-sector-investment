/**
 * Display formatters for backtest result metrics.
 *
 * Extracted so the non-finite handling is unit-testable without a jsdom render
 * (the full component suite is heavy on this workspace's FUSE mount).
 */

import { formatSignedNumber } from '@/lib/format'
import type { SharpeFields } from './sharpeReport'
import { CLAIM_Z } from '@/lib/quant/excessSharpe'

/**
 * Format a profit factor for display.
 *
 * Profit factor is gross profit / gross loss. When an instrument (or the
 * portfolio) has winning trades and ZERO losing trades, the backtest engine
 * reports it as `Infinity` (`core.ts` / `engine.ts`). Crucially, `Infinity`
 * does not survive `JSON.stringify` — `NextResponse.json` turns it into `null`
 * — so by the time the value reaches the client it is `null`, not `Infinity`.
 *
 * The previous inline guard tested only `=== Infinity`, which never matched the
 * post-serialization `null`, so `null.toFixed(2)` threw and crashed the table
 * render. Treat any non-finite / nullish value (the "no losses" case) as ∞.
 */
export function formatProfitFactor(pf: number | null | undefined): string {
  if (pf == null || !Number.isFinite(pf)) return '∞'
  return pf.toFixed(2)
}

/**
 * The Q-143 pairing fields a rendered Sharpe needs, derived from the SSOT type
 * (lib/backtest/sharpeReport.ts) rather than redeclared. The comparator fields
 * are optional here: a CDN-cached response may predate them.
 */
export type SharpePairFields = Pick<SharpeFields, 'sharpeRatio'> &
  Partial<Pick<SharpeFields, 'comparatorSharpe' | 'sharpeDiff' | 'sharpeDiffSE' | 'sharpeDiffZ'>> &
  {
    ticker?: string
    /** Only the basis kinds and iid values are read; a cached response may lack them. */
    sharpeBasis?: Partial<Pick<NonNullable<SharpeFields['sharpeBasis']>,
      'strategyBasis' | 'strategyIid' | 'comparatorBasis' | 'comparatorIid' | 'rfAnnual'>> & { rfSource?: string } | null
  }

/** Column label for the difference: it is the iid pair's, whatever basis the headlines are on. */
export const SHARPE_DIFF_LABEL = 'Δ ± SE (iid, unadjusted)'

/**
 * Q-143 R1: a headline Sharpe as text, marked "(Lo)" when it is Lo's (2002)
 * serial-correlation-adjusted figure rather than the unadjusted one. The
 * difference beside it is always the UNADJUSTED pair's, so without the marker
 * the two cells do not subtract and nothing says why.
 */
export function formatHeadlineSharpe(value: number | null | undefined, basis: 'iid' | 'lo' | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return '—'
  return basis === 'lo' ? `${value.toFixed(2)} (Lo)` : value.toFixed(2)
}

/** Title for a headline cell: names the adjustment and gives the unadjusted figure. */
export function headlineSharpeTitle(basis: 'iid' | 'lo' | null | undefined, iid: number | null | undefined): string | undefined {
  if (basis !== 'lo' || iid == null || !Number.isFinite(iid)) return undefined
  return `Lo (2002)-adjusted for serial correlation — the lower of the two estimates is shown; unadjusted (iid): ${iid.toFixed(2)}. ` +
    'The difference column uses the unadjusted pair.'
}

/**
 * Q-143: the Sharpe as rendered — only when its comparator travels with it
 * (owner decision 2026-11-19). A response from before the comparator existed
 * carries the OLD idle-cash-penalised figure, so it renders "—", not a lone
 * number of a different construction.
 */
export function pairedSharpe(r: SharpePairFields): number | null {
  return r.sharpeRatio != null && Number.isFinite(r.sharpeRatio) &&
    r.comparatorSharpe != null && Number.isFinite(r.comparatorSharpe) &&
    r.sharpeDiffSE != null && Number.isFinite(r.sharpeDiffSE)
    ? r.sharpeRatio
    : null
}

/** "+0.09 ± 0.32" — the difference of the unadjusted pair and its SE; "—" when unpaired. */
export function formatSharpeDiff(r: SharpePairFields): string {
  if (pairedSharpe(r) == null || r.sharpeDiff == null || r.sharpeDiffSE == null) return '—'
  return `${formatSignedNumber(r.sharpeDiff)} ± ${r.sharpeDiffSE.toFixed(2)}`
}

/**
 * The words for a difference below the claim bar — one threshold (CLAIM_Z)
 * for the words and the colour (Q-143 red-team R6).
 */
export const INDISTINGUISHABLE_TEXT = `Within ${CLAIM_Z} standard errors: indistinguishable from holding the same name.`

/** Tooltip for the difference cell; names the test and the claim bar. */
export function sharpeDiffTitle(r: SharpePairFields): string | undefined {
  if (pairedSharpe(r) == null || r.sharpeDiffZ == null || !Number.isFinite(r.sharpeDiffZ)) return undefined
  return `Difference of the unadjusted Sharpe ratios (strategy − buy-and-hold${r.ticker ? ` of ${r.ticker}` : ''}) ` +
    `and its standard error (Jobson & Korkie 1981, Memmel 2003); z = ${r.sharpeDiffZ.toFixed(2)}.` +
    (Math.abs(r.sharpeDiffZ) < CLAIM_Z ? ` ${INDISTINGUISHABLE_TEXT}` : '')
}

const RF_SOURCE_LABEL: Record<string, string> = {
  'static-constant': 'static constant',
  // Values a CDN-cached response from the first Q-143 version may carry.
  'fred-cache': 'FRED, latest value',
  'static-fallback': 'static fallback',
}

/**
 * Q-143 red-team R1: the risk-free rate the Sharpe pairs on a surface were
 * computed with, e.g. "rf 4.50% (static constant)". The comparator bears all
 * of it (w = 1), so z moves with it; a surface that shows the pair must say
 * which rate. "rf —" when no result carries the basis; several rates are
 * listed rather than one being picked.
 */
export function formatRiskFreeRate(bases: readonly (SharpePairFields['sharpeBasis'] | undefined)[]): string {
  const seen = new Set<string>()
  for (const b of bases) {
    if (b?.rfAnnual == null || !Number.isFinite(b.rfAnnual)) continue
    const src = b.rfSource != null ? RF_SOURCE_LABEL[b.rfSource] ?? b.rfSource : 'source not stated'
    seen.add(`rf ${(b.rfAnnual * 100).toFixed(2)}% (${src})`)
  }
  return seen.size === 0 ? 'rf — (not in this response)' : [...seen].join('; ')
}

/** The sentence every Sharpe-pair surface carries under its table. */
export function riskFreeNote(bases: readonly (SharpePairFields['sharpeBasis'] | undefined)[]): string {
  return `Sharpe pairs use ${formatRiskFreeRate(bases)}: one annual rate applied to every day of the window, ` +
    'not the rate that held on each day. Buy-and-hold bears all of it; the strategy only on the capital it had invested.'
}
