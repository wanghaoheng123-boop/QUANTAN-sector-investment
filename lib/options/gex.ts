/**
 * Gamma Exposure (GEX) — a MODELLED estimate of option dealers' gamma, per
 * strike and in total, for ONE expiry (the one the route was asked for, or the front one).
 *
 * Dealer-positioning assumption (Q-165 — the previous text stated it backwards):
 * ─────────────────────────────────────────────────────────────────────────────
 *   Open interest does not say who holds which side. This module ASSUMES
 *   customers are net sellers of calls and net buyers of puts, so dealers are
 *   net LONG the calls and net SHORT the puts:
 *
 *     GEX_strike = (callOI × Γ_call − putOI × Γ_put) × 100 × spot² × 0.01
 *
 *   Calls enter with +1, puts with −1. Under that assumption a positive total
 *   means dealers are net long gamma at today's spot; if dealers in fact hold
 *   the other side of either leg, the sign of that leg is reversed. Nothing in
 *   the data can confirm the assumption, and other vendors' GEX figures may
 *   use a different one. Whether a positive or negative total is followed by a
 *   narrower or wider trading range has not been tested on this platform.
 *
 *   (Q-165: the previous header said dealers were "net SHORT calls … LONG
 *   puts" — the negative of the formula below — and cited a Wiley page range
 *   and three vendors' sign conventions that could not be verified from this
 *   repository; those citations are removed rather than guessed at.)
 *
 * Units:
 *   100           = contracts per lot (US standard equity options)
 *   spot² × 0.01  = Γ × (0.01 × spot) shares of delta change per share for a
 *                   1% move, × spot to express it in dollars.
 *   So each value is dollars of underlying delta that dealers would need to
 *   trade for a 1% move in the underlying, under the assumption above.
 *
 * Per-side gamma (F3.3 — Phase 13 S2): call and put gamma are tracked
 * separately per strike — under skew, call IV ≠ put IV at the same strike, so
 * an averaged gamma under-weights the dominant side.
 *
 * Gamma itself is Black–Scholes–Merton gamma, e^{−qT}·φ(d1)/(S·σ·√T)
 * (Merton 1973; Hull 2017, Options, Futures, and Other Derivatives, 10e),
 * evaluated by `lib/options/greeks.ts` — never re-implemented here.
 */

import { greeks } from './greeks'
import type { EnrichedContract } from './chain'

export interface StrikeGex {
  strike: number
  gex: number
}

/** Why `zeroGammaLevel` is null. */
export type ZeroGammaNullReason =
  /** Dealer gamma, re-evaluated over spot ±15%, never changes sign. */
  | 'no_crossing_in_range'
  /** No sign change as far as MIN_COVERAGE is measured, which is less than spot ±15% (`zeroGammaRange`). */
  | 'range_not_covered'
  /**
   * The pricing inputs do not reproduce the chain's own gammas at spot, so a
   * re-evaluation would mix two models (e.g. the chain's time-to-expiry
   * convention changed and this module's did not). Refused, not guessed.
   */
  | 'inputs_inconsistent'
  /** No contract with open interest carries any gamma (e.g. every contract expired). */
  | 'no_gamma'
  /** Less than MIN_COVERAGE of the exposure is measured. */
  | 'low_coverage'
  /** Spot is not a finite positive number. */
  | 'invalid_spot'

/**
 * What the chain's Greeks were computed with. The zero-gamma level re-evaluates
 * each contract's gamma at hypothetical spots, which needs the SAME T, r and q
 * the chain used — `EnrichedContract` carries none of them.
 */
export interface GexPricingInputs {
  /** The instant the chain's Greeks were computed at (ms since epoch). */
  asOfMs: number
  /** Continuous dividend yield the chain priced with (e.g. 0.012). */
  dividendYield: number
  /** Risk-free rate for a tenor in calendar days — the function the chain used. */
  riskFreeRate: (tenorDays: number) => number
}

