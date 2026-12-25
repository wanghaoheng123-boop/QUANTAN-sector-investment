import { describe, expect, it } from 'vitest'
import { formatMarketCap, formatPrice } from '@/lib/format'

describe('formatPrice (Q-195)', () => {
  it('USD keeps the "$" form', () => {
    expect(formatPrice(1234.5, 'USD')).toBe('$1,234.50')
  })

  it('no currency means no sign', () => {
    expect(formatPrice(1234.5, null)).toBe('1,234.50')
    // A payload cached before the field existed arrives without it.
    expect(formatPrice(1234.5, undefined as unknown as null)).toBe('1,234.50')
  })

  it('any other unit follows the number, as Yahoo spells it', () => {
    expect(formatPrice(512.25, 'GBp')).toBe('512.25 GBp')
    expect(formatPrice(450, 'USX')).toBe('450.00 USX')
    expect(formatPrice(3010, 'JPY')).toBe('3,010.00 JPY')
  })

  it.each([[0.8512, '$0.8512'], [0.049314, '$0.04931'], [0.00000318, '$0.000003180'], [1, '$1.00'], [0, '$0.00'], [-0.5, '$-0.5000']])('%s has the decimals it needs', (value, shown) => {
    expect(formatPrice(value, 'USD')).toBe(shown)
  })

  it('the smallest number there is still prints', () => {
    expect(formatPrice(5e-324, 'USD')).toBe('$0.00000000000000000000')
  })

  it('honours digits', () => {
    expect(formatPrice(1234.5, 'USD', 0)).toBe('$1,235')
    expect(formatPrice(1234.4, 'GBp', 0)).toBe('1,234 GBp')
  })

  it.each([null, undefined, NaN, Infinity])('%s is a dash in every currency', (value) => {
    for (const currency of ['USD', 'GBp', null]) expect(formatPrice(value, currency)).toBe('—')
  })
})

describe('formatMarketCap (Q-195)', () => {
  it.each([
    ['GBp', '1.2T GBP'],
    ['ZAc', '1.2T ZAR'],
    ['ILA', '1.2T ILS'],
    ['KWF', '1.2T KWD'],
    ['USX', '1.2T'],
    ['JPY', '1.2T JPY'],
    ['EUR', '1.2T EUR'],
    ['USD', '1.2T'],
    [null, '1.2T'],
  ])('%s → %s', (currency, text) => {
    expect(formatMarketCap(1.2e12, currency)).toBe(text)
  })
})
