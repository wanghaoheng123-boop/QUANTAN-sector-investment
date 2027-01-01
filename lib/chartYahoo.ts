/** The timeframes of the chart, and what their bars are. */

export const STOCK_CHART_RANGES = [
  '1m', '3m', '5m', '15m', '1H', '4H', '1D', '1W', '1M', '3M', '6M', '1Y', '2Y', '5Y', 'ALL',
] as const

export type StockChartRange = (typeof STOCK_CHART_RANGES)[number]

/** Ranges that should poll so candles stay near live quotes / session data. */
export function isStockIntradayPollRange(range: string): boolean {
  return new Set(['1m', '3m', '5m', '15m', '1H', '4H', '1D', '1W']).has(range)
}

/** What one bar holds, for each interval that /api/chart names. */
export const BAR_SIZE: Record<string, string> = {
  '1m': '1-MINUTE',
  '3m (from 1m)': '3-MINUTE',
  '5m': '5-MINUTE',
  '15m': '15-MINUTE',
  '1h': '1-HOUR',
  '4h (from 1h)': '4-HOUR',
  '1d': 'DAILY',
  '1wk': 'WEEKLY',
  '1mo': 'MONTHLY',
}
