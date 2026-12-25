/**
 * Q-214 — a price that never moves, such as the 1.00 of a money market fund. It has no Sharpe ratio
 * and no RSI, and its averages are equal. VMFXX showed a Sharpe of minus three quadrillion (the
 * spread left by rounding), an RSI of 100 and "SMA50 below SMA200".
 */
import { describe, expect, it } from 'vitest'
import { rsiArray, rsiLatest, sharpeRatio } from '@/lib/quant/indicators'
import { trendLabel } from '@/lib/quant/technicals'
import { buildFundamentalsPayload } from '@/lib/quant/buildFundamentalsPayload'

const constant = (n: number, value = 1) => Array<number>(n).fill(value)

describe('a price that never moves', () => {
  it('has no Sharpe ratio, for every length and rate', () => {
    for (let n = 20; n <= 600; n++) {
      for (const rate of [0, 0.02, 0.04, 0.0525]) {
        expect(sharpeRatio(constant(n, 0), rate), `${n} returns, rate ${rate}`).toBeNull()
      }
    }
  })

  it('has no RSI: Wilder divides gains by losses, and there are neither', () => {
    expect(rsiLatest(constant(60))).toBeNull()
    expect(rsiArray(constant(60)).every(Number.isNaN)).toBe(true)
  })

  it('the first move gives it one', () => {
    expect(rsiLatest([...constant(60), 1.01])).toBe(100)
    expect(rsiLatest([...constant(60), 0.99])).toBe(0)
    expect(rsiArray([...constant(60), 1.01]).at(-1)).toBe(100)
    expect(rsiArray([...constant(60), 0.99, 0.99]).slice(59)).toEqual([NaN, 0, 0])
  })

  it('a price that only rises still has an RSI of 100', () => {
    const rising = Array.from({ length: 40 }, (_, i) => 100 + i)
    expect(rsiLatest(rising)).toBe(100)
    expect(rsiArray(rising).at(-1)).toBe(100)
  })

  it('has averages that are equal, not one below the other', () => {
    expect(trendLabel(1, 1, 1)).toBe('SMA50 equals SMA200')
    expect(trendLabel(1, 2, 3)).toBe('SMA50 below SMA200')
    expect(trendLabel(2, 1, 1)).toBe('SMA50 above SMA200')
  })

  it('reaches the page as missing', () => {
    const closes = constant(527)
    const dates = closes.map((_, i) => new Date(Date.UTC(2024, 0, 1) + i * 86_400_000).toISOString().slice(0, 10))
    const bars = closes.map((close, i) => ({ time: dates[i], open: close, high: close, low: close, close, volume: 0 }))
    const { technicals } = buildFundamentalsPayload('VMFXX', {}, closes, dates as never, bars as never, [], [], 1, { wacc: 0.09, terminalGrowth: 0.025, gBear: 0.02, gBase: 0.05, gBull: 0.09 })
    expect(technicals).toMatchObject({ rsi14: null, sharpe: null, sortino: null, trendLabel: 'SMA50 equals SMA200' })
  })
})
