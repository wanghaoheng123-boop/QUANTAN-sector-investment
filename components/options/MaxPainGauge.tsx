'use client'

import { formatPrice } from '@/lib/format'

interface Props {
  /**
   * Phase 14 wave 7: tightened to `number | null` because
   * `lib/options/sentiment.ts:maxPain` actually returns `number | null` —
   * the previous non-null type was a lie that surfaced as a `.toFixed`
   * crash on every chain with no OI.
   */
  maxPain: number | null
  spot: number
}

/**
 * Q-165: a definition, not a forecast. The gauge used to say "Stocks sometimes
 * gravitate toward max pain near expiration" (untested here), colour the
 * max-pain-vs-spot gap green above spot and red below, and draw a red→green
 * gradient under the markers — each a directional reading of a property of
 * the open-interest distribution. All three are removed.
 */
const DEFINITION =
  "Max pain is the strike that minimises the total open-interest-weighted payout to option holders at expiry: the in-the-money amount × open interest × 100, summed over every call and put, if the underlying settled at that strike. Computed for the expiry chosen above only; open interest as of the vendor's last update. It describes where open interest sits, not where the price will go."

export default function MaxPainGauge({ maxPain, spot }: Props) {
  // Phase 14 wave 7: defensive guard. Without this, spot=0 → range=0 →
  // (price-min)/(max-min) = 0/0 = NaN → invisible markers + a NaN-position
  // CSS warning every render. Plus `(maxPain - spot)/spot` → Infinity at
  // spot=0. A null maxPain (no OI on the chain) hit `.toFixed` and threw.
  if (!Number.isFinite(spot) || spot <= 0 || maxPain == null || !Number.isFinite(maxPain)) {
    return (
      <div className="text-xs text-slate-400 py-2">
        Max-pain data unavailable for this chain.
      </div>
    )
  }

  const range = spot * 0.08  // ±8% around spot
  const min = spot - range
  const max = spot + range

  function toPercent(price: number): number {
    return Math.min(100, Math.max(0, ((price - min) / (max - min)) * 100))
  }

  const spotPct = toPercent(spot)
  const painPct = toPercent(maxPain)
  const diff = ((maxPain - spot) / spot) * 100
  const direction = diff > 0.1 ? 'above' : diff < -0.1 ? 'below' : 'at'

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between text-xs">
        <span className="text-gray-400">Max Pain</span>
        <span className="text-yellow-400 font-mono font-bold">{formatPrice(maxPain, 'USD')}</span>
        <span className="text-gray-400 text-xs">
          {direction === 'at' ? 'At spot' : `${Math.abs(diff).toFixed(1)}% ${direction} spot`}
        </span>
      </div>

      {/* Gauge bar */}
      <div className="relative h-5 bg-gray-800 rounded-full overflow-hidden">
        {/* Max pain marker */}
        <div
          className="absolute top-0 bottom-0 w-0.5 bg-yellow-400"
          style={{ left: `${painPct}%` }}
        />
        {/* Pain label */}
        <div
          className="absolute -top-5 text-xs text-yellow-400 -translate-x-1/2 whitespace-nowrap"
          style={{ left: `${painPct}%` }}
        >
          Pain
        </div>

        {/* Spot marker */}
        <div
          className="absolute top-0.5 bottom-0.5 w-1.5 bg-indigo-400 rounded-full -translate-x-1/2"
          style={{ left: `${spotPct}%` }}
        />
      </div>

      {/* Scale labels */}
      <div className="flex justify-between text-xs text-gray-400 font-mono">
        <span>{formatPrice(min, 'USD')}</span>
        <span className="text-gray-400">Spot: <span className="text-indigo-300">{formatPrice(spot, 'USD')}</span></span>
        <span>{formatPrice(max, 'USD')}</span>
      </div>

      <p className="text-xs text-gray-500">{DEFINITION}</p>
    </div>
  )
}
