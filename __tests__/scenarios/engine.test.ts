import { describe, it, expect } from 'vitest'
import {
  CANNED_SCENARIOS,
  currentExposure,
  runScenario,
  type PositionStub,
  type ScenarioShock,
} from '@/lib/scenarios/engine'

const SHOCK: ScenarioShock = {
  id: 't',
  label: 'test',
  spotPct: -0.1,
  volPts: 20,
  rateBps: 0,
  source: { kind: 'hypothetical' },
}

describe('runScenario Taylor P&L', () => {
  it('includes gamma contribution for options-like position', () => {
    const equityOnly = runScenario([{ ticker: 'SPY', shares: 100, price: 100 }], SHOCK)
    const withGamma = runScenario(
      [{ ticker: 'OPT', shares: 1, price: 100, delta: 50, gamma: 2 }],
      SHOCK,
    )
    expect(withGamma.portfolioPnl).not.toBe(equityOnly.portfolioPnl)
  })

  it('applies vega per vol POINT: +20 pts on vega 5 $/pt is +100', () => {
    const r = runScenario(
      [{ ticker: 'X', shares: 0, price: 10, delta: 0, vega: 5 }],
      { ...SHOCK, spotPct: 0 },
    )
    expect(r.portfolioPnl).toBeCloseTo(100, 9)
  })

  it('no longer returns a per-scenario greeks field (it was the unshocked totals repeated)', () => {
    const r = runScenario([{ ticker: 'X', shares: 10, price: 50 }], SHOCK)
    expect('greeks' in r).toBe(false)
  })

  it('P&L % is null, not 0, when NAV <= 0 (short-only book)', () => {
    const r = runScenario([{ ticker: 'SPY', shares: -100, price: 500 }], SHOCK)
    expect(r.portfolioPnlPct).toBeNull()
    expect(r.pnlPctUnavailableReason).toMatch(/NAV/)
  })

  it('P&L % is pnl / nav when NAV > 0', () => {
    const r = runScenario([{ ticker: 'SPY', shares: 100, price: 100 }], SHOCK)
    expect(r.portfolioPnlPct).toBeCloseTo(-0.1, 9)
  })

  it('carries the shock source through to the result', () => {
    expect(runScenario([], SHOCK).source).toEqual({ kind: 'hypothetical' })
  })
})

describe('CANNED_SCENARIOS', () => {
  it('every shock declares a source', () => {
    for (const s of CANNED_SCENARIOS) expect(s.source, s.id).toBeDefined()
  })

  it('all canned shocks are hypothetical (hand-typed, not measured replays)', () => {
    for (const s of CANNED_SCENARIOS) expect(s.source.kind, s.id).toBe('hypothetical')
  })

  it('vol is in points: no magnitude is a 0-1 fraction masquerading as a point count', () => {
    for (const s of CANNED_SCENARIOS) expect(s.volPts, s.id).toBeGreaterThanOrEqual(1)
  })

  it('labels are derived from the numbers, so they cannot overstate them', () => {
    for (const s of CANNED_SCENARIOS) {
      expect(s.label, s.id).toMatch(/^Hypothetical: equity [−-]\d+%, vol \+\d+ pts/)
      expect(s.label, s.id).toContain(`+${s.volPts} pts`)
      expect(s.label, s.id).not.toMatch(/2008|COVID|VIX|Fed/)
    }
  })
})

describe('currentExposure', () => {
  const DEMO: PositionStub[] = [
    { ticker: 'SPY', shares: 100, price: 500, delta: 100, vega: -20 },
    { ticker: 'AAPL', shares: 50, price: 200, delta: 50, vega: 5 },
  ]

  it('returns dollar delta per underlying', () => {
    expect(currentExposure(DEMO).dollarDeltaByUnderlying).toEqual({ SPY: 50000, AAPL: 10000 })
  })

  it('totals vega only over positions that carry one; null when none do', () => {
    expect(currentExposure(DEMO).totalVega).toBe(-15)
    expect(currentExposure([{ ticker: 'X', shares: 1, price: 1 }]).totalVega).toBeNull()
  })

  it('does not sum deltas across underlyings into one number', () => {
    expect(currentExposure(DEMO)).not.toHaveProperty('delta')
  })
})

describe('Q-173 round 2: pinned shocks, labels and demo book', () => {
  it('pins every canned label exactly (M2/M5/M6)', () => {
    expect(CANNED_SCENARIOS.map((s) => s.label)).toEqual([
      'Hypothetical: equity −10%, vol +25 pts',
      'Hypothetical: equity −5%, vol +8 pts',
      'Hypothetical: equity −35%, vol +80 pts',
      'Hypothetical: equity −30%, vol +100 pts',
      'Hypothetical: equity −8%, vol +60 pts',
    ])
  })
  it('each label equity number equals spotPct and vol points equal volPts', () => {
    for (const s of CANNED_SCENARIOS) {
      const m = /equity ([−-]?\d+(?:\.\d+)?)%, vol \+(\d+(?:\.\d+)?) pts/.exec(s.label)
      expect(m, s.id).not.toBeNull()
      expect(Number(m![1].replace('−', '-')) / 100).toBeCloseTo(s.spotPct, 12)
      expect(Number(m![2])).toBe(s.volPts)
    }
  })
  it('no canned shock has a rate leg (no position carries rho), and none is labelled with one', () => {
    for (const s of CANNED_SCENARIOS) {
      expect(s.rateBps, s.id).toBe(0)
      expect(s.label, s.id).not.toMatch(/rates|bp/)
    }
  })
  it('currentExposure: an option line adds vega and nets its dollar delta into the underlying', () => {
    const e = currentExposure([
      { ticker: 'SPY', shares: 100, price: 500 },
      { ticker: 'SPY', shares: 0, price: 500, delta: -30, gamma: 0.4, vega: 60 },
    ])
    expect(e.dollarDeltaByUnderlying).toEqual({ SPY: 35000 })
    expect(e.totalVega).toBe(60)
  })
})
