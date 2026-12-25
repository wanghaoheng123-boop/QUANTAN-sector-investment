/**
 * Q-078 wave 4 (2026-07-22) — mutation hardening for the quant-indicators shard.
 *
 * The 2026-07-19 scheduled run exposed two STABLE weak files (identical scores
 * on the 07-17 and 07-19 runs, so genuine coverage gaps, not the fixture
 * flakiness fixed separately): btc-indicators.ts (39.34, 189 survived; the file
 * was removed 2026-12-25, Q-248) and technicals.ts (47.79, 110 survived — almost
 * all in ma200Regime's zone metadata + dipSignal templates, which the existing
 * suite asserts only with `.length`/regex structural checks).
 *
 * These are pure functions. Exact-value CHARACTERIZATION goldens on
 * deterministic fixtures pin every strength, description string, confidence,
 * zone-metadata literal, and dipSignal template so arithmetic/string/boundary
 * mutants shift a pinned value. Integer-exact deviation boundaries (flat-100
 * SMA base) pin every `>`/`>=` edge; fp values use toBeCloseTo.
 */
import { offending } from '../architecture/adviceWords'
import { describe, it, expect } from 'vitest'
import { ma200Regime, trendLabel } from '@/lib/quant/technicals'

// ─── ma200Regime — full zone-metadata matrix (the 110-survivor pool) ─────────

// MIGRATION NOTE — Q-153 (2026-10-17): the zone copy now DESCRIBES the
// measurement. Labels, interpretations and dipSignalExplained were trade
// instructions with unsourced forward returns; forwardReturnContext is gone.
// Zone, color, riskLevel and every dipSignal are unchanged, and the strings stay
// pinned exactly so the mutation shard still kills string mutants. (Q153-C4: an
// earlier note said the classification "mirrors lib/backtest/regimeSignal.ts".
// Only the null-slope arm is pinned to it, by the AL-5 parity test; the
// known-slope arms still diverge, and regimeSignal has no riskLevel or color.)
interface ZoneMeta {
  zone: string; label: string; color: string; riskLevel: string; interpretation: string
}
const ZONE_META: Record<string, ZoneMeta> = {
  EXTREME_BULL: { zone: 'EXTREME_BULL', label: 'More than 20% above the 200-day average', color: '#ef4444', riskLevel: 'extreme', interpretation: 'Price is more than 20% above its 200-day simple moving average.' },
  EXTENDED_BULL: { zone: 'EXTENDED_BULL', label: '10–20% above the 200-day average', color: '#f97316', riskLevel: 'high', interpretation: 'Price is 10–20% above its 200-day simple moving average.' },
  HEALTHY_BULL: { zone: 'HEALTHY_BULL', label: '0–10% above the 200-day average', color: '#22c55e', riskLevel: 'low', interpretation: 'Price is 0–10% above its 200-day simple moving average.' },
  FIRST_DIP: { zone: 'FIRST_DIP', label: '0–10% below the 200-day average', color: '#84cc16', riskLevel: 'low', interpretation: 'Price is 0–10% below its 200-day simple moving average.' },
  DEEP_DIP: { zone: 'DEEP_DIP', label: '10–20% below the 200-day average', color: '#eab308', riskLevel: 'medium', interpretation: 'Price is 10–20% below its 200-day simple moving average.' },
  BEAR_ALERT: { zone: 'BEAR_ALERT', label: '20–30% below the 200-day average', color: '#f97316', riskLevel: 'high', interpretation: 'Price is 20–30% below its 200-day simple moving average.' },
  CRASH_ZONE: { zone: 'CRASH_ZONE', label: 'More than 30% below the 200-day average', color: '#ef4444', riskLevel: 'extreme', interpretation: 'Price is more than 30% below its 200-day simple moving average.' },
}

