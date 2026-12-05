/**
 * Q-143 — lib/quant/excessSharpe.ts, the Sharpe construction the backtest
 * engines report from stage 2 of Q-167.
 *
 * Every expected value below is recomputed INLINE from the definition it
 * tests (Sharpe 1994; Lo 2002 eq. 13-14 and 17; Jobson & Korkie 1981 with
 * Memmel 2003) — never by calling the function under test a second time.
 * Fixtures are seeded, so a run is byte-reproducible.
 */
import { describe, expect, it } from 'vitest'
import {
  excessReturns,
  autocorrelations,
  loEta,
  excessSharpe,
  sharpeDifference,
  compareExcessSharpe,
  CLAIM_Z,
  LO_MAX_LAG,
} from '@/lib/quant/excessSharpe'

/** mulberry32 — a seeded uniform [0, 1) generator, so fixtures are deterministic. */
function rng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
/** Seeded zero-mean noise with standard deviation ~sigma (sum of 4 uniforms), demeaned exactly. */
function noise(n: number, sigma: number, seed: number): number[] {
  const u = rng(seed)
  const raw = Array.from({ length: n }, () => (u() + u() + u() + u() - 2) * sigma * Math.sqrt(3))
  const m = raw.reduce((a, b) => a + b, 0) / n
  return raw.map((x) => x - m)
}
const mean = (x: readonly number[]) => x.reduce((a, b) => a + b, 0) / x.length
const sd = (x: readonly number[]) => {
  const m = mean(x)
  return Math.sqrt(x.reduce((s, v) => s + (v - m) ** 2, 0) / (x.length - 1))
}

/**
 * Equity and position curves of a sleeve held at weight w[t] of equity, the
 * rest in cash at 0: E_t = E_{t-1}(1 + w_{t-1}·R_t), P_t = w_t·E_t.
 */
function fromWeights(w: readonly number[], R: readonly number[], e0 = 100_000): { E: number[]; P: number[] } {
  const E = [e0]
  const P = [w[0] * e0]
  for (let t = 1; t < w.length; t++) {
    E.push(E[t - 1] * (1 + w[t - 1] * R[t]))
    P.push(w[t] * E[t])
  }
  return { E, P }
}

const Q = 252
const RF_D = 0.045 / Q

describe('excessReturns — D_t = r_t − w_{t−1}·rf (Sharpe 1994: the differential return)', () => {
  it('charges rf only on the capital that was invested at the previous mark', () => {
    const E = [100, 101, 102.01]
    const P = [10, 20, 0]
    const D = excessReturns(E, P, 0.001) as number[]
    expect(D).toHaveLength(2)
    expect(D[0]).toBeCloseTo(0.01 - 0.1 * 0.001, 15)
    expect(D[1]).toBeCloseTo((102.01 - 101) / 101 - (20 / 101) * 0.001, 15)
  })

  it('is MISSING (null) on mismatched lengths, a non-positive equity, or a non-finite value', () => {
    expect(excessReturns([100, 101], [0], 0.001)).toBeNull()
    expect(excessReturns([100, 0, 1], [0, 0, 0], 0.001)).toBeNull()
    expect(excessReturns([100, NaN], [0, 0], 0.001)).toBeNull()
    expect(excessReturns([100, 101], [0, -1], 0.001)).toBeNull()
  })
})

describe('ACCEPTANCE — 99% cash at 0% plus 1% compounding at exactly rf: excess Sharpe ≈ 0', () => {
  // The sleeve earns rf_d plus seeded zero-mean noise (without noise D ≡ 0,
  // the deviation is 0, and the ratio is undefined rather than zero).
  const N = 1_000
  // Sleeve noise of 0.2%/period. The only thing that can move the excess
  // Sharpe off 0 here is the sample covariance of the drifting weight w_{t−1}
  // with the next period's noise (the noise itself is demeaned exactly); at
  // 1%/period the sleeve wanders ±30% and that residue reached 0.12, at 0.2%
  // it is −0.04 (unit fixture, T = 999). The hurdle it replaces scores the
  // same series −130.
  const eps = noise(N, 0.002, 143)
  const cash = 99_000
  const P = [1_000]
  for (let t = 1; t < N; t++) P.push(P[t - 1] * (1 + RF_D + eps[t]))
  const E = P.map((p) => cash + p)

  it('the excess construction scores it at ~0 — it is holding a T-bill-like sleeve, nothing more', () => {
    const D = excessReturns(E, P, RF_D) as number[]
    const s = excessSharpe(D, Q)
    expect(s).not.toBeNull()
    expect(Math.abs(s!.headline)).toBeLessThan(0.1)
  })

  it('the hurdle it replaces, (mean r − rf)/sd(r), scores the same sleeve at a large negative', () => {
    // Documents the defect: the idle 99% is charged the risk-free rate it never
    // had the chance to earn, so the ratio measures the cash, not the sleeve.
    const r = E.slice(1).map((e, i) => e / E[i] - 1)
    const hurdle = ((mean(r) - RF_D) / sd(r)) * Math.sqrt(Q)
    expect(hurdle).toBeLessThan(-10)
  })
})

