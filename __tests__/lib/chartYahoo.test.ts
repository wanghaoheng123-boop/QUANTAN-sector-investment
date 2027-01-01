/**
 * The badge over the chart names the size of its bars. It was made from a list of its own, which drifted
 * (UX-22), and "INTRADAY" stood over the one-hour bars of the 4H button (Q-308). Now it is made from the
 * answer of /api/chart; `chartLastTrade.test.ts` asks the route for every range.
 */
import { expect, it } from 'vitest'
import { BAR_NAME } from '@/components/KLineChart'
import { BAR_SIZE, STOCK_CHART_RANGES, isStockIntradayPollRange } from '@/lib/chartYahoo'

it('the size and the legend know the same bars', () => {
  expect(Object.keys(BAR_SIZE)).toEqual(Object.keys(BAR_NAME))
})

it('the ranges of minutes and hours are loaded again and again, and the two shortest of days', () => {
  expect(STOCK_CHART_RANGES.filter(isStockIntradayPollRange)).toEqual(['1m', '3m', '5m', '15m', '1H', '4H', '1D', '1W'])
})
