import { describe, it, expect } from 'vitest'
import {
  safeFixed,
  formatCurrency,
  formatPercent,
  formatSignedNumber,
  formatSignedPoints,
  formatCompactNumber,
  formatSignedPercent,
  formatSignedCurrency,
} from '@/lib/format'
import { formatSlopePct } from '@/lib/quant/technicals'

/**
 * Phase 13 S2 cross-cutting Pattern 3 audit — SSOT safe-numeric helpers.
 * Every UI surface that renders an upstream-sourced number now passes
 * through one of these helpers. Tests pin down the fallback contract so
 * a regression that lets `NaN` reach `.toFixed()` is caught immediately.
 */

describe('safeFixed (SSOT)', () => {
  it('returns the fixed-digit string for finite numbers', () => {
    expect(safeFixed(1.234, 2)).toBe('1.23')
    expect(safeFixed(-50.5, 1)).toBe('-50.5')
    expect(safeFixed(0, 2)).toBe('0.00')
    expect(safeFixed(0, 0)).toBe('0')
  })

  it('respects the digits parameter', () => {
    expect(safeFixed(3.14159, 4)).toBe('3.1416')
    expect(safeFixed(3.14159, 0)).toBe('3')
  })

  it('default digits = 2', () => {
    expect(safeFixed(1.23456)).toBe('1.23')
  })

  it('returns fallback "—" for null/undefined', () => {
    expect(safeFixed(null)).toBe('—')
    expect(safeFixed(undefined)).toBe('—')
  })

  it('returns fallback "—" for NaN / ±Infinity', () => {
    expect(safeFixed(NaN)).toBe('—')
    expect(safeFixed(Infinity)).toBe('—')
    expect(safeFixed(-Infinity)).toBe('—')
  })

  it('respects custom fallback', () => {
    expect(safeFixed(null, 2, 'N/A')).toBe('N/A')
    expect(safeFixed(NaN, 2, '')).toBe('')
  })
})

describe('formatCurrency', () => {
  it('renders $X.XX with thousands separators', () => {
    expect(formatCurrency(1234.5)).toBe('$1,234.50')
    expect(formatCurrency(0.99)).toBe('$0.99')
  })

  it('returns "—" for non-finite', () => {
    expect(formatCurrency(NaN)).toBe('—')
    expect(formatCurrency(null)).toBe('—')
    expect(formatCurrency(undefined)).toBe('—')
    expect(formatCurrency(Infinity)).toBe('—')
  })
})

describe('formatPercent', () => {
  it('multiplies by 100 and adds % suffix', () => {
    expect(formatPercent(0.05)).toBe('5.00%')
    expect(formatPercent(0.123)).toBe('12.30%')
  })

  it('returns "—" for non-finite', () => {
    expect(formatPercent(NaN)).toBe('—')
    expect(formatPercent(Infinity)).toBe('—')
  })
})

describe('formatSignedNumber', () => {
  it('adds + prefix for positive', () => {
    expect(formatSignedNumber(5)).toBe('+5.00')
    expect(formatSignedNumber(-5)).toBe('−5.00')
    expect(formatSignedNumber(0)).toBe('0.00')
  })

  it('formatPercent and formatSlopePct write the same minus and no signed zero', () => {
    expect([formatPercent(-0.05), formatPercent(-0.00001), formatPercent(0.05)]).toEqual(['−5.00%', '0.00%', '5.00%'])
    expect([formatSlopePct(-0.0038, false), formatSlopePct(-0.00001, false), formatSlopePct(0.0038, false)]).toEqual(['−0.38%', '0.00%', '+0.38%'])
  })

  it('a loss too small to show is 0.00, not -0.00', () => {
    expect([formatSignedNumber(-0.004), formatSignedPoints(-0.004), formatSignedPoints(-0.005, 3)]).toEqual(['0.00', '0.00%', '−0.005%'])
  })

  it('formatSignedPoints takes a figure that already is a percentage', () => {
    expect([formatSignedPoints(1.5), formatSignedPoints(-1.25), formatSignedPoints(12, 0), formatSignedPoints(null), formatSignedPoints(NaN)])
      .toEqual(['+1.50%', '−1.25%', '+12%', '—', '—'])
  })

  it('returns "—" for non-finite', () => {
    expect(formatSignedNumber(NaN)).toBe('—')
  })
})

