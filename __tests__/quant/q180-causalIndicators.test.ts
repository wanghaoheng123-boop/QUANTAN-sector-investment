/**
 * Q-180 — the causal indicator series the backtest computes ONCE per series.
 *
 * Two properties, each checked bit for bit (`Object.is`, so NaN and −0 count):
 *
 *   1. PREFIX IDENTITY. `series[i]` is exactly what the per-bar code computed
 *      from `history.slice(0, i + 1)`. Byte-identical engine output rests on
 *      this, and floating point makes it non-obvious: a rolling sum updated
 *      incrementally is NOT bit-identical to a fresh sum over a window, which
 *      is why `smaLatestArray` sums every window fresh instead of reusing the
 *      rolling `smaArray`. The last test below shows the difference is real.
 *
 *   2. CAUSALITY. `series[i]` uses only bars ≤ i. Perturbing every bar after a
 *      cut must leave every value at or before the cut unchanged, and — the
 *      positive control, so the test cannot pass by never reaching the
 *      perturbation — must change some value after it.
 *
 * Sources: every committed fixture for prefix identity (its first
 * FIXTURE_PREFIX_BARS bars — the per-prefix reference is quadratic; the
 * full-length run was done once and is recorded in
 * reviews/q180-causal-indicators-once-2026-12-22.md), plus
 * synthetic series that reach the branches real prices never do (flat prices,
 * a zero close, a NaN close, full-precision closes). Cut points sit on every
 * seed boundary: RSI(14) seeds at 14, ADX(14) at 27, SMA-200 at 199, the
 * 200-SMA slope at 220, near-SMA at 219.
 */
import { describe, expect, it } from 'vitest'
import {
  adxArray,
  rsiArray,
  sma200Slope,
  sma200SlopeArray,
  smaArray,
  smaLatest,
  smaLatestArray,
  type OhlcBar,
} from '@/lib/quant/indicators'
import { detectRegime, detectRegimeFromAdx } from '@/lib/quant/regimeDetection'
import { priceWasNearSmaRecently, priceWasNearSmaWithin } from '@/lib/backtest/signalHelpers'
import { availableTickers, loadBtcHistory, loadStockHistory } from '@/lib/backtest/dataLoader'
import { markSynthetic, unwrapSynthetic } from '@/lib/synthetic'

const TICKERS = availableTickers().slice().sort()
/** Past every seed boundary (the last is 221) by a wide margin. */
const FIXTURE_PREFIX_BARS = 700
const load = (t: string) => (t === 'BTC' ? loadBtcHistory() : loadStockHistory(t))
const barsOf = (rows: OhlcBar[]): OhlcBar[] => rows.map(({ open, high, low, close }) => ({ open, high, low, close }))

/** mulberry32 — seeded, so every perturbation is reproducible. */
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

/** A seeded random walk with a mild drift, OHLC around each close. */
function walk(n: number, seed: number): OhlcBar[] {
  const r = rng(seed)
  let c = 100
  return unwrapSynthetic(markSynthetic(Array.from({ length: n }, () => {
    const o = c
    c = c * (1 + (r() - 0.48) * 0.04)
    return { open: o, high: Math.max(o, c) * (1 + r() * 0.01), low: Math.min(o, c) * (1 - r() * 0.01), close: c }
  })), 'Q-180 causal indicator test only')
}

/** Flat prices: avgLoss is 0 (RSI 100), true range is 0 (ADX's zero branches). */
function flat(n: number): OhlcBar[] {
  return unwrapSynthetic(markSynthetic(Array.from({ length: n }, () => ({ open: 100, high: 100, low: 100, close: 100 }))),
    'Q-180 causal indicator test only')
}

/** A walk with a zero close and a NaN close planted inside the SMA-200 windows. */
function hostile(n: number, seed: number): OhlcBar[] {
  const bars = walk(n, seed)
  bars[150] = { ...bars[150], close: 0, low: 0 }
  bars[230] = { ...bars[230], close: NaN }
  return bars
}

const SYNTHETIC: Array<[string, OhlcBar[]]> = [
  ['walk-600', walk(600, 1)],
  ['flat-260', flat(260)],
  ['hostile-400', hostile(400, 2)],
  ['short-221', walk(221, 3)],
  ['short-220', walk(220, 4)],
]

type Num = number | null | undefined

/** First index where the two values differ bitwise, or null. */
function firstMismatch(n: number, a: (i: number) => Num, b: (i: number) => Num): string | null {
  for (let i = 0; i < n; i++) {
    const x = a(i)
    const y = b(i)
    if (!Object.is(x, y)) return `bar ${i}: ${String(x)} vs ${String(y)}`
  }
  return null
}