describe('ACCEPTANCE — leverage invariance: scaling every position by k leaves Sharpe unchanged', () => {
  const N = 800
  const R = noise(N, 0.012, 7).map((x) => x + 0.0006)
  const u = rng(11)
  // A sleeve that is flat most of the time and invested at ~15% otherwise.
  const w = Array.from({ length: N }, (_, t) => (Math.floor(t / 60) % 3 === 0 ? 0.15 + 0.02 * u() : 0))

  for (const k of [0.5, 2]) {
    it(`k = ${k}: identical to 1e-9 (iid and headline)`, () => {
      const base = fromWeights(w, R)
      const lev = fromWeights(w.map((x) => k * x), R)
      const a = excessSharpe(excessReturns(base.E, base.P, RF_D) as number[], Q)!
      const b = excessSharpe(excessReturns(lev.E, lev.P, RF_D) as number[], Q)!
      expect(b.iid).toBeCloseTo(a.iid, 9)
      expect(b.headline).toBeCloseTo(a.headline, 9)
    })
  }
})

describe('ACCEPTANCE — a strategy that never trades has no Sharpe', () => {
  it('flat equity, zero position: null, not 0 and not a constant', () => {
    const E = Array(500).fill(100_000)
    const P = Array(500).fill(0)
    expect(excessSharpe(excessReturns(E, P, RF_D) as number[], Q)).toBeNull()
  })
  it('too few observations: null', () => {
    expect(excessSharpe(noise(30, 0.01, 1), Q)).toBeNull()
  })
})

describe('ACCEPTANCE — Lo (2002) η(q)', () => {
  it('ρ = 0 at every lag: η(q) = √q exactly', () => {
    expect(loEta(252, Array(LO_MAX_LAG).fill(0))).toBeCloseTo(Math.sqrt(252), 12)
    expect(loEta(12, Array(11).fill(0))).toBeCloseTo(Math.sqrt(12), 12)
  })

  // Lo (2002) eq. 17, the AR(1) closed form:
  //   η(q) = √q · [1 + (2ρ/(1−ρ))·(1 − (1−ρ^q)/(q(1−ρ)))]^(−1/2)
  // eq. 13-14 with ρ_k = ρ^k for every k = 1..q−1 must reproduce it.
  const eq17 = (q: number, rho: number) =>
    Math.sqrt(q) * (1 + (2 * rho / (1 - rho)) * (1 - (1 - rho ** q) / (q * (1 - rho)))) ** -0.5
  for (const [q, rho] of [[12, 0.3], [12, -0.2], [252, 0.1], [52, 0.45]] as const) {
    it(`AR(1) q = ${q}, ρ = ${rho}: matches eq. 17 to 1e-6`, () => {
      const rhos = Array.from({ length: q - 1 }, (_, i) => rho ** (i + 1))
      expect(loEta(q, rhos)!).toBeCloseTo(eq17(q, rho), 6)
    })
  }

  it('a radicand q + 2Σ(q−k)ρ_k ≤ 0 is undefined: null, never NaN', () => {
    expect(loEta(12, Array(11).fill(-0.9))).toBeNull()
  })
})

describe('autocorrelations', () => {
  it('matches the sample definition Σ(x_t − x̄)(x_{t−k} − x̄) / Σ(x_t − x̄)²', () => {
    const x = noise(200, 1, 5)
    const m = mean(x)
    const den = x.reduce((s, v) => s + (v - m) ** 2, 0)
    const got = autocorrelations(x, 3)!
    for (let k = 1; k <= 3; k++) {
      let num = 0
      for (let t = k; t < x.length; t++) num += (x[t] - m) * (x[t - k] - m)
      expect(got[k - 1]).toBeCloseTo(num / den, 12)
    }
  })
  it('a constant series has no autocorrelation to estimate: null', () => {
    expect(autocorrelations(Array(50).fill(0.001), 3)).toBeNull()
  })
})

