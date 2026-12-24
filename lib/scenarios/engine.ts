/**
 * Scenario stress engine — a ONE-DAY SECOND-ORDER TAYLOR STRESS on hypothetical
 * shocks. It is an illustration, not a measurement.
 *
 * What it computes. For each position, with dS = price × spotPct:
 *
 *     pnl_i = Δ_i·dS + ½·Γ_i·dS² + ν_i·dσ + θ_i·dt + ρ_i·dr
 *
 * where dσ is in vol POINTS (ν is $ per 1 vol point), dt = 1/252 and
 * dr = rateBps / 10 000. `portfolioPnl` is the sum over positions.
 * (An earlier version of this comment said the P&L was delta × dS only; that
 * was wrong — the full sum above has been computed all along.)
 *
 * What it does NOT do — disclose before relying on any number it emits:
 *
 *   1. No rho is supplied for any position the page passes, so the rate leg is
 *      zero: no rate sensitivity is modelled for those positions.
 *   2. No beta mapping. Every holding takes the index shock `spotPct` 1:1.
 *   3. One-day horizon (dt = 1/252) regardless of how the shock is described.
 *   4. Deltas of different underlyings are not additive. Only dollar delta per
 *      underlying is reported (`currentExposure`); there is no single "portfolio
 *      delta" and no per-scenario Greeks output. The old `.greeks` field was the
 *      plain unshocked sums, identical on every row, and has been removed.
 *   5. The shocks are hand-typed hypotheticals (`source.kind === 'hypothetical'`).
 *      They are not measured replays of the named episodes; the repo's own two
 *      shock tables disagree (e.g. a −35% severe-equity row here vs −56.5% for the 2008 episode elsewhere).
 *   6. P&L % is pnl / net NAV; it is null when net NAV <= 0.
 *
 * Units. `volPts` is in vol points (1 point = 0.01 of IV); position `vega` is
 * $ per 1 vol point. (Before Q-173 the shock was a fraction applied under a
 * per-1.0-IV vega, so the row labelled "VIX +50%" was applied as +50 vol points.)
 * Vega is summed across underlyings, which assumes their implied vols move by
 * the same number of points. Only option lines carry vega, gamma or theta;
 * share lines have none.
 *
 * Citation: Jorion, P. (2006) "Value at Risk," 3rd ed., ch. 7 (stress
 * testing); Hull, J. (2017) "Options, Futures and Other Derivatives,"
 * §17.3 (Taylor-series approximation of position value).
 */

import { formatSignedNumber, formatSignedPoints } from '@/lib/format'

/** Where a shock's magnitudes came from. Only `hypothetical` exists today. */
export type ShockSource = { kind: 'hypothetical' }

export interface ScenarioShock {
  id: string
  label: string
  /** Spot move as a fraction (−0.10 = −10%). */
  spotPct: number
  /** Implied-vol move in vol POINTS (+25 = +25 vol points). */
  volPts: number
  rateBps: number
  source: ShockSource
}

/** Exact percent (no rounding to an integer, so the label equals spotPct). */
const fmtPct = (x: number): string => {
  const percent = Number((x * 100).toFixed(6))
  return formatSignedPoints(percent, String(percent).split('.')[1]?.length ?? 0)
}

/** Label generated from the numbers, so it cannot overstate them. */
function hypothetical(id: string, spotPct: number, volPts: number, rateBps = 0): ScenarioShock {
  const rates = rateBps === 0 ? '' : `, rates ${formatSignedNumber(rateBps, 0)} bp`
  return {
    id,
    label: `Hypothetical: equity ${fmtPct(spotPct)}, vol +${volPts} pts${rates}`,
    spotPct,
    volPts,
    rateBps,
    source: { kind: 'hypothetical' },
  }
}

/**
 * Hand-set magnitudes. Vol points are the old fractions ×100, except the old
 * "VIX +50%" row, now +8 pts (a hand-set size for a "vol spike", not a measured
 * VIX move). "Fed +100bps" was dropped and the rate legs of the two severe rows
 * were removed: no position carries rho, so a rate shock contributes $0.
 */
export const CANNED_SCENARIOS: ScenarioShock[] = [
  hypothetical('equity-10', -0.10, 25),
  hypothetical('vol-spike-8', -0.05, 8),
  hypothetical('severe-35', -0.35, 80),
  hypothetical('severe-30', -0.30, 100),
  hypothetical('gap-8', -0.08, 60),
]

export interface PositionStub {
  ticker: string
  shares: number
  price: number
  /** Share-equivalent delta; defaults to `shares`. */
  delta?: number
  gamma?: number
  /** $ per 1 vol point. */
  vega?: number
  theta?: number
  rho?: number
}

export interface ScenarioResult {
  scenarioId: string
  label: string
  source: ShockSource
  portfolioPnl: number
  /** pnl / NAV; null when NAV <= 0 (see `pnlPctUnavailableReason`). */
  portfolioPnlPct: number | null
  pnlPctUnavailableReason?: string
}

export interface CurrentExposure {
  /** delta × price, summed per underlying. */
  dollarDeltaByUnderlying: Record<string, number>
  /** $ per vol point summed over positions that carry vega; null if none do. */
  totalVega: number | null
}

/** Position-level Taylor P&L (1 day horizon, vol in points). */
function positionScenarioPnl(p: PositionStub, shock: ScenarioShock): number {
  const dS = p.price * shock.spotPct
  const dT = 1 / 252
  const dR = shock.rateBps / 10_000
  const delta = p.delta ?? p.shares
  return (
    delta * dS
    + 0.5 * (p.gamma ?? 0) * dS * dS
    + (p.vega ?? 0) * shock.volPts
    + (p.theta ?? 0) * dT
    + (p.rho ?? 0) * dR
  )
}

export function runScenario(positions: PositionStub[], shock: ScenarioShock): ScenarioResult {
  let pnl = 0
  let nav = 0
  for (const p of positions) {
    nav += p.shares * p.price
    pnl += positionScenarioPnl(p, shock)
  }
  const base = { scenarioId: shock.id, label: shock.label, source: shock.source, portfolioPnl: pnl }
  return nav > 0
    ? { ...base, portfolioPnlPct: pnl / nav }
    : {
        ...base,
        portfolioPnlPct: null,
        pnlPctUnavailableReason: 'NAV is zero or negative, so a percentage of NAV is undefined',
      }
}

export function runAllScenarios(positions: PositionStub[]): ScenarioResult[] {
  return CANNED_SCENARIOS.map((s) => runScenario(positions, s))
}

/** Unshocked exposure: dollar delta per underlying, and total vega if any. */
export function currentExposure(positions: PositionStub[]): CurrentExposure {
  const dollarDeltaByUnderlying: Record<string, number> = {}
  let totalVega: number | null = null
  for (const p of positions) {
    dollarDeltaByUnderlying[p.ticker] =
      (dollarDeltaByUnderlying[p.ticker] ?? 0) + (p.delta ?? p.shares) * p.price
    if (p.vega !== undefined) totalVega = (totalVega ?? 0) + p.vega
  }
  return { dollarDeltaByUnderlying, totalVega }
}
