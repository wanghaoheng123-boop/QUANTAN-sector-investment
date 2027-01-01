/**
 * The percent change of a Yahoo quote, in percent form: 1.6 means 1.6%.
 *
 * Yahoo sometimes sends it as a decimal (0.016 for 1.6%), and no size threshold can
 * tell that from a genuine small move. The price and the change can: price − change is what
 * the change is measured from (the prior close; for some crypto pairs another moment), and
 * change divided by it is the same percentage worked out independently. Of Yahoo's number and 100 times it, the one nearer to that is right.
 *
 * null when there is nothing to work it out from, never 0 (Q-145).
 */
export function normalizedChangePercent(
  regularMarketChangePercent: number | undefined | null,
  regularMarketChange: number | undefined | null,
  regularMarketPrice: number | undefined | null
): number | null {
  const sent = finiteOrNull(regularMarketChangePercent)
  const change = finiteOrNull(regularMarketChange)
  const price = finiteOrNull(regularMarketPrice)

  if (price === null || price <= 0 || change === null) return sent
  const priorClose = price - change
  // From zero (or the rounding error left of it) or a negative price (oil, April 2020) there is
  // no percentage to work out.
  if (priorClose <= price * 1e-9) return sent

  const workedOut = (100 * change) / priorClose
  if (sent === null) return workedOut
  return Math.abs(sent * 100 - workedOut) < Math.abs(sent - workedOut) ? sent * 100 : sent
}

function finiteOrNull(value: number | undefined | null): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}
