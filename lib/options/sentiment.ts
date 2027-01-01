/**
 * Options chain summaries: put/call ratios and max pain, for the one expiry
 * the chain was loaded for.
 */

import type { CallOrPut } from './chain'

/** Why a put/call ratio is null. */
export type PutCallVolumeNullReason =
  /** Puts traded, calls did not: the ratio has a zero denominator. */
  | 'no_call_volume'
  /** Neither side traded. */
  | 'no_volume'
  /** No contract of one side says whether it traded. */
  | 'volume_unknown'
export type PutCallOiNullReason =
  /** Puts have open interest, calls have none. */
  | 'no_call_oi'
  /** Neither side has open interest. */
  | 'no_open_interest'

export interface PutCallRatio {
  /**
   * Σ put volume / Σ call volume. Null when call volume is 0 or a side's is
   * not known — the ratio is undefined, and `volumeRatioReason` says why. (Pre-Q-165 a zero call
   * volume with put volume returned the sentinel 99, which the page rendered
   * as "P/C Vol Ratio: 99.00" — a placeholder displayed as a measurement.)
   */
  volumeRatio: number | null
  volumeRatioReason: PutCallVolumeNullReason | null
  /** Σ put open interest / Σ call open interest; same null semantics. */
  oiRatio: number | null
  oiRatioReason: PutCallOiNullReason | null
}

/**
 * Phase 14 wave 41 (F7): Number.isFinite guards on every reducer field.
 * `c.volume ?? 0` only catches null/undefined — a single NaN volume from a
 * malformed Yahoo row would propagate NaN through the entire sum and the
 * UI would render "NaN" or crash on .toFixed.
 */
function sumFiniteField(rows: CallOrPut[], pick: (r: CallOrPut) => number | undefined): number {
  let s = 0
  for (const r of rows) {
    const v = pick(r)
    if (typeof v === 'number' && Number.isFinite(v) && v >= 0) s += v
  }
  return s
}

/**
 * Put/call ratios by volume and by open interest: Σ put / Σ call over the
 * loaded expiry. A ratio, not a reading: no threshold here is claimed to
 * separate any market outcome from another.
 *
 * Q-165 (DV-4): a zero denominator returns null with a reason. Phase 14
 * wave 41 (F1) had replaced that null with the sentinel 99 so the "puts but
 * no calls" case would not vanish; the sentinel then rendered as a real
 * ratio. The reason keeps the case visible without inventing a number.
 */
export function putCallRatio(calls: CallOrPut[], puts: CallOrPut[]): PutCallRatio {
  const callVol = sumFiniteField(calls, (c) => c.volume)
  const putVol  = sumFiniteField(puts,  (p) => p.volume)
  const callOI  = sumFiniteField(calls, (c) => c.openInterest)
  const putOI   = sumFiniteField(puts,  (p) => p.openInterest)

  const volumeUnknown = [calls, puts].some((side) => side.length > 0 && side.every((c) => c.volume == null))

  return {
    volumeRatio: callVol > 0 && !volumeUnknown ? putVol / callVol : null,
    volumeRatioReason: volumeUnknown ? 'volume_unknown' : callVol > 0 ? null : putVol > 0 ? 'no_call_volume' : 'no_volume',
    oiRatio: callOI > 0 ? putOI / callOI : null,
    oiRatioReason: callOI > 0 ? null : putOI > 0 ? 'no_call_oi' : 'no_open_interest',
  }
}

/**
 * Max pain — the listed strike that minimises the total open-interest-weighted
 * intrinsic payout to option holders if the underlying settled there at
 * expiry: Σ_calls OI·100·max(K* − K, 0) + Σ_puts OI·100·max(K − K*, 0).
 * A property of the open-interest distribution; premiums are not counted, and
 * nothing here claims price tends toward it.
 *
 * Algorithm: for each candidate strike, compute what call writers and put
 * writers must pay out at expiry, sum them, return the minimum strike.
 *
 * Returns null when:
 *   - No strike data is available
 *   - Total open interest across all contracts is zero (no meaningful OI to
 *     derive max pain from — Phase 13 S2 fail-closed regression fix).
 *
 * Q-165: the previous "Krishnan, V. (2017) … Squeezemetrics whitepaper"
 * citation is removed — it could not be verified from this repository, it
 * conflicted with gex.ts's "Krishnan, H." citation, and a GEX paper would not
 * define max pain. The definition above is stated directly instead.
 */