describe('formatCompactNumber', () => {
  it('renders compact notation (K / M / B / T)', () => {
    expect(formatCompactNumber(1_500)).toBe('1.5K')
    expect(formatCompactNumber(2_300_000)).toBe('2.3M')
    expect(formatCompactNumber(3_500_000_000_000)).toBe('3.5T')
  })

  it('returns "—" for non-finite', () => {
    expect(formatCompactNumber(NaN)).toBe('—')
  })
})

/**
 * Q-161 (UX-6) — one sign, one place.
 *
 * components/backtest/SectorHeatmap.tsx prefixed '\u2212' and then printed
 * `toFixed`, which carries its own '-': "\u2212-0.04%" on a live surface. The fix
 * is a helper that owns the sign, so no call site can add a second one.
 *
 * Input is a FRACTION, like `formatPercent` (0.05 -> "5.00%").
 */
describe('formatSignedPercent', () => {
  const MINUS = '\u2212'
  const count = (s: string, ch: string) => s.split(ch).length - 1

  it('(e) -0.0004 is "\u22120.04%": exactly one U+2212 and no ASCII hyphen-minus', () => {
    const out = formatSignedPercent(-0.0004)
    expect(out).toBe(`${MINUS}0.04%`)
    expect(count(out, MINUS)).toBe(1)
    expect(out).not.toContain('-')
  })

  it('positives carry exactly one "+"', () => {
    expect(formatSignedPercent(0.0123)).toBe('+1.23%')
    expect(count(formatSignedPercent(0.0123), '+')).toBe(1)
  })

  it('negatives of every size use U+2212 once', () => {
    for (const x of [-0.05, -1, -0.000051, -12.3456]) {
      const out = formatSignedPercent(x)
      expect(count(out, MINUS)).toBe(1)
      expect(out).not.toContain('-')
      expect(out).not.toContain('+')
    }
  })

  it('an exact zero is neutral: no sign', () => {
    expect(formatSignedPercent(0)).toBe('0.00%')
    expect(formatSignedPercent(-0)).toBe('0.00%')
  })

  it('a value that ROUNDS to zero is neutral too: the sign follows the digits shown', () => {
    // `(-0.00001 * 100).toFixed(2)` is "-0.00": a sign on a displayed zero
    // asserts a direction the printed digits do not carry.
    expect(formatSignedPercent(-0.00001)).toBe('0.00%')
    expect(formatSignedPercent(0.00001)).toBe('0.00%')
    // ...but at a precision that shows the digit, the sign comes back.
    expect(formatSignedPercent(-0.00001, 3)).toBe(`${MINUS}0.001%`)
  })

  it('respects the digits parameter (default 2)', () => {
    expect(formatSignedPercent(-0.12345, 1)).toBe(`${MINUS}12.3%`)
    expect(formatSignedPercent(0.5, 0)).toBe('+50%')
  })

  it('groups thousands in the UI locale (en-US)', () => {
    expect(formatSignedPercent(12.345)).toBe('+1,234.50%')
    expect(formatSignedPercent(-12.345)).toBe(`${MINUS}1,234.50%`)
  })

  it('a finite input whose percentage overflows is "\u2014", not an unsigned "\u221e%"', () => {
    // Red-team LOW: 1e307 * 100 is Infinity; Intl renders that as "\u221e".
    expect(formatSignedPercent(1e307)).toBe('\u2014')
    expect(formatSignedPercent(-1e307)).toBe('\u2014')
  })

  it('returns "\u2014" for null, undefined and non-finite input', () => {
    for (const x of [null, undefined, NaN, Infinity, -Infinity]) {
      expect(formatSignedPercent(x)).toBe('\u2014')
    }
  })
})

describe('Q-173 signed formatters', () => {
  it('rounds first, then picks the sign: 0 and −0.4 render $0', () => {
    expect(formatSignedCurrency(0)).toBe('$0')
    expect(formatSignedCurrency(-0.4)).toBe('$0')
    expect(formatSignedCurrency(0.4)).toBe('$0')
  })
  it('uses U+2212 and thousands separators', () => {
    expect(formatSignedCurrency(-1234.5)).toBe('−$1,235')
    expect(formatSignedCurrency(1234)).toBe('+$1,234')
  })
  it('percent uses the same minus, rounds first, and is not signed at zero', () => {
    expect(formatSignedPercent(-0.0417)).toBe('−4.17%')
    expect(formatSignedPercent(0.0053)).toBe('+0.53%')
    expect(formatSignedPercent(-0.00001)).toBe('0.00%')
  })
})