describe('ma200Regime — deviation-zone boundaries + full metadata (null slope)', () => {
  const flat220 = Array.from({ length: 220 }, () => 100) // SMA=100, slope null (< 221 bars)

  // [price, zoneKey, expected integer deviation]
  const rows: Array<[number, string, number]> = [
    [125, 'EXTREME_BULL', 25], [121, 'EXTREME_BULL', 21],
    [120, 'EXTENDED_BULL', 20], [111, 'EXTENDED_BULL', 11],
    [110, 'HEALTHY_BULL', 10], [100, 'HEALTHY_BULL', 0],
    [95, 'FIRST_DIP', -5], [90, 'FIRST_DIP', -10],
    [85, 'DEEP_DIP', -15], [80, 'DEEP_DIP', -20],
    [75, 'BEAR_ALERT', -25], [70, 'BEAR_ALERT', -30],
    [65, 'CRASH_ZONE', -35], [60, 'CRASH_ZONE', -40],
  ]

  it.each(rows)('price %d → %s (dev %d) with exact zone metadata', (price, zoneKey, dev) => {
    const r = ma200Regime(price, flat220)
    const m = ZONE_META[zoneKey]
    expect(r.zone).toBe(m.zone)
    expect(r.deviationPct).toBeCloseTo(dev, 10)
    expect(r.label).toBe(m.label)
    expect(r.color).toBe(m.color)
    expect(r.riskLevel).toBe(m.riskLevel)
    expect(r.interpretation).toBe(m.interpretation)
    expect('forwardReturnContext' in r).toBe(false)
    expect(r.slopePositive).toBeNull() // 220 bars < 221 ⇒ slope unknown
  })

  it('overbought zones → OVERBOUGHT dipSignal with the exact template', () => {
    expect(ma200Regime(125, flat220).dipSignal).toBe('OVERBOUGHT')
    expect(ma200Regime(125, flat220).dipSignalExplained).toBe(
      "Price is 25.0% above the 200-day average; its 20-day slope cannot be computed yet (fewer than 221 closes).",
    )
    expect(ma200Regime(105, flat220).dipSignal).toBe('IN_TREND')
    expect(ma200Regime(105, flat220).dipSignalExplained).toBe(
      "Price is 5.0% above the 200-day average; its 20-day slope cannot be computed yet (fewer than 221 closes).",
    )
  })

  // AL-4 (2026-08-15): this test previously pinned `FALLING_KNIFE` at 220 bars
  // as the golden — it was characterizing the bug. With fewer than 221 closes
  // sma200Slope() returns null, so the slope is UNKNOWN, and the deep zones now
  // fail closed to WATCH_DIP instead of asserting a DECLINING SMA as fact.
  // Exact-string `toBe` is kept deliberately: these templates are what the
  // quant-indicators mutation shard scores, and loosening them to
  // toContain/regex would hand back the survived mutants Q-078 wave 4 killed.
  it('null-slope dip zones → WATCH_DIP in every zone (unknown slope is never a falling knife)', () => {
    expect(ma200Regime(95, flat220).dipSignal).toBe('WATCH_DIP')
    expect(ma200Regime(95, flat220).dipSignalExplained).toBe(
      "Price is 5.0% below the 200-day average; its 20-day slope cannot be computed yet (fewer than 221 closes).",
    )
    expect(ma200Regime(85, flat220).dipSignal).toBe('WATCH_DIP')
    expect(ma200Regime(85, flat220).dipSignalExplained).toBe(
      "Price is 15.0% below the 200-day average; its 20-day slope cannot be computed yet (fewer than 221 closes).",
    )
    expect(ma200Regime(75, flat220).dipSignal).toBe('WATCH_DIP')
    expect(ma200Regime(75, flat220).dipSignalExplained).toBe(
      "Price is 25.0% below the 200-day average; its 20-day slope cannot be computed yet (fewer than 221 closes).",
    )
    expect(ma200Regime(60, flat220).dipSignal).toBe('WATCH_DIP')
    expect(ma200Regime(60, flat220).dipSignalExplained).toBe(
      "Price is 40.0% below the 200-day average; its 20-day slope cannot be computed yet (fewer than 221 closes).",
    )
  })
})