export interface GexResult {
  /** GEX by strike, ascending. A strike where no contract has a gamma is left out, not zero. */
  strikeGex: StrikeGex[]
  /** Sum of all strikeGex values: modelled dealer gamma at today's spot, $ per 1% move. Null below MIN_COVERAGE. */
  totalGex: number | null
  /**
   * Share (0..1) of the expiry's gross gamma exposure that is measured; null without open interest.
   * At today's spot. The missing contracts are ESTIMATED, each with the volatility of the nearest strike that has one.
   */
  coverage: number | null
  /**
   * The zero-gamma level: the hypothetical spot S′, within `zeroGammaRange`, at which
   * modelled dealer gamma RE-EVALUATED AT S′ changes sign. When there are
   * several, the one nearest today's spot. Null — never a placeholder number —
   * when there is none; `zeroGammaReason` says why.
   */
  zeroGammaLevel: number | null
  /** Every sign change found in the scanned range, ascending. */
  zeroGammaLevels: number[]
  /** Why `zeroGammaLevel` is null; null when it is a number. */
  zeroGammaReason: ZeroGammaNullReason | null
  /**
   * The scanned range of hypothetical spots: ±15%, or less where MIN_COVERAGE is not measured. Which
   * contracts matter depends on the spot: XLE had 98% measured at its price and 0.2% at its level
   * (2026-12-23). Null when spot is invalid or less than that is measured at today's.
   */
  zeroGammaRange: { lo: number; hi: number } | null
}

/** Below it at today's spot there is no total, and below it at another spot no zero-gamma level there. */
export const MIN_COVERAGE = 0.95
/** Contracts per listed US equity option. */
const CONTRACT_MULTIPLIER = 100
/** GEX is quoted per 1% move in the underlying. */
const ONE_PERCENT = 0.01
/** ACT/365 year, in ms — the convention `lib/options/chain.ts` enrichContract uses. */
const YEAR_MS = 365 * 24 * 60 * 60 * 1000

/** Hypothetical spots are scanned over spot × (1 ± this). */
export const ZERO_GAMMA_RANGE_FRACTION = 0.15
/**
 * Grid intervals across the scanned range: 240 → 0.125% of spot per step,
 * half the 0.25-point grid of the diagnosis evidence script at spot 100.
 * Two sign changes closer together than one step are not resolved.
 */
const ZERO_GAMMA_GRID_STEPS = 240
/** Steps from spot to either end of the range, to find how far MIN_COVERAGE is measured. */
const COVERAGE_STEPS = ZERO_GAMMA_GRID_STEPS / 2
/** Bisection stops when the bracket is narrower than this fraction of the range. */
const BISECTION_TOL_FRACTION = 1e-6
/** Hard stop: 60 halvings of any bracket exceed double precision. */
const BISECTION_MAX_ITER = 60
/**
 * Re-evaluated gammas at spot must reproduce the chain's stored gammas to this
 * relative L1 tolerance (Σ OI·|Γ_re − Γ_stored| ≤ tol · Σ OI·|Γ_stored|).
 * Exact recomputation agrees to ~1e-12; the route's as-of instant trails the
 * chain's by milliseconds (≈1e-6 relative T on a one-hour expiry). 1e-3 sits
 * far above both and far below the ~4% a 21-hour time-to-expiry shift causes.
 */
const CONSISTENCY_REL_TOL = 1e-3

/**
 * Every sign change of `f` on [lo, hi], ascending: a uniform grid of `steps`
 * intervals, then plain bisection on each sign-change bracket (a continuous
 * function with opposite signs at a bracket's ends has a root inside it —
 * intermediate value theorem).
 *
 * - A grid point where `f` is exactly 0 is a crossing iff the nearest non-zero
 *   values on either side have opposite signs (reported once, at that point,
 *   or at the middle of a run of zeros). A tangent zero is not a crossing.
 * - A zero AT lo or hi is not reported: nothing on the far side is evaluated,
 *   so there is no evidence of a sign change inside the range.
 * - A non-finite value breaks the bracket rather than guessing across it.
 * - Two sign changes inside one grid interval cancel and are not seen.
 */
