/**
 * Q-180 — the production signal resolver fed a once-per-series precompute must
 * return EXACTLY what it returns when it recomputes from the sliced history.
 *
 * This is the strong detector. The engine result (q180-engineEquality) carries
 * only the decision-level fields of a signal, so an indicator that drifts in
 * its last bits stays invisible there until a weekly fixture refresh puts a
 * value on a threshold. Here the WHOLE signal object — deviation, slope, ADX,
 * vol ratio and every label — is compared with `strictJson` at every bar
 * from 0, which covers INSUFFICIENT_DATA (< 200 bars) and the slope-unknown
 * band (200–220 bars) as well as the classified zones.
 *
 * Cost: the reference recomputes per bar, so it is quadratic. The fixtures are
 * compared on their first PREFIX_BARS bars here; the full-length per-bar
 * comparison was run once as a script and is recorded in
 * reviews/q180-causal-indicators-once-2026-12-22.md.
 * The engine equality test runs every fixture at full length.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { strictJson } from './q180StrictJson'
import { regimeSignal, resolveBacktestSignal } from '@/lib/backtest/signals'
import { precomputeSignalSeries } from '@/lib/backtest/signalSeries'
import { backtestInstrument, backtestInstrumentReference, type OhlcvRow } from '@/lib/backtest/core'
import { availableTickers, loadBtcHistory, loadStockHistory } from '@/lib/backtest/dataLoader'
import { markSynthetic, unwrapSynthetic } from '@/lib/synthetic'

const TICKERS = availableTickers().slice().sort()
const load = (t: string) => (t === 'BTC' ? loadBtcHistory() : loadStockHistory(t))
const PREFIX_BARS = 600

const closesOf = (rows: OhlcvRow[]) => rows.map((r) => r.close)
const barsOf = (rows: OhlcvRow[]) => rows.map(({ open, high, low, close }) => ({ open, high, low, close }))
const dateOf = (r: OhlcvRow) => new Date(r.time * 1000).toISOString().split('T')[0]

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

const T0 = Date.UTC(2020, 0, 1) / 1000
function synthetic(closes: number[]): OhlcvRow[] {
  return unwrapSynthetic(markSynthetic(closes.map((c, i) => {
    const o = i === 0 ? c : closes[i - 1]
    return { time: T0 + i * 86_400, open: o, high: Math.max(o, c) + 0.5, low: Math.min(o, c) - 0.5, close: c, volume: 1_000_000 }
  })), 'Q-180 signal series test only')
}
function walkCloses(n: number, seed: number, drift = 0.0006): number[] {
  const r = rng(seed)
  let c = 100
  return Array.from({ length: n }, () => (c = c * (1 + drift + (r() - 0.5) * 0.03)))
}
/** 15% dips below a 0.1%/day trend, so the price crosses under a rising 200-SMA and BUY is reached. */
function dipCloses(n: number): number[] {
  return Array.from({ length: n }, (_, i) => 100 * 1.001 ** i * (i % 90 > 70 ? 0.85 : 1))
}

const HOSTILE: Array<[string, OhlcvRow[]]> = [
  ['flat-260', synthetic(Array.from({ length: 260 }, () => 100))],
  ['walk-252', synthetic(walkCloses(252, 21))],
  ['walk-221', synthetic(walkCloses(221, 22))],
  ['walk-220', synthetic(walkCloses(220, 23))],
  ['dip-500', synthetic(dipCloses(500))],
  ['zero-close-400', synthetic(walkCloses(400, 24).map((c, i) => (i === 330 ? 0 : c)))],
  ['nan-close-400', synthetic(walkCloses(400, 25).map((c, i) => (i === 300 ? NaN : c)))],
]

/**
 * Compare the resolver with and without the series at every bar. Returns the
 * first differing bar (null when identical) and the actions seen, so callers
 * can check the comparison was not one constant against itself.
 */
function compareEveryBar(ticker: string, rows: OhlcvRow[]): { mismatch: string | null; actions: Set<string> } {
  const closes = closesOf(rows)
  const bars = barsOf(rows)
  const series = precomputeSignalSeries(closes, bars)
  const actions = new Set<string>()
  for (let i = 0; i < rows.length; i++) {
    const args = [ticker, dateOf(rows[i]), closes[i], closes.slice(0, i + 1), bars.slice(0, i + 1), rows.slice(0, i + 1), {}] as const
    const ref = resolveBacktestSignal(...args)
    const fast = resolveBacktestSignal(...args, undefined, series)
    actions.add(ref.action)
    if (strictJson(fast) !== strictJson(ref)) {
      return { mismatch: `bar ${i}: ${JSON.stringify(fast)} vs ${JSON.stringify(ref)}`, actions }
    }
  }
  return { mismatch: null, actions }
}