describe('ma200Regime — dipSignal by slope direction', () => {
  const rising250 = Array.from({ length: 250 }, (_, i) => 100 + i * 0.5)
  const SMA_RISE = 174.75 // mean of closes[50..249]
  const falling250 = Array.from({ length: 250 }, (_, i) => 200 - i * 0.4)
  const SMA_FALL = falling250.slice(-200).reduce((a, b) => a + b, 0) / 200

  it('rising 200MA: FIRST_DIP → STRONG_DIP; RSI<40 appends oversold confirmation', () => {
    const r = ma200Regime(SMA_RISE * 0.95, rising250)
    expect(r.slopePositive).toBe(true)
    expect(r.dipSignal).toBe('STRONG_DIP')
    expect(r.dipSignalExplained).toBe(
      "Price is 5.0% below the 200-day average; the average moved +6.07% over 20 days (rising by the +0.5% threshold).",
    )
    expect(ma200Regime(SMA_RISE * 0.95, rising250, 25).dipSignalExplained).toBe(
      "Price is 5.0% below the 200-day average; the average moved +6.07% over 20 days (rising by the +0.5% threshold). RSI(14) is 25.",
    )
  })

  it('rising 200MA: DEEP_DIP → WATCH_DIP (scale-in), BEAR_ALERT → WATCH_DIP, CRASH → STRONG_DIP', () => {
    expect(ma200Regime(SMA_RISE * 0.85, rising250).dipSignal).toBe('WATCH_DIP')
    expect(ma200Regime(SMA_RISE * 0.85, rising250, 25).dipSignalExplained).toBe(
      "Price is 15.0% below the 200-day average; the average moved +6.07% over 20 days (rising by the +0.5% threshold). RSI(14) is 25.",
    )
    expect(ma200Regime(SMA_RISE * 0.75, rising250).dipSignal).toBe('WATCH_DIP')
    expect(ma200Regime(SMA_RISE * 0.65, rising250).dipSignal).toBe('STRONG_DIP')
    expect(ma200Regime(SMA_RISE * 0.65, rising250).dipSignalExplained).toBe(
      "Price is 35.0% below the 200-day average; the average moved +6.07% over 20 days (rising by the +0.5% threshold).",
    )
  })

  it('falling 200MA: FIRST_DIP → WATCH_DIP; deeper zones → FALLING_KNIFE', () => {
    const fd = ma200Regime(SMA_FALL * 0.95, falling250)
    expect(fd.slopePositive).toBe(false)
    expect(fd.dipSignal).toBe('WATCH_DIP')
    expect(fd.dipSignalExplained).toBe(
      "Price is 5.0% below the 200-day average; the average moved −5.40% over 20 days (not rising by the +0.5% threshold).",
    )
    expect(ma200Regime(SMA_FALL * 0.85, falling250).dipSignal).toBe('FALLING_KNIFE')
    expect(ma200Regime(SMA_FALL * 0.75, falling250).dipSignalExplained).toBe(
      "Price is 25.0% below the 200-day average; the average moved −5.40% over 20 days (not rising by the +0.5% threshold).",
    )
    expect(ma200Regime(SMA_FALL * 0.65, falling250).dipSignalExplained).toBe(
      "Price is 35.0% below the 200-day average; the average moved −5.40% over 20 days (not rising by the +0.5% threshold).",
    )
  })

  it('insufficient / non-positive price → INSUFFICIENT_DATA guard', () => {
    const ins = ma200Regime(100, [99, 100, 101])
    expect(ins).toEqual({
      zone: 'INSUFFICIENT_DATA', deviationPct: null, slopePositive: null, slopePct: null,
      label: 'Insufficient Data', color: '#64748b', riskLevel: 'medium',
      interpretation: 'Fewer than 200 daily closes available — cannot compute 200-day SMA.',
      dipSignal: 'INSUFFICIENT_DATA', dipSignalExplained: 'Not enough history to assess.',
    })
    const flat220 = Array.from({ length: 220 }, () => 100)
    expect(ma200Regime(0, flat220).zone).toBe('INSUFFICIENT_DATA')
    expect(ma200Regime(-5, flat220).zone).toBe('INSUFFICIENT_DATA')
    expect(ma200Regime(NaN, flat220).zone).toBe('INSUFFICIENT_DATA')
  })
})

describe('ma200Regime — Q-153: the copy describes, and a slow rise is not "declining"', () => {
  it('a 200-day average up less than +0.5% over 20 days reads "not rising", with its real + sign', () => {
    // 221+ closes rising slowly: the slope is positive but below the threshold.
    const slow = Array.from({ length: 260 }, (_, i) => 100 + i * 0.002)
    const r = ma200Regime(95, slow)
    expect(r.slopePositive).toBe(false)
    expect(r.slopePct).toBeGreaterThan(0)
    expect(r.dipSignalExplained).toMatch(/the average moved \+0\.\d\d% over 20 days \(not rising by the \+0\.5% threshold\)/)
    expect(r.dipSignalExplained).not.toMatch(/negative|declin/i)
  })

  it('no zone, slope state or RSI produces trade instructions or forward-return claims', () => {
    // Q153-C9: the same list regime-copy.test.ts uses — two guards over the
    // same copy carried two different lists.
    const series = {
      flat: Array.from({ length: 220 }, () => 100),
      rising: Array.from({ length: 250 }, (_, i) => 100 + i * 0.5),
      falling: Array.from({ length: 250 }, (_, i) => 200 - i * 0.4),
    }
    for (const closes of Object.values(series)) {
      const sma = closes.slice(-200).reduce((a, b) => a + b, 0) / 200
      for (const k of [1.3, 1.15, 1.05, 0.95, 0.85, 0.75, 0.6]) {
        for (const rsi of [undefined, 25, 75]) {
          const r = ma200Regime(sma * k, closes, rsi)
          for (const text of [r.label, r.interpretation, r.dipSignalExplained]) expect(offending(text), text).toBe(false)
        }
      }
    }
  })
})

describe('trendLabel — exact branch strings', () => {
  it('pins all five outcomes', () => {
    expect(trendLabel(null, null, 100)).toBe('Insufficient history')
    expect(trendLabel(110, 100, 120)).toBe('Price > SMA50 > SMA200')
    expect(trendLabel(100, 120, 90)).toBe('Price < SMA50 < SMA200') // price 90 < SMA50 100 < SMA200 120
    expect(trendLabel(105, 100, 102)).toBe('SMA50 above SMA200')
    expect(trendLabel(95, 100, 102)).toBe('SMA50 below SMA200')
  })
})
