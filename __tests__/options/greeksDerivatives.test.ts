/**
 * Q-289 — the price and the Greeks, checked without their formulas.
 *
 * The other tests pin the Greeks at one year, all but one without a dividend: `T` and `1 / T` are the
 * same number there and a term with `q` is zero. Here the price is the average payout over all share
 * prices at expiry, summed up numerically, and a Greek is what the price does when one input moves.
 */
import { describe, expect, it } from 'vitest'
import { blackScholesPrice, greeks, type OptionType } from '@/lib/options/greeks'

type Inputs = { S: number; K: number; T: number; r: number; sigma: number; q: number }

const CASES: [string, Inputs][] = [
  ['two days, near the strike, with a dividend', { S: 101, K: 100, T: 2 / 365, r: 0.04, sigma: 0.4, q: 0.02 }],
  ['five weeks, above the strike, with a dividend', { S: 104, K: 100, T: 0.1, r: 0.045, sigma: 0.25, q: 0.03 }],
  ['two years, below the strike, with a dividend', { S: 88, K: 100, T: 2, r: 0.03, sigma: 0.35, q: 0.06 }],
  ['half a year, without a dividend', { S: 50, K: 52, T: 0.5, r: 0.05, sigma: 0.6, q: 0 }],
]
const SIDES = ['call', 'put'] as const
const EACH = CASES.flatMap(([name, x]) => SIDES.map((type) => [name, type, x] as const))

const price = (x: Inputs, type: OptionType) => blackScholesPrice(x.S, x.K, x.T, x.r, x.sigma, type, x.q)

/** Discounted average payout: the share price at expiry is lognormal with drift r − q (Merton 1973). */
function averagePayout({ S, K, T, r, sigma, q }: Inputs, type: OptionType): number {
  const step = 0.0005
  let sum = 0
  for (let z = -10; z <= 10; z += step) {
    const atExpiry = S * Math.exp((r - q - sigma ** 2 / 2) * T + sigma * Math.sqrt(T) * z)
    const payout = Math.max(type === 'call' ? atExpiry - K : K - atExpiry, 0)
    sum += payout * Math.exp(-(z ** 2) / 2) * step
  }
  return (Math.exp(-r * T) * sum) / Math.sqrt(2 * Math.PI)
}

/** How fast the price moves with one input. */
function slope(x: Inputs, type: OptionType, input: keyof Inputs, h: number): number {
  return (price({ ...x, [input]: x[input] + h }, type) - price({ ...x, [input]: x[input] - h }, type)) / (2 * h)
}

describe.each(EACH)('%s, %s', (_name, type, x) => {
  it('the price is the discounted average payout', () => {
    expect(price(x, type)).toBeCloseTo(averagePayout(x, type), 4)
  })

  it('each Greek is what the price does when its input moves', () => {
    const g = greeks(x.S, x.K, x.T, x.r, x.sigma, type, x.q)
    expect(g.delta).toBeCloseTo(slope(x, type, 'S', 0.01), 4)
    const bump = 0.02 * x.S * x.sigma * Math.sqrt(x.T)
    expect(g.gamma).toBeCloseTo((price({ ...x, S: x.S + bump }, type) - 2 * price(x, type) + price({ ...x, S: x.S - bump }, type)) / bump ** 2, 4)
    expect(g.theta).toBeCloseTo(-slope(x, type, 'T', x.T / 1000) / 365, 5) // one calendar day less
    expect(g.vega).toBeCloseTo(slope(x, type, 'sigma', 1e-4) / 100, 5) // one volatility point
    expect(g.rho).toBeCloseTo(slope(x, type, 'r', 1e-4) / 100, 5) // one percentage point
  })
})