describe('Q-180: resolver with a precomputed series === resolver recomputing per bar (production path)', () => {
  beforeEach(() => vi.stubEnv('QUANTAN_USE_ENHANCED_SIGNAL', '0'))
  afterEach(() => vi.unstubAllEnvs())

  const actionsSeen = new Set<string>()

  it.each(TICKERS)(`%s, every bar of the first ${PREFIX_BARS}`, (t) => {
    const rows = load(t).slice(0, PREFIX_BARS)
    expect(rows).toHaveLength(PREFIX_BARS)
    const { mismatch, actions } = compareEveryBar(t, rows)
    expect(mismatch).toBeNull()
    for (const a of actions) actionsSeen.add(a)
  })

  it.each(HOSTILE)('synthetic %s, every bar', (label, rows) => {
    expect(compareEveryBar(label, rows).mismatch).toBeNull()
  })

  it('the fixtures produced every action, so the comparison covered the classified zones', () => {
    expect([...actionsSeen].sort()).toEqual(['BUY', 'HOLD', 'SELL'])
  })

  it('the synthetic dip series reaches a BUY (the canBuyDip branch)', () => {
    expect(compareEveryBar('dip', HOSTILE[4][1]).actions.has('BUY')).toBe(true)
  })

  it.each(HOSTILE)('engine on synthetic %s: same result or the same error in both modes', (label, rows) => {
    const outcome = (f: () => unknown): { value: string | null; error: string | null } => {
      try { return { value: strictJson(f()), error: null } } catch (e) { return { value: null, error: String(e) } }
    }
    const ref = outcome(() => backtestInstrumentReference(label, 'Equity', rows))
    const fast = outcome(() => backtestInstrument(label, 'Equity', rows))
    expect(fast.error).toBe(ref.error)
    expect(fast.value).toBe(ref.value)
  })
})

/**
 * What this block cannot see: a resolver that reads the series at the WRONG
 * index changes its output only where that value reaches the signal. RSI(14)
 * reaches it through one branch (FIRST_DIP confidence), so a `rsi14[at + 1]`
 * read survived this block when mutation-tested (2026-12-22) and was caught by
 * the per-bar equality block above and by the engine equality test instead.
 * Read the three together; this one is the causality statement, not the net.
 */
describe('Q-180 causality: the resolver at bar i cannot see bars > i through the series', () => {
  beforeEach(() => vi.stubEnv('QUANTAN_USE_ENHANCED_SIGNAL', '0'))
  afterEach(() => vi.unstubAllEnvs())

  /** Replace every bar after `cut`: noise, scale jumps, NaN — all seeded. */
  function perturbAfter(rows: OhlcvRow[], cut: number, seed: number): OhlcvRow[] {
    const r = rng(seed)
    return rows.map((row, i) => {
      if (i <= cut) return row
      const u = r()
      const k = u < 0.05 ? NaN : u < 0.15 ? 10 : u < 0.25 ? 0.1 : 1 + (r() - 0.5) * 0.2
      return { ...row, open: row.open * k, high: row.high * k * 1.01, low: row.low * k * 0.99, close: row.close * k }
    })
  }

  it.each(['AAPL', 'BTC', 'NVDA'])('%s: every precomputed array, and the signal, are unchanged at ≤ cut', (t) => {
    const rows = load(t)
    const base = precomputeSignalSeries(closesOf(rows), barsOf(rows))
    const fixed = [0, 13, 14, 15, 26, 27, 28, 198, 199, 200, 218, 219, 220, 221, 400]
    const r = rng(99)
    const cuts = [...fixed, ...Array.from({ length: 4 }, () => 222 + Math.floor(r() * (rows.length - 230)))]
    let reached = 0
    for (const cut of cuts) {
      const moved = perturbAfter(rows, cut, 5000 + cut)
      const series = precomputeSignalSeries(closesOf(moved), barsOf(moved))
      for (const key of ['closes', 'rsi14', 'sma200', 'sma200Slope', 'adx14'] as const) {
        expect(series[key]).toHaveLength(rows.length)
        for (let i = 0; i <= cut; i++) {
          if (!Object.is(series[key][i], base[key][i])) throw new Error(`${t} ${key}[${i}] moved when bars > ${cut} did`)
        }
        if (!Object.is(series[key][cut + 1], base[key][cut + 1])) reached++
      }
      // The signal at the cut, given the unchanged history, with each series.
      const closes = closesOf(rows).slice(0, cut + 1)
      const args = [t, dateOf(rows[cut]), rows[cut].close, closes, barsOf(rows).slice(0, cut + 1), rows.slice(0, cut + 1), {}] as const
      expect(strictJson(resolveBacktestSignal(...args, undefined, series)))
        .toBe(strictJson(resolveBacktestSignal(...args, undefined, base)))
    }
    // Positive control: the perturbation reached the precomputed arrays.
    expect(reached).toBeGreaterThan(cuts.length)
  })
})

