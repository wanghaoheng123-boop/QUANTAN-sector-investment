import { describe, expect, it } from 'vitest'
import { formatMarketCap, formatPrice, priceDigits } from '@/lib/format'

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

// On 2026-12-25 all 13 pairs and futures between 1 and 10, of 66 securities asked for, had Yahoo's hint of four decimals.
describe('priceDigits: currency pairs and futures (Q-245)', () => {
  it.each([
    ['AAABBB=X', 1.23456, 4], ['XX=F', 5.4321, 4], ['AAABBB=X', 1, 4], ['AAABBB=X', 9.99, 4], ['AAABBB=X', 10, 2], ['XX=F', 2345.6, 2],
    ['AAABBB=X', 0.6543, 4], ['XX=F', 0.0065, 6], ['AAABBB=X', 0, 2],
    ['TEST', 5.4321, 2], ['^TEST', 5.4321, 2], ['TEST-USD', 5.4321, 2], ['TEST.X', 5.4321, 2], [undefined, 5.4321, 2],
  ])('%s at %s: %i', (symbol, price, digits) => {
    expect(priceDigits(price, symbol)).toBe(digits)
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