export function zeroCrossings(
  f: (x: number) => number,
  lo: number,
  hi: number,
  steps: number = ZERO_GAMMA_GRID_STEPS,
): number[] {
  if (!(Number.isFinite(lo) && Number.isFinite(hi) && hi > lo && steps >= 1)) return []
  const tol = BISECTION_TOL_FRACTION * (hi - lo)
  const roots: number[] = []

  /** Last grid point with a finite non-zero value. */
  let prev: { x: number; v: number } | null = null
  /** First and last grid point of the run of exact zeros since `prev`. */
  let zeroRun: { first: number; last: number } | null = null

  for (let j = 0; j <= steps; j++) {
    const x = j === steps ? hi : lo + (j * (hi - lo)) / steps
    const v = f(x)
    if (!Number.isFinite(v)) {
      prev = null
      zeroRun = null
      continue
    }
    if (v === 0) {
      zeroRun = zeroRun ? { first: zeroRun.first, last: x } : { first: x, last: x }
      continue
    }
    if (prev && Math.sign(prev.v) !== Math.sign(v)) {
      roots.push(zeroRun ? (zeroRun.first + zeroRun.last) / 2 : bisect(f, prev.x, prev.v, x, tol))
    }
    prev = { x, v }
    zeroRun = null
  }
  return roots
}

/** Bisection on [a, b] given f(a) = fa and a sign change across the bracket. */
function bisect(f: (x: number) => number, a: number, fa: number, b: number, tol: number): number {
  for (let i = 0; i < BISECTION_MAX_ITER && b - a > tol; i++) {
    const m = (a + b) / 2
    const fm = f(m)
    if (fm === 0) return m
    if (Math.sign(fm) === Math.sign(fa)) {
      a = m
      fa = fm
    } else {
      b = m
    }
  }
  return (a + b) / 2
}

/** One contract, with everything needed to re-evaluate its gamma at another spot. */
interface Leg {
  sign: 1 | -1
  side: 'call' | 'put'
  strike: number
  oi: number
  sigma: number
  tYears: number
  rate: number
  storedGamma: number
}

function expirationMs(e: unknown): number {
  if (e instanceof Date) return e.getTime()
  if (typeof e === 'string' || typeof e === 'number') return new Date(e).getTime()
  return NaN
}

/**
 * The contracts with a gamma (`legs`), with the time to expiry and rate the chain priced them at,
 * and those without one that somebody holds (`gaps`), each with the volatility of the nearest leg.
 *
 * T mirrors `lib/options/chain.ts` enrichContract: ACT/365 from the as-of
 * instant to `expiration` (the close of the expiry day), floored at 0. If the
 * two ever differ, the consistency check in `computeGex` refuses the level.
 */
function legsOf(calls: EnrichedContract[], puts: EnrichedContract[], pricing: GexPricingInputs): { legs: Leg[]; gaps: Leg[] } {
  const legs: Leg[] = []
  const blank: Pick<Leg, 'strike' | 'oi'>[] = []
  const add = (c: EnrichedContract, side: 'call' | 'put') => {
    const oi = c.openInterest ?? 0
    if (!Number.isFinite(c.strike) || !Number.isFinite(oi) || oi < 0) return
    if (c.gamma === null || !Number.isFinite(c.gamma)) {
      if (oi > 0) blank.push({ strike: c.strike, oi })
      return
    }
    const exp = expirationMs(c.expiration)
    if (!Number.isFinite(exp)) return
    const tYears = Math.max(0, (exp - pricing.asOfMs) / YEAR_MS)
    legs.push({
      sign: side === 'call' ? 1 : -1,
      side,
      strike: c.strike,
      oi,
      sigma: c.impliedVolatility ?? 0, // without one only an expiry that is over has a gamma: 0
      tYears,
      rate: pricing.riskFreeRate(tYears * 365),
      storedGamma: c.gamma,
    })
  }
  for (const c of calls) add(c, 'call')
  for (const p of puts) add(p, 'put')
  const gaps = !legs.length ? [] : blank.map(({ strike, oi }) => ({
    ...legs.reduce((a, b) => (Math.abs(b.strike - strike) < Math.abs(a.strike - strike) ? b : a)), strike, oi,
  }))
  return { legs, gaps }
}

