import { describe, it, expect } from 'vitest'
import {
  calcMVRV,
  calcS2FPrice,
  calcRSI,
  calcEMA,
  calcMACD,
  calcATR,
  calcVWAP,
  calcBollingerBands,
  describeFunding,
  type BtcCandle,
} from '@/lib/crypto'
import {
  calcMVRV as calcMVRV2,
  calcPiCycleTop,
  calcS2FPrice as calcS2F2,
  calcDifficultyRibbon,
  calcOBV,
  calcVWMA,
} from '@/lib/quant/btc-indicators'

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

  it('calcATR returns Wilder-smoothed values (canonical match)', async () => {
    const { atrArray } = await import('@/lib/quant/indicators')
    const candles = makeCandles(prices, 5)
    const a = calcATR(candles)
    const b = atrArray(
      candles.map((c) => ({ open: c.open, high: c.high, low: c.low, close: c.close })),
    )
    expect(a).toEqual(b)
  })

  it('calcVWAP shape adapter has time + value', () => {
    const candles = makeCandles(prices)
    const out = calcVWAP(candles)
    expect(out).toHaveLength(prices.length)
    expect(typeof out[0].time).toBe('number')
    expect(typeof out[0].value).toBe('number')
  })
})

// ─── On-chain models ────────────────────────────────────────────────────────

describe('on-chain models', () => {
  it('calcMVRV returns price/realizedCap when realizedCap > 0', () => {
    expect(calcMVRV(60_000, 30_000)).toBe(2)
    expect(calcMVRV(50_000, 50_000)).toBe(1)
  })

  // Phase 14 wave 11: calcMVRV now returns null (not 1) on unmeasurable input
  // so callers distinguish "no data" from "fairly valued at 1.0".
  // Citation: Puell (2018) Coinmetrics — MVRV is undefined when RC = 0.
  it('calcMVRV returns null on zero/negative realizedCap (Phase 14)', () => {
    expect(calcMVRV(50_000, 0)).toBeNull()
    expect(calcMVRV(50_000, -1)).toBeNull()
    expect(calcMVRV(0, 50_000)).toBeNull()
    expect(calcMVRV(NaN, 50_000)).toBeNull()
    expect(calcMVRV(50_000, NaN)).toBeNull()
  })

  it('calcMVRV identical across both sources (lib/crypto and btc-indicators)', () => {
    expect(calcMVRV(60_000, 30_000)).toBe(calcMVRV2(60_000, 30_000))
  })

  it('calcS2FPrice power-law formula', () => {
    // Formula: S2F^3 × 0.001
    // S2F=50  → 50^3 × 0.001 = 125_000 × 0.001 = 125
    // S2F=100 → 100^3 × 0.001 = 1_000_000 × 0.001 = 1000
    expect(calcS2FPrice(50)).toBeCloseTo(125, 4)
    expect(calcS2FPrice(100)).toBeCloseTo(1000, 4)
  })

  it('calcS2FPrice identical across both sources', () => {
    expect(calcS2FPrice(50)).toBe(calcS2F2(50))
  })

  it('calcPiCycleTop fires when ema111 > 2 × ema350', () => {
    expect(calcPiCycleTop(70_000, 30_000)).toBe(true)  // 70k > 60k
    expect(calcPiCycleTop(50_000, 30_000)).toBe(false) // 50k < 60k
  })

  it('calcDifficultyRibbon returns false on insufficient data', () => {
    const candles = makeCandles(Array.from({ length: 100 }, (_, i) => 50_000 + i))
    expect(calcDifficultyRibbon(candles)).toBe(false)
  })

  it('calcDifficultyRibbon detects ribbon inversion in downtrend', () => {
    // Strong downtrend over 300 bars → 8-period EMA below 256-period EMA at the tail
    const closes = Array.from({ length: 300 }, (_, i) => 60_000 - i * 50)
    const candles = makeCandles(closes)
    expect(calcDifficultyRibbon(candles)).toBe(true)
  })

  it('calcDifficultyRibbon false in steady uptrend', () => {
    const closes = Array.from({ length: 300 }, (_, i) => 50_000 + i * 50)
    const candles = makeCandles(closes)
    expect(calcDifficultyRibbon(candles)).toBe(false)
  })
})

// ─── Volume helpers ─────────────────────────────────────────────────────────

describe('volume helpers', () => {
  it('calcOBV accumulates on up-closes, decrements on down-closes', () => {
    const candles = makeCandles([100, 102, 101, 105])
    const obv = calcOBV(candles)
    expect(obv[0]).toBe(0)
    expect(obv[1]).toBe(1000)   // close up → +volume
    expect(obv[2]).toBe(0)      // close down → -volume
    expect(obv[3]).toBe(1000)   // close up → +volume
  })

  it('calcVWMA returns price-volume weighted mean', () => {
    const candles = makeCandles(Array.from({ length: 30 }, () => 100))
    const vwma = calcVWMA(candles, 20)
    // All closes 100 + uniform volume → VWMA = 100
    expect(vwma[29]).toBeCloseTo(100, 6)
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
