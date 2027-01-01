/**
 * Q-180 — the engine with causal indicators computed ONCE per series must
 * produce exactly what the per-bar recompute produced. Not "close": the same
 * bytes.
 *
 * `backtestInstrumentReference` is the per-bar MODE at HEAD (every bar slices
 * the history so far and the signal recomputes its indicators from scratch).
 * It is not the base commit's code: it calls helpers this change rewrote to
 * delegate (priceWasNearSmaRecently, detectRegime, sma200Slope), so a defect in
 * a shared helper would move both sides alike and this test would not see it
 * (red-team R8). The comparison against the base commit itself is recorded in
 * reviews/q180-causal-indicators-once-2026-12-22.md.
 * `backtestInstrument` is the product path. Both run on every committed
 * fixture, and the whole result is compared twice:
 *   - `JSON.stringify` — the acceptance criterion as written;
 *   - `strictJson` — stricter, because JSON writes NaN and ±Infinity as
 *     `null` and −0 as `0`, and `profitFactor` is Infinity on a run with no
 *     losing trade. (Not `v8.serialize`: see q180StrictJson.ts.)
 *
 * No golden digests are committed: the fixtures are refreshed weekly by a bot,
 * so a stored hash would break every Sunday. The two paths are run side by
 * side instead.
 *
 * What this cannot see: anything the engine result does not carry. The signal
 * reaches the result only through action, Kelly fraction, confidence, zone
 * label, dip label and reason, so a last-bit drift in an indicator that moves
 * none of those is invisible HERE. The per-bar signal equality test in
 * `q180-signalSeries.test.ts` is the detector for that.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { strictJson } from './q180StrictJson'
import { backtestInstrument, backtestInstrumentReference, type BacktestResult } from '@/lib/backtest/core'
import { availableTickers, loadBtcHistory, loadStockHistory } from '@/lib/backtest/dataLoader'

const TICKERS = availableTickers().slice().sort()
const load = (t: string) => (t === 'BTC' ? loadBtcHistory() : loadStockHistory(t))
// The sector only selects the annualisation calendar (crypto 365, else 252).
const sectorOf = (t: string) => (t === 'BTC' ? 'Crypto' : 'Equity')

/** The engine returns a stub below this many rows, which would compare equal vacuously. */
const STUB_BELOW = 252
/**
 * Enhanced-path window. That path recomputes everything per bar in BOTH modes
 * (its multi-timeframe weekly/monthly bars are not prefix-stable, see
 * signals.ts), so it costs ~0.5 s per full fixture; the trailing 320 bars keep
 * the weekly branch (≥ 200 daily bars) reachable at a fraction of the cost.
 */
const ENHANCED_BARS = 320

function expectIdentical(fast: BacktestResult, ref: BacktestResult): void {
  expect(JSON.stringify(fast)).toBe(JSON.stringify(ref))
  expect(strictJson(fast)).toBe(strictJson(ref))
}

describe('Q-180: what the equality tests visit', () => {
  it('every committed fixture, each long enough to be a real run, not a stub', () => {
    // A guard that loops over an empty or stub-only set is vacuous; name members.
    expect(TICKERS).toContain('AAPL')
    expect(TICKERS).toContain('BTC')
    expect(TICKERS.length).toBeGreaterThanOrEqual(50)
    for (const t of TICKERS) expect(load(t).length).toBeGreaterThan(STUB_BELOW + ENHANCED_BARS)
  })
})

describe('Q-180: production signal path (QUANTAN_USE_ENHANCED_SIGNAL=0), full length', () => {
  beforeEach(() => vi.stubEnv('QUANTAN_USE_ENHANCED_SIGNAL', '0'))
  afterEach(() => vi.unstubAllEnvs())

  const tradesSeen: number[] = []

  it.each(TICKERS)('%s: identical result', (t) => {
    const rows = load(t)
    const ref = backtestInstrumentReference(t, sectorOf(t), rows)
    const fast = backtestInstrument(t, sectorOf(t), rows)
    expectIdentical(fast, ref)
    tradesSeen.push(ref.totalTrades)
  })

  it('the comparison exercised trading, not only flat curves', () => {
    expect(tradesSeen).toHaveLength(TICKERS.length)
    expect(tradesSeen.filter((n) => n > 0).length).toBeGreaterThan(TICKERS.length / 2)
  })
})

describe(`Q-180: enhanced signal path (QUANTAN_USE_ENHANCED_SIGNAL=1), trailing ${ENHANCED_BARS} bars`, () => {
  beforeEach(() => vi.stubEnv('QUANTAN_USE_ENHANCED_SIGNAL', '1'))
  afterEach(() => vi.unstubAllEnvs())

  it.each(TICKERS)('%s: identical result', (t) => {
    const rows = load(t).slice(-ENHANCED_BARS)
    const ref = backtestInstrumentReference(t, sectorOf(t), rows)
    const fast = backtestInstrument(t, sectorOf(t), rows)
    expectIdentical(fast, ref)
  })
})