function legGammaAt(leg: Leg, sPrime: number, q: number): number {
  return greeks(sPrime, leg.strike, leg.tYears, leg.rate, leg.sigma, leg.side, q).gamma
}

/** Contracts × gamma at `sPrime`, whoever holds which side. */
function grossGamma(legs: Leg[], sPrime: number, q: number): number {
  return legs.reduce((g, leg) => g + leg.oi * legGammaAt(leg, sPrime, q), 0)
}

function netDealerGamma(legs: Leg[], sPrime: number, q: number): number {
  let g = 0
  for (const leg of legs) g += leg.sign * leg.oi * legGammaAt(leg, sPrime, q)
  return g * CONTRACT_MULTIPLIER * sPrime * sPrime * ONE_PERCENT
}

/**
 * Modelled dealer gamma if the underlying were at `sPrime`, in dollars of
 * delta per 1% move:
 *
 *   Σ_i sign_i · OI_i · Γ_i(S′) · 100 · S′² · 0.01
 *
 * sign = +1 calls, −1 puts (dealers long calls, short puts — the module's
 * stated assumption). Γ_i(S′) is Black–Scholes–Merton gamma from
 * `lib/options/greeks.ts` at the contract's own strike, implied volatility,
 * time to expiry, rate and the chain's dividend yield. Implied volatility is
 * held fixed per contract as S′ moves ("sticky strike"); open interest is held
 * fixed too. Neither holds in a real move, so this is a static what-if, not a
 * forecast. Expiries other than the chain's are not included.
 */
export function dealerGammaAt(
  calls: EnrichedContract[],
  puts: EnrichedContract[],
  sPrime: number,
  pricing: GexPricingInputs,
): number {
  return netDealerGamma(legsOf(calls, puts, pricing).legs, sPrime, pricing.dividendYield)
}

/**
 * Computes per-strike and total GEX from enriched calls and puts for the same
 * expiry, and the zero-gamma level.
 *
 * Per-strike bars use the chain's stored gammas. The zero-gamma level RE-EVALUATES gamma at
 * each hypothetical spot S′ over spot ±15%, or as far as enough is measured, finds every sign
 * change (`zeroCrossings`), and reports the one nearest spot. It is NOT the
 * strike at which the running sum of per-strike GEX changes sign — that
 * quantity (the pre-Q-165 "flip") depends on far out-of-the-money strikes and
 * is not a price level at which modelled dealer gamma changes sign.
 *
 * Before scanning, the re-evaluation at S′ = spot is checked against the stored
 * gammas, contract by contract; a mismatch returns 'inputs_inconsistent'.
 */
