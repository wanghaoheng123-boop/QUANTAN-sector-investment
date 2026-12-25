import { describe, it, expect } from 'vitest'
import { calcRSI, calcEMA, calcMACD, calcBollingerBands, calcATR, calcVWAP, describeFunding, type BtcCandle } from '@/lib/crypto'

const SECONDS_PER_DAY = 86400
const T0 = Math.floor(Date.UTC(2024, 0, 1) / 1000)

function makeCandles(closes: number[], range = 50): BtcCandle[] {
  return closes.map((c, i) => ({
    time: T0 + i * SECONDS_PER_DAY,
    open: i === 0 ? c : closes[i - 1],
    high: c + range,
    low: c - range,
    close: c,
    volume: 1000,
  }))
}

// ─── Indicator-adapter sanity checks (lib/crypto delegates correctly) ──────

describe('lib/crypto adapters delegate to canonical indicators', () => {
  const prices = Array.from({ length: 50 }, (_, i) => 100 + i)

  it('calcEMA matches indicators.ts:emaFull on the same input', async () => {
    const { emaFull } = await import('@/lib/quant/indicators')
    const a = calcEMA(prices, 20)
    const b = emaFull(prices, 20)
    expect(a).toEqual(b)
  })

  it('calcRSI matches indicators.ts:rsiArray on the same input', async () => {
    const { rsiArray } = await import('@/lib/quant/indicators')
    const a = calcRSI(prices, 14)
    const b = rsiArray(prices, 14)
    expect(a).toEqual(b)
  })

  it('calcATR returns Wilder-smoothed values (canonical match)', async () => {
    const { atrArray } = await import('@/lib/quant/indicators')
    const candles = makeCandles(prices, 5)
    const a = calcATR(candles)
    const b = atrArray(
      candles.map((c) => ({ open: c.open, high: c.high, low: c.low, close: c.close })),
    )
    expect(a).toEqual(b)
  })

  it('calcVWAP is the 20-bar VWAP, whatever history is loaded before it (Q-250)', () => {
    const candles = makeCandles(prices)
    const latest = calcVWAP(candles).at(-1)!
    expect(calcVWAP(candles.slice(-20)).at(-1)).toBe(latest)
    expect(calcVWAP(candles.slice(-19)).at(-1)).toBeNaN()
    expect(calcVWAP(candles)).toHaveLength(prices.length)
  })

  it('calcMACD shape adapter exposes macd/signal/histogram per bar', () => {
    const out = calcMACD(prices)
    expect(out).toHaveLength(prices.length)
    expect(typeof out[40].macd).toBe('number')
    expect(typeof out[40].signal).toBe('number')
    expect(typeof out[40].histogram).toBe('number')
  })

  it('calcBollingerBands shape adapter has mid/upper/lower per bar', () => {
    const out = calcBollingerBands(prices)
    expect(out).toHaveLength(prices.length)
    const last = out[out.length - 1]
    expect(last.upper).toBeGreaterThan(last.mid)
    expect(last.lower).toBeLessThan(last.mid)
  })
})

// ─── Funding rate ───────────────────────────────────────────────────────────

describe('describeFunding', () => {
  it.each([
    [0.005, 'LONGS PAY'], [0.000101, 'LONGS PAY'], [0.0001, 'LONGS PAY'], [-0.005, 'SHORTS PAY'], [0, 'NO PAYMENT'],
    [null, 'N/A'], [undefined, 'N/A'], [NaN, 'N/A'], [Infinity, 'N/A'],
  ])('says of %s only who pays: %s', (rate, side) => {
    expect(describeFunding(rate, 8).side).toBe(side)
  })

  it('states the year at the same rate from the interval', () => {
    expect(describeFunding(0.0001, 8).yearly).toBeCloseTo(0.1095, 10) // 3 a day × 365
    expect(describeFunding(-0.0001, 1).yearly).toBeCloseTo(-0.876, 10) // 24 a day × 365
  })

  it('scales the resting rate with the interval: 0.03% a day', () => {
    expect(describeFunding(0.0002, 8).resting).toBeCloseTo(0.0001, 12)
    expect(describeFunding(0.0002, 4).resting).toBeCloseTo(0.00005, 12)
  })

  it.each([null, undefined, 0, -8, NaN])('has neither without a usable interval (%s)', (hours) => {
    expect(describeFunding(0.0001, hours)).toEqual({ side: 'LONGS PAY', yearly: null, resting: null })
  })

  it('has neither without a rate', () => {
    expect(describeFunding(null, 8)).toEqual({ side: 'N/A', yearly: null, resting: null })
  })
})
