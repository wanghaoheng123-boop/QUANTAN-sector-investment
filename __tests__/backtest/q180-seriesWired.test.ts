/**
 * Q-180 red-team R3 — the speed-up is WIRED, not just available.
 *
 * Every other Q-180 test compares outputs, and the outputs are identical by
 * design, so reverting the optimisation (the engine passing `undefined` instead
 * of its precomputed series to the resolver) left all 279 of them green. This
 * test counts work instead of comparing results: the precomputed path builds
 * the ADX series once per instrument, while the per-bar recompute builds it
 * once per signal bar. No timing assertion, so it cannot flake on a slow
 * runner.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const counter = vi.hoisted(() => ({ adx: 0 }))

vi.mock('@/lib/quant/indicators', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/quant/indicators')>()
  return {
    ...real,
    adxArray: (...args: Parameters<typeof real.adxArray>) => {
      counter.adx++
      return real.adxArray(...args)
    },
  }
})

import { backtestInstrument, backtestInstrumentReference } from '@/lib/backtest/core'
import { loadStockHistory } from '@/lib/backtest/dataLoader'

/** Enough bars for a few hundred signal bars past the 200-bar warm-up. */
const BARS = 600

describe('Q-180: the engine uses the once-per-series indicators (red-team R3)', () => {
  beforeEach(() => {
    vi.stubEnv('QUANTAN_USE_ENHANCED_SIGNAL', '0')
    counter.adx = 0
  })
  afterEach(() => vi.unstubAllEnvs())

  it('the product engine builds ADX a constant number of times; the per-bar reference builds it every bar', () => {
    const rows = loadStockHistory('AAPL').slice(0, BARS)
    expect(rows.length).toBe(BARS)

    backtestInstrument('AAPL', 'Equity', rows)
    const product = counter.adx

    counter.adx = 0
    backtestInstrumentReference('AAPL', 'Equity', rows)
    const reference = counter.adx

    // Positive control: the counter sees per-bar builds when they happen, so a
    // product count near zero is a real measurement, not a dead spy.
    expect(reference).toBeGreaterThan(BARS / 2)
    expect(product).toBeGreaterThan(0)
    expect(product).toBeLessThanOrEqual(2)
  })
})