/** The four series the backtest precomputes, as functions of the bars. */
const SERIES: Record<string, (bars: OhlcBar[]) => readonly Num[]> = {
  rsi14: (bars) => rsiArray(bars.map((b) => b.close), 14),
  sma200: (bars) => smaLatestArray(bars.map((b) => b.close), 200),
  sma200Slope: (bars) => sma200SlopeArray(bars.map((b) => b.close)),
  adx14: (bars) => adxArray(bars, 14).adx,
}

/** What the per-bar code computed from the prefix ending at bar i. */
const PER_PREFIX: Record<string, (bars: OhlcBar[], i: number) => Num> = {
  rsi14: (bars, i) => rsiArray(bars.slice(0, i + 1).map((b) => b.close), 14).at(-1),
  sma200: (bars, i) => smaLatest(bars.slice(0, i + 1).map((b) => b.close), 200),
  sma200Slope: (bars, i) => sma200Slope(bars.slice(0, i + 1).map((b) => b.close)),
  adx14: (bars, i) => adxArray(bars.slice(0, i + 1), 14).adx.at(-1),
}

describe('Q-180 prefix identity: series[i] === per-bar value on history.slice(0, i + 1)', () => {
  it('visits every committed fixture', () => {
    expect(TICKERS).toContain('AAPL')
    expect(TICKERS).toContain('BTC')
    expect(TICKERS.length).toBeGreaterThanOrEqual(50)
  })

  it.each(TICKERS)(`%s, first ${FIXTURE_PREFIX_BARS} bars`, (t) => {
    const bars = barsOf(load(t)).slice(0, FIXTURE_PREFIX_BARS)
    expect(bars).toHaveLength(FIXTURE_PREFIX_BARS)
    for (const name of Object.keys(SERIES)) {
      const s = SERIES[name](bars)
      expect(s).toHaveLength(bars.length)
      expect(firstMismatch(bars.length, (i) => s[i], (i) => PER_PREFIX[name](bars, i)), name).toBeNull()
    }
  })

  it.each(SYNTHETIC)('synthetic %s', (_label, bars) => {
    for (const name of Object.keys(SERIES)) {
      const s = SERIES[name](bars)
      expect(s).toHaveLength(bars.length)
      expect(firstMismatch(bars.length, (i) => s[i], (i) => PER_PREFIX[name](bars, i)), name).toBeNull()
    }
  })

  it('the synthetic series reach the branches they exist for', () => {
    const flatRsi = rsiArray(flat(260).map((b) => b.close), 14)
    // Reachability only: the avgLoss === 0 branch. On a series with no gains
    // AND no losses rsiArray returns 100, where most conventions give 50 or
    // undefined — this asserts the branch is reached, it does not endorse the
    // value (ledger row Q180-R7, not changed here).
    expect(flatRsi[14]).toBe(100)
    expect(adxArray(flat(260), 14).adx[27]).toBe(0)                 // zero true range
    const h = hostile(400, 2).map((b) => b.close)
    expect(Number.isNaN(smaLatestArray(h, 200)[240])).toBe(true)    // NaN inside the window
    expect(smaLatestArray(h, 200)[199]).not.toBeNull()
    expect(smaLatestArray(h, 200)[198]).toBeNull()
    expect(sma200SlopeArray(walk(221, 3).map((b) => b.close))[219]).toBeNull()
    expect(sma200SlopeArray(walk(221, 3).map((b) => b.close))[220]).not.toBeNull()
  })

  it('near-SMA over a precomputed SMA-200 equals the per-prefix rule, at every bar and threshold', () => {
    const sources: Array<[string, OhlcBar[]]> = [
      ['AAPL', barsOf(load('AAPL'))], ['BTC', barsOf(load('BTC'))], ...SYNTHETIC,
    ]
    let trues = 0
    let falses = 0
    for (const [label, bars] of sources) {
      const closes = bars.map((b) => b.close)
      const sma200 = smaLatestArray(closes, 200)
      for (const threshold of [5, 0, 20]) {
        for (let end = 0; end < closes.length; end++) {
          const want = priceWasNearSmaRecently(closes.slice(0, end + 1), threshold)
          const got = priceWasNearSmaWithin(closes, end, (k) => sma200[k], threshold)
          if (got !== want) throw new Error(`${label} end ${end} threshold ${threshold}: ${got} vs ${want}`)
          if (want) trues++
          else falses++
        }
      }
    }
    // Both outcomes occur, so the comparison is not one constant against itself.
    expect(trues).toBeGreaterThan(100)
    expect(falses).toBeGreaterThan(100)
  })

  it('detectRegimeFromAdx(closes, last ADX) deep-equals detectRegime(closes, bars) on every prefix', () => {
    for (const [, bars] of [['AAPL', barsOf(load('AAPL'))] as const, ...SYNTHETIC]) {
      const closes = bars.map((b) => b.close)
      const adx = adxArray(bars, 14).adx
      for (let i = 0; i < bars.length; i += 7) {
        const p = closes.slice(0, i + 1)
        expect(detectRegimeFromAdx(p, adx[i])).toStrictEqual(detectRegime(p, bars.slice(0, i + 1)))
      }
    }
  })

  it('why the SMA series sums each window fresh: on full-precision prices the rolling smaArray differs', () => {
    // Measured 2026-12-22, and the reason the synthetic series are in the
    // prefix test at all: on the committed fixtures rolling == fresh at EVERY
    // bar of AAPL, NVDA and BTC. Their closes are float32 values
    // (yahoo-finance2), so each 200-bar sum is exact in a double. A
    // fixture-only test could not tell `smaArray` from `smaLatestArray`.
    // Not asserted, because a vendor precision change would flip it.
    const closes = walk(600, 1).map((b) => b.close)
    const fresh = smaLatestArray(closes, 200)
    const rolling = smaArray(closes, 200)
    let differing = 0
    for (let i = 199; i < closes.length; i++) if (!Object.is(fresh[i], rolling[i])) differing++
    expect(differing).toBeGreaterThan(100)
  })
})

