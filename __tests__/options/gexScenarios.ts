/**
 * Q-165 (DV-3) — GEX scenario fixtures, transcribed from the derivatives
 * diagnosis evidence script `deriv-demo2.ts.txt` §F
 * (chore/q161-optimisation-records:reviews/optimisation-program-2026-11-19/evidence/).
 *
 * Synthetic 10-day chain, spot 100, strikes 70..130 step 2.5, IV 30% on every
 * contract, r = 4%, q = 0. Each contract's Greeks come from the real
 * `lib/options/greeks.ts` at that (S, K, T, r, σ, q), so the stored `gamma` is
 * exactly what a re-evaluation at S′ = spot must reproduce.
 *
 * Measured by the diagnosis on the pre-Q-165 code:
 *   A  cumulative "flip" [78.16, 106.88]   zero-gamma level 99.75 (0.25 grid)
 *   B  cumulative "flip" [106.88]          zero-gamma level 99.75
 *   C  cumulative "flip" [85]              zero-gamma level 103.25, net gamma at spot −1.29M
 * The demo scanned a 0.25-wide grid and printed the grid point AFTER the sign
 * change, so the true root lies in the half-open interval just below it.
 */
import { greeks } from '@/lib/options/greeks'
import type { EnrichedContract } from '@/lib/options/chain'

export type Side = 'call' | 'put'
export type OiFn = (strike: number, side: Side) => number

export const SPOT = 100
export const IV = 0.30
export const R = 0.04
export const DAYS = 10
/** Fixed as-of instant so the suite is deterministic (no Date.now()). */
export const AS_OF_MS = Date.UTC(2026, 10, 2, 15, 0, 0)
export const EXPIRY_MS = AS_OF_MS + DAYS * 24 * 60 * 60 * 1000
export const T_YEARS = DAYS / 365

/** The pricing inputs the chain's Greeks were computed with. */
export const PRICING = {
  asOfMs: AS_OF_MS,
  dividendYield: 0,
  riskFreeRate: () => R,
}

export function strikes(): number[] {
  const out: number[] = []
  for (let k = 70; k <= 130; k += 2.5) out.push(k)
  return out
}

export function contract(
  spot: number,
  strike: number,
  side: Side,
  openInterest: number,
  opts: { iv?: number; q?: number; volume?: number } = {},
): EnrichedContract {
  const iv = opts.iv ?? IV
  const g = greeks(spot, strike, T_YEARS, R, iv, side, opts.q ?? 0)
  return {
    contractSymbol: `${side === 'call' ? 'C' : 'P'}${strike}`,
    strike,
    lastPrice: 1,
    change: 0,
    volume: opts.volume ?? 0,
    openInterest,
    bid: 1,
    ask: 1.1,
    contractSize: 'REGULAR',
    expiration: new Date(EXPIRY_MS),
    idle: false, lastTradeDate: new Date(AS_OF_MS),
    impliedVolatility: iv,
    roughVolatility: false,
    inTheMoney: false,
    ...g,
  }
}

export function chain(oi: OiFn, spot = SPOT): { calls: EnrichedContract[]; puts: EnrichedContract[] } {
  return {
    calls: strikes().map((k) => contract(spot, k, 'call', oi(k, 'call'))),
    puts: strikes().map((k) => contract(spot, k, 'put', oi(k, 'put'))),
  }
}

/** A: puts below spot, calls above (textbook). */
export const OI_A: OiFn = (k, s) =>
  s === 'put'
    ? (k < 100 ? 1000 * Math.exp(-((k - 92) ** 2) / 50) : 50)
    : (k > 100 ? 1000 * Math.exp(-((k - 108) ** 2) / 50) : 50)

/** B: A plus a far-OTM put wing (k ≤ 80, OI 3000). */
export const OI_B: OiFn = (k, s) => (s === 'put' && k <= 80 ? 3000 : 0) + OI_A(k, s)

/** C: heavy put OI near spot. */
export const OI_C: OiFn = (k, s) =>
  s === 'put'
    ? 1500 * Math.exp(-((k - 98) ** 2) / 30)
    : 800 * Math.exp(-((k - 105) ** 2) / 80)

/** Calls only: dealer gamma is positive at every S′, so there is no crossing. */
export const OI_CALLS_ONLY: OiFn = (_k, s) => (s === 'call' ? 1000 : 0)