export function maxPain(
  calls: CallOrPut[],
  puts: CallOrPut[],
  /**
   * Optional underlying price. When supplied AND the loss curve has tied
   * minima (e.g. single-side chain with all OI clustered at one wing),
   * the strike NEAREST to spot is returned instead of the lowest tied
   * strike. Without spot, the lowest tied strike is returned (legacy
   * behaviour preserved for callers that don't pass spot).
   *
   * Phase 14 wave 41 (F2): the prior strict-less-than comparison
   * (`total < minPayout`) picked the lowest of all tied strikes, which
   * for a single-side chain (all OI on one wing) is wrong — the loss
   * curve is flat across the no-payout side, and the "lowest strike"
   * is a meaningless choice. Picking the strike nearest spot is the
   * conventional tie-break in market practice.
   */
  spot?: number,
): number | null {
  // Collect all unique strikes, dropping NaN/Infinity strikes from a
  // malformed upstream row.
  const strikeSet = new Set<number>()
  for (const c of calls) {
    if (Number.isFinite(c.strike) && c.strike > 0) strikeSet.add(c.strike)
  }
  for (const p of puts) {
    if (Number.isFinite(p.strike) && p.strike > 0) strikeSet.add(p.strike)
  }
  const strikes = Array.from(strikeSet).sort((a, b) => a - b)
  if (strikes.length === 0) return null

  // Phase 13 S2 fail-closed: when total OI is zero, every candidate
  // strike yields payout=0 and the first one trivially wins. The
  // returned strike is meaningless (it's just the lowest one, not a
  // derived max-pain value). Reject the input instead of emitting a
  // misleading number.
  const callOI = sumFiniteField(calls, (c) => c.openInterest)
  const putOI  = sumFiniteField(puts,  (p) => p.openInterest)
  if (callOI + putOI <= 0) return null

  // Tie-tracking: collect every strike whose payout equals the minimum
  // (within a numerical epsilon — OI * (K-S) calculations can produce
  // floating-point ties that differ by ULP-level noise).
  const PAYOUT_TIE_EPSILON = 1e-6

  let minPayout = Infinity
  const tiedStrikes: number[] = []

  for (const candidatePrice of strikes) {
    let callPayout = 0
    for (const c of calls) {
      const oi = typeof c.openInterest === 'number' && Number.isFinite(c.openInterest) && c.openInterest > 0
        ? c.openInterest : 0
      if (oi > 0 && candidatePrice > c.strike) {
        callPayout += (candidatePrice - c.strike) * oi * 100
      }
    }

    let putPayout = 0
    for (const p of puts) {
      const oi = typeof p.openInterest === 'number' && Number.isFinite(p.openInterest) && p.openInterest > 0
        ? p.openInterest : 0
      if (oi > 0 && candidatePrice < p.strike) {
        putPayout += (p.strike - candidatePrice) * oi * 100
      }
    }

    const total = callPayout + putPayout

    if (total < minPayout - PAYOUT_TIE_EPSILON) {
      // Strict new minimum — reset ties list.
      minPayout = total
      tiedStrikes.length = 0
      tiedStrikes.push(candidatePrice)
    } else if (total <= minPayout + PAYOUT_TIE_EPSILON) {
      // Tied with current minimum — track for tie-break selection.
      tiedStrikes.push(candidatePrice)
      if (total < minPayout) minPayout = total
    }
  }

  if (tiedStrikes.length === 0) return null
  if (tiedStrikes.length === 1) return tiedStrikes[0]

  // Tie-break: pick the strike nearest spot when spot is known and finite.
  // Otherwise, fall back to the MEDIAN tied strike — far more reasonable
  // than the lowest, which is what the prior code returned.
  if (typeof spot === 'number' && Number.isFinite(spot) && spot > 0) {
    let nearestStrike = tiedStrikes[0]
    let nearestDistance = Math.abs(tiedStrikes[0] - spot)
    for (const k of tiedStrikes) {
      const dist = Math.abs(k - spot)
      if (dist < nearestDistance) {
        nearestStrike = k
        nearestDistance = dist
      }
    }
    return nearestStrike
  }

  // No spot supplied — return the median tied strike (more central than min).
  const mid = Math.floor(tiedStrikes.length / 2)
  return tiedStrikes[mid]
}