export function computeGex(
  calls: EnrichedContract[],
  puts: EnrichedContract[],
  spot: number,
  pricing: GexPricingInputs,
): GexResult {
  // Phase 14 wave 7: defensive guard on spot. A NaN/Inf/zero spot poisons
  // `dollarPer1Pct = 100 * spot * spot * 0.01` and propagates NaN through
  // every per-strike GEX value and the totalGex sum.
  if (!Number.isFinite(spot) || spot <= 0) {
    return {
      totalGex: 0, coverage: null, strikeGex: [],
      zeroGammaLevel: null, zeroGammaLevels: [], zeroGammaReason: 'invalid_spot', zeroGammaRange: null,
    }
  }

  const dollarPer1Pct = CONTRACT_MULTIPLIER * spot * spot * ONE_PERCENT
  const byStrike = new Map<number, number>()
  let hasOpenInterest = false
  // F3.3: each contract with its own gamma, because skew gives calls and puts of one strike
  // different ones. Dealers long calls (+), short puts (−).
  const add = (c: EnrichedContract, sign: 1 | -1) => {
    const oi = c.openInterest ?? 0
    if (!Number.isFinite(c.strike) || !Number.isFinite(oi)) return
    hasOpenInterest ||= oi > 0
    // A gamma can be missing (no quote) or not finite (near the Black-Scholes singularity).
    if (c.gamma === null || !Number.isFinite(c.gamma)) return
    byStrike.set(c.strike, (byStrike.get(c.strike) ?? 0) + sign * oi * c.gamma * dollarPer1Pct)
  }
  for (const c of calls) add(c, 1)
  for (const p of puts) add(p, -1)
  const strikeGex: StrikeGex[] = [...byStrike].map(([strike, gex]) => ({ strike, gex })).sort((a, b) => a.strike - b.strike)

  const q = pricing.dividendYield
  const { legs, gaps } = legsOf(calls, puts, pricing)
  const coverageAt = (sPrime: number): number => {
    const missing = grossGamma(gaps, sPrime, q)
    const measured = grossGamma(legs, sPrime, q)
    return missing === 0 ? 1 : measured / (measured + missing)
  }
  const coverage = !hasOpenInterest ? null : legs.length ? coverageAt(spot) : 0
  const totalGex = coverage !== null && coverage < MIN_COVERAGE ? null : strikeGex.reduce((s, x) => s + x.gex, 0)
  /** From spot towards one end of ±15%, as far as MIN_COVERAGE is measured. */
  const coveredTo = (side: 1 | -1): number => {
    const at = (step: number) => spot + side * spot * ZERO_GAMMA_RANGE_FRACTION * (step / COVERAGE_STEPS)
    let step = 0
    while (step < COVERAGE_STEPS && coverageAt(at(step + 1)) >= MIN_COVERAGE) step++
    return at(step)
  }
  const range = totalGex === null ? null : { lo: coveredTo(-1), hi: coveredTo(1) }
  const base = { strikeGex, totalGex, coverage, zeroGammaRange: range }
  const refuse = (reason: ZeroGammaNullReason): GexResult => ({
    ...base, zeroGammaLevel: null, zeroGammaLevels: [], zeroGammaReason: reason,
  })

  if (range === null) return refuse('low_coverage')
  if (strikeGex.every((s) => s.gex === 0)) return refuse('no_gamma')

  // Same model check: re-evaluated gamma at today's spot must reproduce each
  // contract's stored gamma, or the level would come from a different model
  // than the bars beside it.
  let gross = 0
  let mismatch = 0
  for (const leg of legs) {
    gross += leg.oi * Math.abs(leg.storedGamma)
    mismatch += leg.oi * Math.abs(legGammaAt(leg, spot, q) - leg.storedGamma)
  }
  if (!(mismatch <= CONSISTENCY_REL_TOL * gross)) return refuse('inputs_inconsistent')

  const levels = zeroCrossings((s) => netDealerGamma(legs, s, q), range.lo, range.hi)
  if (levels.length === 0) {
    const whole = 2 * spot * ZERO_GAMMA_RANGE_FRACTION
    return refuse(range.hi - range.lo < whole * (1 - 0.5 / ZERO_GAMMA_GRID_STEPS) ? 'range_not_covered' : 'no_crossing_in_range')
  }

  let nearest = levels[0]
  for (const x of levels) if (Math.abs(x - spot) < Math.abs(nearest - spot)) nearest = x
  return { ...base, zeroGammaLevel: nearest, zeroGammaLevels: levels, zeroGammaReason: null }
}
