'use client'

import { LocalTime } from '@/components/LocalTime'
import type { DarkPoolAnalysis } from '@/lib/darkpool'
import { formatPrice, formatQuoteAge, formatSignedPoints, priceDigits } from '@/lib/format'

// ─── Props ────────────────────────────────────────────────────────────────────

interface DarkPoolPanelProps {
  ticker: string
  /** Short interest and share counts loaded from /api/darkpool/[ticker] */
  apiData?: DarkPoolAnalysis | null
  /** True while fetching apiData */
  apiLoading?: boolean
  /** Q-140: the request itself failed (non-2xx or network); said, not hidden. */
  apiError?: string | null
}

// ─── Helpers ───────────────────────────────────────────────────────────────────

function fmtShares(n: number | null | undefined): string {
  if (n == null) return '—'
  if (n >= 1e9) return `${(n / 1e9).toFixed(2)}B`
  if (n >= 1e6) return `${(n / 1e6).toFixed(2)}M`
  if (n >= 1e3) return `${(n / 1e3).toFixed(0)}K`
  return n.toFixed(0)
}

function fmtPct(n: number | null | undefined, decimals = 2): string {
  if (n == null) return '—'
  return `${n.toFixed(decimals)}%`
}

// ─── Component ────────────────────────────────────────────────────────────────

