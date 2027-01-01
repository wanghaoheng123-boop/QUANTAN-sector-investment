'use client'

import { formatPrice, formatSignedNumber } from '@/lib/format'
import type { GexResult, ZeroGammaNullReason } from '@/lib/options/gex'
import { MIN_COVERAGE, ZERO_GAMMA_RANGE_FRACTION } from '@/lib/options/gex'
import { MetricTooltip } from '@/components/MetricTooltip'

interface Props {
  gex: GexResult
  spot: number
}

function fmtGex(v: number): string {
  const abs = Math.abs(v)
  if (abs >= 1e9) return `${formatSignedNumber(v / 1e9, 1)}B`
  if (abs >= 1e6) return `${formatSignedNumber(v / 1e6, 1)}M`
  if (abs >= 1e3) return `${formatSignedNumber(v / 1e3, 0)}K`
  return formatSignedNumber(v, 0)
}

/**
 * Q-165 (DV-3): the panel states the scope and the positioning assumption every
 * bar depends on. Worded as the gex glossary entry words it ("net sellers …
 * net buyers"): "net sell calls and buy puts" reads as an instruction to the
 * shared wording decider (R3). Open interest does not say who holds which side; the sign of
 * every number here follows from this assumption, not from the data.
 */
const SCOPE_NOTE = 'expiry chosen above only'
const ASSUMPTION_NOTE =
  "assumes customers are net sellers of calls and net buyers of puts, so dealers are long calls and short puts; open interest as of the vendor's last update"

const RANGE_PCT = Math.round(ZERO_GAMMA_RANGE_FRACTION * 100)
const COVERAGE_PCT = Math.round(MIN_COVERAGE * 100)

/** Why the zero-gamma flip reads "—". */
const NULL_REASON: Record<ZeroGammaNullReason, string> = {
  no_crossing_in_range: `no crossing within ±${RANGE_PCT}%`,
  range_not_covered: `no crossing where at least ${COVERAGE_PCT}% of the exposure is measured`,
  inputs_inconsistent: 'not computed: pricing inputs do not reproduce the chain\u2019s gammas',
  no_gamma: 'no exposure at any strike',
  low_coverage: 'too little of the exposure is measured',
  invalid_spot: 'spot unavailable',
}

