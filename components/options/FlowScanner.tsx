'use client'

import type { UnusualFlowItem } from '@/lib/options/flow'
import { UNUSUAL_VOLUME_MULTIPLIER, MIN_UNUSUAL_VOLUME } from '@/lib/options/flow'
import { MetricTooltip } from '@/components/MetricTooltip'
import { toIsoDate } from '@/lib/format'

const HEADER_TOOLTIPS: Record<string, string> = {
  Volume: 'volume',
  OI: 'openInterest',
  'Vol/OI': 'volumeToOI',
  IV: 'iv',
}

interface Props {
  items: UnusualFlowItem[]
  /**
   * The vendor delay the route declares (`dataProvenance.delayedMinutes`);
   * null when the payload does not state one. Red-team R4: this was
   * hand-typed as "15 minutes" in the note.
   */
  delayedMinutes: number | null
}

/**
 * Q-165 (DV-1): the screen, stated as a fact. The panel used to add a
 * BULLISH / BEARISH label per row and overall, from one delayed last price
 * against the ask; the data carries no trade side, so it is gone.
 */
function screenNote(delayedMinutes: number | null): string {
  // R4: "the latest session's total as of the vendor's update" — the panel
  // loads once and does not refresh, and outside the session the figure is
  // the previous session's, so "the day's total so far" was false.
  const delay = typeof delayedMinutes === 'number' && Number.isFinite(delayedMinutes) && delayedMinutes > 0
    ? `, delayed by at least ${delayedMinutes} minutes`
    : "; the vendor's delay is not stated"
  return (
    `Contracts with volume at least ${UNUSUAL_VOLUME_MULTIPLIER}× open interest and at least ${MIN_UNUSUAL_VOLUME} contracts, ` +
    `front expiry only. Volume is the latest session's total as of the vendor's update${delay}; open interest as of the ` +
    "vendor's last update. The data carries no trade side, so it does not say whether contracts were bought or sold, or " +
    `opened or closed. Rows marked OI n/a came from the vendor without open interest, so the ${UNUSUAL_VOLUME_MULTIPLIER}× ` +
    'test could not be applied to them.'
  )
}

// Phase 14 wave 41 — defensive numeric guards. The function previously
// assumed `v: number` matched the TS type, but JSON.parse can deliver
// null / NaN / Infinity for missing or malformed Yahoo fields, and
// `(null as unknown as number) >= 1_000_000` evaluates as false → falls
// through to `String(null)` → "null" rendered in the volume cell.
function fmtVol(v: unknown): string {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) return '—'
  if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(1)}M`
  if (v >= 1_000) return `${(v / 1_000).toFixed(0)}K`
  return String(Math.round(v))
}

/** Safe `.toFixed(n)` — same defensive contract as fmtVol. */
function fmtFixed(v: unknown, digits = 2, fallback = '—'): string {
  if (typeof v !== 'number' || !Number.isFinite(v)) return fallback
  return v.toFixed(digits)
}

/**
 * Vol/OI cell. Q-165 (DV-4): open interest 0 used to come through as the
 * sentinel 9_999 and render "9999.0x"; the ratio is undefined there, so the
 * cell says what is true instead. The old `=== Infinity` branch was dead —
 * the sentinel had already replaced Infinity, and JSON cannot carry it.
 */
function fmtVolumeToOI(item: UnusualFlowItem): string {
  // Red-team R1 (I2): missing is not zero. Older payloads lack the flag, so a
  // null open interest also reads as missing.
  if (item.oiMissing || item.openInterest == null) return 'OI n/a'
  if (item.oiZero) return 'new (OI 0)'
  return typeof item.volumeToOI === 'number' && Number.isFinite(item.volumeToOI)
    ? `${item.volumeToOI.toFixed(1)}x`
    : '—'
}

export default function FlowScanner({ items, delayedMinutes }: Props) {
  if (items.length === 0) {
    return (
      <div className="text-center py-6 text-gray-500 text-sm">
        No unusual flow detected for this expiry.
      </div>
    )
  }

  return (
    <div className="space-y-3">
      <p className="text-[11px] leading-snug text-gray-500">
        {screenNote(delayedMinutes)} <span className="text-gray-400">({items.length} listed)</span>
      </p>

      {/* Flow table */}
      <div className="overflow-x-auto">
        <table className="w-full text-xs">
          {/* F6.4 (Phase 13 S2): caption + scope for screen readers — WCAG 1.3.1. */}
          <caption className="sr-only">Unusual options flow — contract symbol, side (call or put), strike, expiry, volume, open interest, volume-over-OI ratio, implied volatility and last price.</caption>
          <thead>
            <tr className="border-b border-gray-700 text-gray-500">
              <th scope="col" className="text-left py-1 px-2">Contract</th>
              <th scope="col" className="text-center py-1 px-2">Type</th>
              <th scope="col" className="text-right py-1 px-2">Strike</th>
              <th scope="col" className="text-right py-1 px-2">Expiry</th>
              {(['Volume', 'OI', 'Vol/OI', 'IV'] as const).map((h) => (
                <th key={h} scope="col" className="text-right py-1 px-2">
                  <span className="inline-flex items-center justify-end">
                    {h}<MetricTooltip metricKey={HEADER_TOOLTIPS[h]} compact />
                  </span>
                </th>
              ))}
              <th scope="col" className="text-right py-1 px-2">Last</th>
            </tr>
          </thead>
          <tbody>
            {items.slice(0, 20).map((item) => (
              <tr key={item.contractSymbol} className="border-b border-gray-800/50 hover:bg-gray-800/30">
                <td className="py-1 px-2 font-mono text-gray-400 text-xs">{item.contractSymbol}</td>
                <td className="py-1 px-2 text-center">
                  {/* Neutral styling: call/put is the contract's type, not a
                      direction (it used to be green/red). */}
                  <span className="text-xs px-1.5 py-0.5 rounded bg-slate-700/40 text-slate-300">
                    {item.side}
                  </span>
                </td>
                <td className="py-1 px-2 text-right font-mono text-gray-300">${item.strike}</td>
                <td className="py-1 px-2 text-right text-gray-400">
                  {/* Phase 14 wave 41 — fix: `item.expiration` is typed as Date but is
                      a STRING at runtime (JSON.parse cannot reconstruct Date instances).
                      The prior `.toISOString()` call crashed the whole FlowScanner panel.
                      `toIsoDate` accepts Date | string | number safely. */}
                  {toIsoDate(item.expiration, '—')}
                </td>
                <td className="py-1 px-2 text-right font-mono text-gray-200">{fmtVol(item.volume)}</td>
                <td className="py-1 px-2 text-right font-mono text-gray-400">
                  {/* R1: a genuine 0 is "0"; a missing value is "n/a", never "—" or 0. */}
                  {item.openInterest == null ? 'n/a' : fmtVol(item.openInterest)}
                </td>
                <td className="py-1 px-2 text-right font-mono text-yellow-400">
                  {fmtVolumeToOI(item)}
                </td>
                <td className="py-1 px-2 text-right font-mono text-gray-400">
                  {/* Defensive guard for malformed Yahoo IV (null/NaN). */}
                  {Number.isFinite(item.impliedVolatility)
                    ? `${(item.impliedVolatility * 100).toFixed(1)}%`
                    : '—'}
                </td>
                <td className="py-1 px-2 text-right font-mono text-gray-300">
                  ${fmtFixed(item.lastPrice, 2)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {items.length > 20 && (
        <p className="text-xs text-gray-400">Showing top 20 of {items.length} unusual contracts.</p>
      )}
    </div>
  )
}
