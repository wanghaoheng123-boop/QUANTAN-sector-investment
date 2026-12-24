/** Q-229 — a price-to-book is shown only when it fits the company's own P/E and return on equity. Every number is invented. */
import { describe, expect, it } from 'vitest'
import { readPriceToBook } from '@/lib/quant/priceToBook'

// P/E 20 × ROE 0.25 = 5.
const row = { quoteType: 'EQUITY', preferred: false, priceToBook: 5, trailingPE: 20, returnOnEquity: 0.25, sameCurrency: true }

describe('readPriceToBook', () => {
  it.each([[5, true], [10, true], [10.1, false], [2.5, true], [2.4, false], [250, false], [0, false]])('%s against an expected 5: shown %s', (priceToBook, shown) => {
    const r = readPriceToBook({ ...row, priceToBook })
    expect(r.value).toBe(shown ? priceToBook : null)
    expect(r.unavailable === null).toBe(shown)
    expect(r.misfit).toBe(!shown)
  })
  it('the currency does not matter where the check can be made', () => {
    expect(readPriceToBook({ ...row, sameCurrency: false }).value).toBe(5)
  })
  it.each([['a loss', { trailingPE: null }], ['a negative return', { returnOnEquity: -0.1 }], ['no return', { returnOnEquity: null }], ['a negative P/E', { trailingPE: -4 }]])(
    'with %s there is no check: shown only when the currencies are the same', (_what, patch) => {
      expect(readPriceToBook({ ...row, ...patch })).toEqual({ value: 5, unavailable: null, misfit: false })
      expect(readPriceToBook({ ...row, ...patch, sameCurrency: false })).toEqual({ value: null, unavailable: expect.stringMatching(/another currency than its price/), misfit: false })
    })
  it.each(['ETF', 'MUTUALFUND', 'CRYPTOCURRENCY', undefined])('%s has none', (quoteType) => {
    expect(readPriceToBook({ ...row, quoteType }).value).toBeNull()
  })
  // A preferred share: its price stands on both sides of the check, so the common share's book value passes it.
  it('a preferred share has none, even where the check would pass', () => {
    for (const patch of [{}, { returnOnEquity: null }, { sameCurrency: false }]) {
      expect(readPriceToBook({ ...row, ...patch, preferred: true })).toEqual({ value: null, unavailable: expect.stringMatching(/looks like a preferred share or a warrant/), misfit: false })
    }
  })
  it('a negative book value gives no P/B, and says so', () => {
    for (const patch of [{}, { returnOnEquity: null }]) {
      expect(readPriceToBook({ ...row, ...patch, priceToBook: -90 })).toEqual({ value: null, unavailable: expect.stringMatching(/book value is negative/), misfit: false })
    }
  })
  it('a figure Yahoo did not send needs no explanation', () => {
    expect(readPriceToBook({ ...row, priceToBook: null, quoteType: 'ETF' })).toEqual({ value: null, unavailable: null, misfit: false })
  })
})