export default function GexChart({ gex, spot }: Props) {
  const { strikeGex, totalGex, coverage } = gex
  /** What the figures cover, when that is not everything. Rounded down: 100% means all. */
  const percent = coverage == null ? 0 : Math.floor(coverage * 100 + 1e-9)
  const share = coverage != null && coverage < 1 ? (percent ? `about ${percent}%` : 'less than 1%') : null
  // Defensive: a payload from an older deployment (or a malformed one) may
  // lack the field — that is "not computed", never a number.
  const flip = typeof gex.zeroGammaLevel === 'number' && Number.isFinite(gex.zeroGammaLevel)
    ? gex.zeroGammaLevel
    : null
  const range = gex.zeroGammaRange
  const flipReason = flip != null ? null
    : gex.zeroGammaReason === 'range_not_covered' && range
      ? formatPrice(range.lo, 'USD') === formatPrice(range.hi, 'USD')
        ? `not searched: away from today's price less than ${COVERAGE_PCT}% of the exposure is measured`
        : `no crossing between ${formatPrice(range.lo, 'USD')} and ${formatPrice(range.hi, 'USD')}, searched up to ±${RANGE_PCT}% as long as ${COVERAGE_PCT}% of the exposure is measured`
      : (gex.zeroGammaReason != null ? NULL_REASON[gex.zeroGammaReason] : undefined) ?? 'not computed'
  // Say why there is nothing to show, instead of an empty chart that looks like one still loading.
  if (totalGex === null || strikeGex.every((s) => s.gex === 0)) {
    return (
      <div className="space-y-1 py-2">
        <p className="text-xs text-gray-400">
          {totalGex === null ? 'Gamma exposure is not shown' : 'No gamma exposure to show'}: {
            totalGex === null ? `${percent ? 'only ' : ''}${share} of it can be measured, and below ${COVERAGE_PCT}% the total can be far off`
              : gex.zeroGammaReason === 'invalid_spot' ? 'the price of the underlying is missing'
                : coverage == null ? 'the vendor reports no open interest for this expiry'
                  : 'it is zero at every strike of this expiry'
          }.
        </p>
        {totalGex === null && (
          <p className="text-[10px] text-gray-400">
            A volatility counts here only when the out-of-the-money option of its strike has a bid and an
            ask. Outside US trading hours many have neither.
          </p>
        )}
      </div>
    )
  }

  // Phase 14 wave 41 (UX-F5): replace spread-based `Math.max(...)` with a
  // reducer. Two reasons:
  //   1. `Math.max(...veryLargeArray)` blows the JS call-stack at ~100k args.
  //      Deep chains for index symbols (SPX/SPY) can approach this scale.
  //   2. The spread evaluates Math.abs(NaN) → NaN, and Math.max(NaN, x) → NaN
  //      for any x. A single non-finite strike GEX would yield maxAbs=NaN
  //      and every subsequent bar width = NaN.
  const maxAbs = strikeGex.reduce(
    (m, s) => (Number.isFinite(s.gex) && Math.abs(s.gex) > m ? Math.abs(s.gex) : m),
    1,
  )
  const BAR_HEIGHT = 18
  const BAR_MAX_WIDTH = 180
  const WIDTH = BAR_MAX_WIDTH * 2 + 80
  /** A place across, as a share of the width: a phone has less than `WIDTH`, and the bars still fit. */
  const across = (px: number) => `${((px / WIDTH) * 100).toFixed(3)}%`
  /** How long a bar must be, on a screen as wide as the chart, for its figure and what else stands in it. */
  const roomFor = (figure: string, strike: number, isPositive: boolean) =>
    6 + figure.length * 5.4 + (isPositive ? 0 : 6 + String(strike).length * 6.3) // The strike stands in the start of a negative bar.
  /** From 640 px the chart has at least 418 px for its `WIDTH`, on a phone at least 254. */
  const SHARE = { wide: 418 / WIDTH, phone: 254 / WIDTH }
  const chartHeight = strikeGex.length * (BAR_HEIGHT + 2)

  // Find range for strike axis annotation
  const allStrikes = strikeGex.map((s) => s.strike)
  const minStrike = Math.min(...allStrikes)
  const maxStrike = Math.max(...allStrikes)

  return (
    <div className="space-y-2">
      {/* Summary row */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
        <span className="text-gray-400 inline-flex items-center">
          Total GEX:<MetricTooltip metricKey="gex" compact />
        </span>
        <span className={totalGex >= 0 ? 'text-emerald-400' : 'text-red-400'}>
          {fmtGex(totalGex)}
        </span>
        {/* Q-165 (DV-3): the zero-gamma level — the spot at which modelled
            dealer gamma, RE-EVALUATED at that spot, changes sign — or "—" with
            the reason. It replaces the strike at which the running sum of
            per-strike GEX changed sign, which is not a price level at all.
            The gammaFlip glossary entry describes this level (Q-165). */}
        <span className="text-gray-400 inline-flex items-center">
          Zero-gamma flip:<MetricTooltip metricKey="gammaFlip" compact />
        </span>
        {flip != null ? (
          <span className="text-yellow-400">{formatPrice(flip, 'USD')}</span>
        ) : (
          <span className="text-gray-400">— ({flipReason})</span>
        )}
        <span className="text-gray-400">Spot:</span>
        <span className="text-gray-300">
          {Number.isFinite(spot) && spot > 0 ? formatPrice(spot, 'USD') : '—'}
        </span>
      </div>
      {share && (
        <p className="text-[10px] text-gray-400">
          {share.replace(/^./, (c) => c.toUpperCase())} of the exposure is measured at today&apos;s price. Contracts without a usable volatility are left out; their share is estimated.
        </p>
      )}

      {/* Bar chart — F6.2 (Phase 13 S2): chart text alternative for screen readers (WCAG 1.1.1). */}
      <div role="region" aria-label="Gamma exposure by strike" tabIndex={0} className="overflow-y-auto max-h-96">
        <svg
          width="100%"
          style={{ maxWidth: WIDTH }}
          height={chartHeight}
          className="font-mono"
          role="img"
          aria-label={
            `Gamma exposure by strike — ${strikeGex.length} strikes from ${minStrike} to ${maxStrike}, ` +
            `total GEX ${fmtGex(totalGex)}` +
            (flip != null ? `, zero-gamma flip at ${formatPrice(flip, 'USD')}` : `, zero-gamma flip: ${flipReason}`) +
            (share ? `, with ${share} of the exposure measured` : '') +
            (Number.isFinite(spot) && spot > 0 ? `. Spot ${formatPrice(spot, 'USD')}.` : '.')
          }
        >
          {strikeGex.map((item, i) => {
            const y = i * (BAR_HEIGHT + 2)
            const barWidth = (Math.abs(item.gex) / maxAbs) * BAR_MAX_WIDTH
            const isPositive = item.gex >= 0
            const x = isPositive ? BAR_MAX_WIDTH : BAR_MAX_WIDTH - barWidth
            const room = roomFor(fmtGex(item.gex), item.strike, isPositive)

            // Spot marker line
            const isNearSpot = Math.abs(item.strike - spot) < (maxStrike - minStrike) / strikeGex.length / 2

            return (
              <g key={item.strike}>
                {/* GEX bar */}
                <rect
                  x={across(x)}
                  y={y}
                  width={across(barWidth)}
                  height={BAR_HEIGHT}
                  fill={isPositive ? '#10b981' : '#ef4444'}
                  opacity={0.8}
                  rx={2}
                />

                {/* Strike label, over a negative bar: its dark edge keeps it readable there */}
                <text
                  x={across(BAR_MAX_WIDTH)}
                  dx={-4}
                  y={y + BAR_HEIGHT * 0.75}
                  textAnchor="end"
                  fontSize={10}
                  stroke="#0f172a"
                  strokeWidth={3}
                  paintOrder="stroke"
                  fill={isNearSpot ? '#a78bfa' : '#9ca3af'}
                >
                  {item.strike}
                </text>

                {/* GEX value, where the bar has room for it: over the strike neither can be read */}
                {barWidth * SHARE.wide >= room && (
                  <text
                    className={barWidth * SHARE.phone >= room ? undefined : 'hidden sm:block'}
                    x={across(isPositive ? x + barWidth : x)}
                    dx={isPositive ? -3 : 3}
                    y={y + BAR_HEIGHT * 0.75}
                    textAnchor={isPositive ? 'end' : 'start'}
                    fontSize={9}
                    fill="white"
                    opacity={0.9}
                  >
                    {fmtGex(item.gex)}
                  </text>
                )}
              </g>
            )
          })}

          {/* Center divider */}
          <line
            x1={across(BAR_MAX_WIDTH)}
            y1={0}
            x2={across(BAR_MAX_WIDTH)}
            y2={chartHeight}
            stroke="#374151"
            strokeWidth={1}
          />

          {/* Flip point marker — Phase 14 wave 16 fix.
              Prior code positioned the flip line by `(flipPoint − minStrike) / strikeRange × chartHeight`,
              i.e. proportional to STRIKE VALUE. But the bars are positioned by INDEX
              (`y = i × (BAR_HEIGHT + 2)`), and strikes are typically NON-uniformly spaced
              (e.g. $5 below $100, $10 to $500, $25 above). Result: the flip-point line
              pointed at a completely different bar from the one it should annotate.
              Fix: locate the index brackets that contain the level among the sorted strikes,
              interpolate the within-bracket fraction, and convert THAT to a y-pixel. */}
          {flip != null && flip >= minStrike && flip <= maxStrike && (() => {
            // Find the index brackets that contain the level in the sorted strikes.
            // A level outside the charted strikes is not drawn: clamping it to
            // the first or last bar would point at a strike it is not near.
            // strikeGex is in ascending strike order (sorted in computeGex).
            const n = strikeGex.length
            let y: number
            if (n === 0) {
              y = 0
            } else if (flip <= strikeGex[0].strike) {
              y = 0  // above first bar — clamp to top
            } else if (flip >= strikeGex[n - 1].strike) {
              y = (n - 1) * (BAR_HEIGHT + 2)  // below last bar — clamp to bottom
            } else {
              // Binary search for upper bound to keep the lookup O(log n) for large chains.
              let lo = 0, hi = n - 1
              while (lo + 1 < hi) {
                const mid = (lo + hi) >> 1
                if (strikeGex[mid].strike <= flip) lo = mid
                else hi = mid
              }
              // Now strikes[lo] <= flip < strikes[hi]; lo + 1 === hi.
              const sLo = strikeGex[lo].strike
              const sHi = strikeGex[hi].strike
              const frac = sHi > sLo ? (flip - sLo) / (sHi - sLo) : 0
              y = (lo + frac) * (BAR_HEIGHT + 2)
            }
            return (
              <line
                x1="0%"
                y1={y}
                x2="100%"
                y2={y}
                stroke="#fbbf24"
                strokeWidth={1}
                strokeDasharray="4,3"
                opacity={0.8}
              />
            )
          })()}
        </svg>
      </div>

      <div className="flex gap-4 text-xs text-gray-400">
        <span className="flex items-center gap-1"><span className="w-3 h-2 bg-emerald-500 inline-block rounded" /> Positive: modelled dealer long gamma</span>
        <span className="flex items-center gap-1"><span className="w-3 h-2 bg-red-500 inline-block rounded" /> Negative: modelled dealer short gamma</span>
        {flip != null && <span className="flex items-center gap-1"><span className="w-3 h-0.5 bg-yellow-400 inline-block" /> Zero-gamma flip</span>}
      </div>

      {/* Q-165 (DV-3): scope, assumption, units and definition — on the panel,
          not only in a tooltip. */}
      <p className="text-[11px] leading-snug text-gray-400">
        GEX for the {SCOPE_NOTE}. It {ASSUMPTION_NOTE}. Values are dollars of
        underlying delta per 1% move. The zero-gamma flip is the spot, within
        ±{RANGE_PCT}% of today&apos;s and where at least {COVERAGE_PCT}% of the exposure
        is measured, at which this modelled gamma, recomputed at
        that spot with each contract&apos;s implied volatility and open interest
        held fixed, changes sign; where there are several, the nearest is shown.
      </p>
    </div>
  )
}
