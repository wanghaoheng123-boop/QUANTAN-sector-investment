/**
 * Price-to-book, checked against Yahoo's own P/E and return on equity (Q-229).
 *
 * Yahoo divides a price by a book value per share that can belong to another share or another
 * currency: 12 of 30 companies listed both at home and in New York had a wrong figure in one
 * of the two, by a factor of 1.9 to 52 (measured 2026-12-24). Funds carry a figure as well,
 * but it is not the P/B of what they hold.
 *
 * The check needs no currency: P/B = P/E × ROE, because price/earnings × earnings/equity is
 * price/equity (Damodaran, Investment Valuation, 3rd ed., ch. 19). Yahoo's ROE uses average
 * equity, so the two sides differ a little.
 */

/**
 * How far Yahoo's figure may be from P/E × ROE. Measured on 60 listings and 45 US companies:
 * right figures reached 1.84, wrong ones began at 2.12. One right figure (VALE) fails it.
 */
const MAX_FACTOR = 2

export interface PriceToBookInputs {
  quoteType?: unknown
  /** Yahoo has one for each of 177 common shares and for one of 15 US preferred shares (2026-12-24). */
  marketCap: number | null
  priceToBook: number | null
  trailingPE: number | null
  returnOnEquity: number | null
  /** True when the company reports in the currency its price is in. */
  sameCurrency: boolean
}

/** `misfit`: the check was made and failed, so Yahoo's per-share figures belong to another share or currency. */
export function readPriceToBook(i: PriceToBookInputs): { value: number | null; unavailable: string | null; misfit: boolean } {
  const no = (unavailable: string | null, misfit = false) => ({ value: null, unavailable, misfit })
  if (i.priceToBook === null) return no(null)
  if (i.quoteType !== 'EQUITY') return no('No P/B: it describes one company, and this is not one.')
  // The price is on both sides of the check below, so it cannot see that the rest is another share's.
  if (i.marketCap === null) {
    return no("No P/B: Yahoo gives no market value for this security. It is probably a preferred share, and the book value is the common share's.", true)
  }
  if (i.priceToBook < 0) return no('No P/B: the book value is negative.')
  if (i.trailingPE === null || i.returnOnEquity === null || i.trailingPE <= 0 || i.returnOnEquity <= 0) {
    return i.sameCurrency
      ? { value: i.priceToBook, unavailable: null, misfit: false }
      : no("No P/B: the company reports in another currency than its price, and without a profit Yahoo's figure cannot be checked.")
  }
  const factor = i.priceToBook / (i.trailingPE * i.returnOnEquity)
  return factor <= MAX_FACTOR && factor >= 1 / MAX_FACTOR
    ? { value: i.priceToBook, unavailable: null, misfit: false }
    : no("No P/B: Yahoo's figure does not fit its own P/E and return on equity. Often the book value is in another currency or belongs to another share class.", true)
}
