/**
 * The closes of a security with every payout put back into it on its ex-day, so that the change from one
 * day to the next is the total return: (close + payout) / close before (CRSP's definition of a holding
 * period return with dividends). It begins at the first close and has the same length.
 *
 * Without it a payout is a loss: a fund that paid out a fifth of its price in December 2026 had a
 * "drawdown" of 35% instead of 23% (Q-306). Yahoo's own `adjclose` is no help: for prices in hundredths
 * (pence, cents of South Africa, agorot) it takes off a hundredth of each payout.
 *
 * Limit: a payout that Yahoo does not list is still a loss. VFIAX lacked that of December 2026, which VOO,
 * another class of the same fund, had.
 *
 * `payouts` are per share, in the unit of the closes, by day (YYYY-MM-DD). That of a day without a bar
 * counts on the next one.
 */
export function withPayouts(closes: readonly number[], days: readonly string[], payouts: ReadonlyMap<string, number>): number[] {
  const due = [...payouts].filter(([day]) => day > (days[0] ?? '')).sort(([a], [b]) => (a < b ? -1 : 1))
  let shares = 1 // what one share has become: each payout buys more at the close
  return closes.map((close, i) => {
    let paid = 0
    while (due.length > 0 && due[0][0] <= days[i]) paid += due.shift()![1]
    shares *= 1 + paid / close
    return close * shares
  })
}