// Q-143 red-team R2: the title said "an upward Lo factor never becomes the
// headline", which is false for negative Sharpes (there Lo below iid comes
// from NEGATIVE autocorrelation). The rule is simply the numerically lower.
describe('ACCEPTANCE — headline = min(iid, Lo): the numerically lower of the two', () => {
  function ar1(n: number, rho: number, drift: number, seed: number): number[] {
    const e = noise(n, 0.01, seed)
    const x = [e[0]]
    for (let t = 1; t < n; t++) x.push(rho * x[t - 1] + e[t])
    return x.map((v) => v + drift)
  }

  it('positive autocorrelation (Lo lower): the headline is the Lo figure', () => {
    const s = excessSharpe(ar1(1500, 0.4, 0.001, 21), Q)!
    expect(s.lo).not.toBeNull()
    expect(s.lo!).toBeLessThan(s.iid)
    expect(s.headline).toBe(s.lo)
    expect(s.basis).toBe('lo')
  })

  it('negative autocorrelation (Lo higher): the headline stays iid', () => {
    const s = excessSharpe(ar1(1500, -0.4, 0.001, 22), Q)!
    expect(s.lo!).toBeGreaterThan(s.iid)
    expect(s.headline).toBe(s.iid)
    expect(s.basis).toBe('iid')
  })

  it('iid is mean/sd·√q on the series', () => {
    const d = noise(400, 0.01, 3).map((v) => v + 0.0005)
    expect(excessSharpe(d, Q)!.iid).toBeCloseTo((mean(d) / sd(d)) * Math.sqrt(Q), 12)
  })

  it('an undefined Lo factor (radicand ≤ 0) falls back to iid instead of failing', () => {
    // Period-4 pattern (+, +, −, −) around a positive mean: ρ̂_2 ≈ −1, ρ̂_4 ≈ +1,
    // ρ̂_odd ≈ 0, so with K = 10 lags q + 2Σ(q−k)ρ̂_k ≈ 252 − 2·246 < 0.
    // (Plain alternation does NOT do it: its terms nearly cancel, radicand ≈ 242.)
    const d = Array.from({ length: 400 }, (_, t) => (t % 4 < 2 ? 0.011 : -0.009))
    const s = excessSharpe(d, Q)!
    expect(s.lo).toBeNull()
    expect(s.headline).toBe(s.iid)
    expect(s.basis).toBe('iid')
  })
})

describe('Jobson & Korkie (1981) / Memmel (2003) — difference of two Sharpe ratios', () => {
  const a = noise(500, 0.01, 31).map((v) => v + 0.0007)
  const shared = noise(500, 0.01, 32)
  const b = shared.map((v, i) => 0.6 * v + 0.4 * a[i] + 0.0002)

  it('matches the per-period formula, annualised only afterwards', () => {
    const T = a.length
    const sa = mean(a) / sd(a)
    const sb = mean(b) / sd(b)
    const ma = mean(a), mb = mean(b)
    let c = 0
    for (let i = 0; i < T; i++) c += (a[i] - ma) * (b[i] - mb)
    const rho = c / (T - 1) / sd(a) / sd(b)
    const V = (2 - 2 * rho + 0.5 * (sa ** 2 + sb ** 2 - 2 * rho ** 2 * sa * sb)) / T
    const d = sharpeDifference(a, b, Q)!
    expect(d.correlation).toBeCloseTo(rho, 12)
    expect(d.z).toBeCloseTo((sa - sb) / Math.sqrt(V), 10)
    expect(d.difference).toBeCloseTo((sa - sb) * Math.sqrt(Q), 10)
    expect(d.standardError).toBeCloseTo(Math.sqrt(V) * Math.sqrt(Q), 10)
    expect(d.observations).toBe(T)
  })

  it('is null for unpaired series or a degenerate side', () => {
    expect(sharpeDifference(a, b.slice(1), Q)).toBeNull()
    expect(sharpeDifference(a, Array(500).fill(0.001), Q)).toBeNull()
  })
})

describe('compareExcessSharpe — the pair that ships together', () => {
  const a = noise(600, 0.004, 41).map((v) => v + 0.0003)
  const b = noise(600, 0.01, 42).map((v, i) => v + 0.5 * a[i] + 0.0004)

  it('Δ is the difference of the iid pair it carries, never of two differently-adjusted headlines', () => {
    const c = compareExcessSharpe(a, b, Q)!
    expect(c.difference.difference).toBeCloseTo(c.strategy.iid - c.comparator.iid, 12)
    expect(c.strategy.headline).toBeLessThanOrEqual(c.strategy.iid)
    expect(c.comparator.headline).toBeLessThanOrEqual(c.comparator.iid)
  })

  it('no comparator, no Sharpe: null when either side or the difference is undefined', () => {
    expect(compareExcessSharpe(a, Array(600).fill(0), Q)).toBeNull()
    expect(compareExcessSharpe(Array(600).fill(0), b, Q)).toBeNull()
    expect(compareExcessSharpe(a, b.slice(5), Q)).toBeNull()
  })

  it('names the bar a difference must clear before it may be presented as one (colour): |z| ≥ 3', () => {
    // Harvey, Liu & Zhu (2016), the I5 bar. Since the red-team round it is the
    // ONLY threshold: the words ("indistinguishable") and the colour share it.
    expect(CLAIM_Z).toBe(3)
  })
})