export default function DarkPoolPanel({
  ticker,
  apiData,
  apiLoading = false,
  apiError = null,
}: DarkPoolPanelProps) {
  const metrics = apiData?.metrics
  const statusNote = apiData?.statusNote ?? null
  const shortPct = metrics?.shortFloatPct ?? null
  // Q-149: the sub-label names what is known, in the order a reader needs it.
  // A settlement date older than a missed reporting cycle says STALE with its
  // age (I2), rather than printing an old date as if it were current.
  const staleMark =
    metrics?.shortInterestStale && metrics.shortInterestAgeDays != null ? `STALE (${metrics.shortInterestAgeDays} days)` : null
  const shortSub = [
    metrics?.sharesShorted != null ? `${fmtShares(metrics.sharesShorted)} shares` : null,
    metrics?.shortInterestAsOf ? `as of ${metrics.shortInterestAsOf}` : null,
    staleMark,
  ].filter(Boolean).join(' · ') || 'not reported'
  // Q149-R2-10: Days to Cover is divided from the same settlement date as the
  // short count, so it is exactly as old. A mark on one card and not the other
  // would present half of one report as current.
  const daysToCoverSub = [
    'as reported by Yahoo; not computed from the volume shown',
    metrics?.daysToCover != null ? staleMark : null,
  ].filter(Boolean).join(' · ')
  // Q149-D2: a float the vendor reported and the route withheld is not "not reported".
  const floatWithheldSub =
    metrics?.floatWithheld === 'exceeds-shares-out'
      ? 'Float withheld: larger than shares outstanding'
      : metrics?.floatWithheld === 'inconsistent-with-short-interest'
        ? 'Float withheld: inconsistent with the short-interest figures'
        : null
  // Q149-R2-2: with the float withheld, the short % printed beside it is on the
  // vendor's own denominator, which for these names is often shares outstanding.
  const floatSub =
    metrics?.sharesFloat != null
      ? `Float ${fmtShares(metrics.sharesFloat)}`
      : floatWithheldSub != null
        ? shortPct != null
          ? `${floatWithheldSub} · short % is on Yahoo's own denominator`
          : floatWithheldSub
        : 'Float not reported'

  return (
    <div className="space-y-4">
      {/* ── Short interest and share counts (Yahoo) ───────────────────── */}
      {apiLoading && !apiData && (
        <div className="rounded-xl border border-amber-500/20 bg-amber-950/10 p-4 space-y-2 animate-pulse">
          <div className="h-4 bg-slate-800 rounded w-2/3" />
          <div className="h-3 bg-slate-800 rounded w-1/2" />
        </div>
      )}

      {apiError && !apiLoading && !apiData && (
        <div role="status" className="rounded-xl border border-amber-800/40 bg-amber-950/20 p-3 text-xs text-amber-300">
          {apiError}
        </div>
      )}

      {apiData && !apiLoading && (
        <>
          {/* Status note when no real data. Q-140: a FAILED fetch (`degraded`) is
              styled as a failure, not as an informational note about coverage. */}
          {statusNote && (
            <div
              role={apiData.degraded ? 'status' : undefined}
              className={apiData.degraded
                ? 'rounded-xl border border-amber-800/40 bg-amber-950/20 p-3 text-xs text-amber-300 leading-relaxed'
                : 'rounded-xl border border-slate-700 bg-slate-900/40 p-3 text-xs text-slate-400 leading-relaxed'}
            >
              <span className="text-amber-300/80 font-semibold">{apiData.degraded ? 'Unavailable: ' : 'Note: '}</span>
              {statusNote}
            </div>
          )}

          {/* Q-149: this grid's first card was "Off-Exchange Vol", sub-labelled
              "Finra BATS", for a value no field supplied — it was "—" on every
              ticker. No data source here publishes off-exchange volume, so the
              panel says that once, instead of rendering an empty card that
              credits a venue. */}
          <p className="text-xs text-slate-400 leading-relaxed">
            Off-exchange (dark-pool) volume is not published by this data source. The figures below are
            short interest and share counts.
          </p>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            <MetricCard label="Short Interest (% as reported)" value={fmtPct(shortPct, 2)} sub={shortSub} />
            <MetricCard
              label="Days to Cover"
              value={metrics?.daysToCover != null ? metrics.daysToCover.toFixed(1) : '—'}
              sub={daysToCoverSub}
            />
            <MetricCard label="10-Day Avg Volume" value={fmtShares(metrics?.avgDailyVolume)} sub={metrics?.volumeUnit ? `${metrics.volumeUnit} per day` : 'per day'} />
            <MetricCard
              label="Shares Outstanding"
              value={fmtShares(metrics?.sharesOutstanding)}
              sub={floatSub}
            />
          </div>

          {/* Q-149: this was a "Short Interest Signal" banner — DISTRIBUTION above
              10% of float, ACCUMULATION below 5% — in red and green. Short
              interest does not say who is buying, the bands had no source, and
              the field was read 100× too small, so every stock (GME included)
              was labelled ACCUMULATION, and every ETF, which has no short
              interest figure at all, was told its short interest was
              "moderate". What the number is, stated plainly, replaces it. */}
          {shortPct != null && (
            <p className="text-[10px] text-slate-400 leading-relaxed">
              Short interest is the number of shares sold short and not yet bought back, reported twice a
              month as of a settlement date. The percentage is Yahoo&apos;s own: its denominator is usually the
              float, but for some dual-class and ADR names it tracks shares outstanding. It is not a measure of
              off-exchange trading.
            </p>
          )}

          {/* Price */}
          {apiData.quote.price != null && apiData.quote.price > 0 && (
            <div className="flex items-center gap-3 text-xs text-slate-400">
              <span>
                Last:{' '}
                <span className="text-white font-mono">
                  {formatPrice(apiData.quote.price, apiData.quote.currency, priceDigits(apiData.quote.price, ticker))}
                </span>
              </span>
              {/* Phase 14 wave 22: defensive Number.isFinite gate before .toFixed().
                  The `price > 0` check one level up only gated the price span; the
                  changePct branch dereferenced an unvalidated number and could
                  crash the whole panel with "Cannot read properties of null
                  (reading 'toFixed')" when Yahoo returned a halt quote. */}
              {apiData.quote.changePct != null && Number.isFinite(apiData.quote.changePct) && (
                <span
                  className={
                    apiData.quote.changePct >= 0 ? 'text-green-400' : 'text-red-400'
                  }
                >
                  {formatSignedPoints(apiData.quote.changePct)}
                </span>
              )}
              {apiData.quote.quoteTime && (
                <span className="text-slate-400">
                  {formatQuoteAge(apiData.quote)}
                </span>
              )}
            </div>
          )}

          {/* Data source line. */}
          <div className="text-[10px] text-slate-400 leading-relaxed">
            Source for the figures above: Yahoo Finance (short interest, share counts, 10-day average
            volume).{' '}
            {apiData.fetchedAt && (
              <>Fetched: <LocalTime value={apiData.fetchedAt} withDate />.</>
            )}
          </div>
        </>
      )}

    </div>
  )
}

function MetricCard({
  label,
  value,
  sub,
}: {
  label: string
  value: string
  sub: string
}) {
  return (
    <div className="rounded-xl border border-slate-800 bg-slate-900/40 p-3">
      <div className="text-[10px] text-slate-400 mb-1 leading-tight">{label}</div>
      <div className="text-lg font-bold font-mono text-white">{value}</div>
      <div className="text-[10px] text-slate-400 mt-0.5 leading-tight">{sub}</div>
    </div>
  )
}
