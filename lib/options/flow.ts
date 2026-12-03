/**
 * Unusual options volume screen.
 *
 * A contract is listed when today's volume is at least 3× its open interest
 * and at least 500 contracts. That is a statement about the size of today's
 * volume relative to open interest — nothing more.
 *
 * Q-165 (DV-1): this module used to label every listed contract BULLISH /
 * BEARISH / NEUTRAL from whether `lastPrice ≥ 0.98 × ask` ("near ask" =
 * bought, anything else = sold), and to aggregate the labels into an overall
 * flow sentiment. That is removed, not repaired:
 *   - the vendor's options data is delayed by at least 15 minutes and carries
 *     no trade side and no opening/closing flag;
 *   - the whole day's cumulative volume was classified from ONE last price
 *     against a quote taken at a different time;
 *   - the rule's comment said "98% of the spread" while the code used 98% of
 *     the ask PRICE, so where the threshold fell inside the spread depended on
 *     the price level, and every print below it — including mid-market fills —
 *     was called a sale.
 * Any future trade-side column needs a three-state quote rule with an
 * UNCLASSIFIED bucket, applied only to prints whose timestamp falls inside the
 * quote's window, and never extrapolated to the day's volume (diagnosis DV-1;
 * wording owner-gated by Q-083).
 */

import type { CallOrPut } from './chain'

export type FlowSide = 'CALL' | 'PUT'

export interface UnusualFlowItem {
  contractSymbol: string
  side: FlowSide
  strike: number
  expiration: Date
  volume: number
  openInterest: number
  /**
   * volume / openInterest. Null when open interest is 0 — the ratio is
   * undefined, and `oiZero` says so. (Pre-Q-165 this was the sentinel 9_999,
   * which rendered as "9999.0x".)
   */
  volumeToOI: number | null
  /** True when open interest is 0, so today's volume is all the contract has. */
  oiZero: boolean
  impliedVolatility: number
  lastPrice: number
  bid: number | null
  ask: number | null
}

/**
 * Volume must be at least this multiple of open interest to be listed.
 * A screen threshold chosen by convention; it has not been validated as
 * separating any kind of trading activity from any other.
 */
export const UNUSUAL_VOLUME_MULTIPLIER = 3
/**
 * Minimum volume, in contracts, to be listed — so that small contracts with
 * near-zero open interest do not fill the screen on a handful of trades.
 * Like the multiplier, a convention, not a validated threshold.
 */
export const MIN_UNUSUAL_VOLUME = 500

/**
 * Returns contracts whose volume is at least UNUSUAL_VOLUME_MULTIPLIER × open
 * interest (or whose open interest is 0) and at least MIN_UNUSUAL_VOLUME
 * contracts, sorted by volume descending.
 *
 * A missing `openInterest` is treated as 0, as before Q-165 (whether the
 * vendor omits the field only when it is zero has not been verified).
 */
export function unusualFlow(calls: CallOrPut[], puts: CallOrPut[]): UnusualFlowItem[] {
  const items: UnusualFlowItem[] = []

  function process(contracts: CallOrPut[], side: FlowSide) {
    for (const c of contracts) {
      const vol = c.volume ?? 0
      const oi  = c.openInterest ?? 0
      // A malformed (NaN / negative) volume or open interest cannot be
      // screened; `NaN < 500` is false, so without this it slipped through.
      if (!Number.isFinite(vol) || vol < MIN_UNUSUAL_VOLUME) continue
      if (!Number.isFinite(oi) || oi < 0) continue
      const oiZero = oi === 0
      const ratio = oiZero ? null : vol / oi
      if (ratio != null && ratio < UNUSUAL_VOLUME_MULTIPLIER) continue

      items.push({
        contractSymbol: c.contractSymbol,
        side,
        strike: c.strike,
        expiration: c.expiration instanceof Date ? c.expiration : new Date(c.expiration),
        volume: vol,
        openInterest: oi,
        volumeToOI: ratio,
        oiZero,
        impliedVolatility: c.impliedVolatility,
        lastPrice: c.lastPrice,
        bid: c.bid ?? null,
        ask: c.ask ?? null,
      })
    }
  }

  process(calls, 'CALL')
  process(puts,  'PUT')

  return items.sort((a, b) => b.volume - a.volume)
}