describe('Q-180: the series helpers refuse inputs they cannot match', () => {
  it('smaLatestArray: a period that is not a positive integer throws', () => {
    for (const p of [0, -1, 1.5, NaN]) expect(() => smaLatestArray([1, 2, 3], p), String(p)).toThrow(RangeError)
    expect(smaLatestArray([1, 2, 3], 1)).toEqual([1, 2, 3])
  })

  it('sma200SlopeArray: an SMA series of another length throws', () => {
    const closes = walk(230, 5).map((b) => b.close)
    expect(() => sma200SlopeArray(closes, smaLatestArray(closes.slice(1), 200))).toThrow(RangeError)
  })
})

/** Cut points on every seed boundary, plus seeded random ones. */
function cutPoints(n: number, seed: number): number[] {
  const fixed = [0, 1, 13, 14, 15, 26, 27, 28, 198, 199, 200, 218, 219, 220, 221, 251, 252]
  const r = rng(seed)
  const random = Array.from({ length: 6 }, () => Math.floor(r() * (n - 2)))
  return [...new Set([...fixed, ...random])].filter((c) => c < n - 1).sort((a, b) => a - b)
}

/** Replace every bar after `cut`: noise, scale jumps, and NaN — all seeded. */
function perturbAfter(bars: OhlcBar[], cut: number, seed: number): OhlcBar[] {
  const r = rng(seed)
  return bars.map((b, i) => {
    if (i <= cut) return b
    const u = r()
    const k = u < 0.05 ? NaN : u < 0.15 ? 10 : u < 0.25 ? 0.1 : 1 + (r() - 0.5) * 0.2
    return { open: b.open * k, high: b.high * k * 1.01, low: b.low * k * 0.99, close: b.close * k }
  })
}

describe('Q-180 causality: perturbing bars > cut leaves every value at ≤ cut unchanged', () => {
  const sources: Array<[string, OhlcBar[]]> = [
    ['AAPL', barsOf(load('AAPL'))], ['BTC', barsOf(load('BTC'))], ['walk-600', walk(600, 11)], ['hostile-400', hostile(400, 12)],
  ]
  for (const name of Object.keys(SERIES)) {
    it.each(sources)(`${name} on %s`, (_label, bars) => {
      const base = SERIES[name](bars)
      let reached = 0
      for (const cut of cutPoints(bars.length, 7)) {
        const moved = SERIES[name](perturbAfter(bars, cut, 1000 + cut))
        expect(firstMismatch(cut + 1, (i) => base[i], (i) => moved[i]), `cut ${cut}`).toBeNull()
        if (firstMismatch(bars.length, (i) => base[i], (i) => moved[i]) !== null) reached++
      }
      // Positive control: the perturbation does reach the series.
      expect(reached).toBeGreaterThan(0)
    })
  }
})