describe('Q-180: a series whose length or endpoints differ from the history fails closed', () => {
  beforeEach(() => vi.stubEnv('QUANTAN_USE_ENHANCED_SIGNAL', '0'))
  afterEach(() => vi.unstubAllEnvs())

  const aapl = load('AAPL')
  const msft = load('MSFT')
  const at = (rows: OhlcvRow[], i: number) =>
    ['X', dateOf(rows[i]), rows[i].close, closesOf(rows).slice(0, i + 1), barsOf(rows).slice(0, i + 1), rows.slice(0, i + 1), {}] as const

  it("another instrument's series throws instead of returning that instrument's signal", () => {
    const series = precomputeSignalSeries(closesOf(msft), barsOf(msft))
    expect(() => resolveBacktestSignal(...at(aapl, 300), undefined, series)).toThrow(/does not match/)
  })

  it('a different FIRST close throws (red-team R4: that half of the check was untested)', () => {
    const altered = aapl.map((r, k) => (k === 0 ? { ...r, close: r.close * 1.01 } : r))
    const series = precomputeSignalSeries(closesOf(altered), barsOf(altered))
    expect(() => resolveBacktestSignal(...at(aapl, 300), undefined, series)).toThrow(/does not match/)
  })

  it('NAMED LIMIT: a series with the same length and endpoints but different interior closes is accepted', () => {
    // Asserted as passing so a green run is not read as "any foreign series throws".
    const altered = aapl.map((r, k) => (k >= 250 && k < 300 ? { ...r, close: r.close * 1.08 } : r))
    const series = precomputeSignalSeries(closesOf(altered), barsOf(altered))
    expect(() => resolveBacktestSignal(...at(aapl, 300), undefined, series)).not.toThrow()
  })

  it('a series shorter than the history throws', () => {
    const short = aapl.slice(0, 250)
    const series = precomputeSignalSeries(closesOf(short), barsOf(short))
    expect(() => resolveBacktestSignal(...at(aapl, 300), undefined, series)).toThrow(/does not match/)
  })

  it('precomputeSignalSeries: bars and closes that disagree throw', () => {
    const closes = closesOf(aapl)
    const bars = barsOf(aapl)
    expect(() => precomputeSignalSeries(closes.slice(1), bars)).toThrow(RangeError)
    const moved = bars.slice()
    moved[500] = { ...moved[500], close: moved[500].close + 1 }
    expect(() => precomputeSignalSeries(closes, moved)).toThrow(/bar 500/)
  })

  it('regimeSignal: precomputed inputs shorter than the history throw (only a direct call can reach this)', () => {
    const closes = closesOf(aapl).slice(0, 300)
    const short = precomputeSignalSeries(closes.slice(0, 250), barsOf(aapl).slice(0, 250))
    expect(() => regimeSignal(closes[299], closes, 50, short)).toThrow(RangeError)
  })

  it('an empty history with a series throws (the reference returns INSUFFICIENT_DATA; the engine never asks)', () => {
    const series = precomputeSignalSeries(closesOf(aapl), barsOf(aapl))
    expect(() => resolveBacktestSignal('X', '2020-01-01', 100, [], [], [], {}, undefined, series)).toThrow(/does not match/)
  })

  it('the enhanced path recomputes (its multi-timeframe bars are not prefix-stable) but still checks the series', () => {
    vi.stubEnv('QUANTAN_USE_ENHANCED_SIGNAL', '1')
    const own = precomputeSignalSeries(closesOf(aapl), barsOf(aapl))
    const ref = resolveBacktestSignal(...at(aapl, 300))
    expect(strictJson(resolveBacktestSignal(...at(aapl, 300), undefined, own))).toBe(strictJson(ref))
    const other = precomputeSignalSeries(closesOf(msft), barsOf(msft))
    expect(() => resolveBacktestSignal(...at(aapl, 300), undefined, other)).toThrow(/does not match/)
  })
})
