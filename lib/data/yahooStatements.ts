/**
 * Q-230 — a company's annual balance sheets and income statements.
 *
 * quoteSummary's statement modules have carried almost nothing since November 2024: no
 * balance sheet at all, and a gross profit of 0 for every company. This is the service Yahoo
 * uses now. It is called directly because yahoo-finance2 drops the currency Yahoo sends with
 * each figure, and that currency is needed: for 6 of 64 foreign listings it was not the
 * reporting currency that Yahoo's quoteSummary names (measured 2026-12-24).
 */
import { z } from 'zod'
import { yahooOptions } from '@/lib/data/yahooOptions'

/** Our name for a figure → Yahoo's. */
const FIGURES = {
  totalAssets: 'annualTotalAssets',
  totalLiab: 'annualTotalLiabilitiesNetMinorityInterest',
  equity: 'annualStockholdersEquity',
  cash: 'annualCashAndCashEquivalents',
  longTermDebt: 'annualLongTermDebt',
  currentAssets: 'annualCurrentAssets',
  currentLiab: 'annualCurrentLiabilities',
  operatingRevenue: 'annualOperatingRevenue',
  costOfRevenue: 'annualCostOfRevenue',
  grossProfit: 'annualGrossProfit',
  netIncome: 'annualNetIncome',
} as const
type Figure = keyof typeof FIGURES
const NAMES = Object.keys(FIGURES) as Figure[]

/** One fiscal year in one currency. null is "Yahoo did not send it", never 0. */
export type AnnualStatement = { endDate: string; currency: string | null } & Record<Figure, number | null>

const Answer = z.object({ timeseries: z.object({ result: z.array(z.record(z.string(), z.unknown())) }) })
const Point = z.object({
  asOfDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  currencyCode: z.string().min(1).nullable().catch(null),
  reportedValue: z.object({ raw: z.number().finite() }),
})

const SECONDS_A_YEAR = 365.25 * 86_400

/** Newest first; empty for a security without statements. Throws when Yahoo refuses or changes its answer. */
export async function fetchAnnualStatements(symbol: string): Promise<AnnualStatement[]> {
  const now = Math.floor(Date.now() / 1000)
  const url = new URL(`https://query1.finance.yahoo.com/ws/fundamentals-timeseries/v1/finance/timeseries/${encodeURIComponent(symbol)}`)
  url.search = new URLSearchParams({
    symbol, type: Object.values(FIGURES).join(','), period1: String(Math.floor(now - 6 * SECONDS_A_YEAR)), period2: String(now),
  }).toString()
  const res = await yahooOptions.fetch(url.toString())
  if (!res.ok) throw new Error(`Yahoo answered ${res.status} for the annual statements`)

  const rows = new Map<string, AnnualStatement>()
  for (const series of Answer.parse(await res.json()).timeseries.result) {
    for (const name of NAMES) {
      const points = series[FIGURES[name]]
      for (const sent of Array.isArray(points) ? points : []) {
        const point = Point.safeParse(sent)
        if (!point.success) continue
        const { asOfDate: endDate, currencyCode: currency, reportedValue } = point.data
        // By currency too, so that two currencies can never stand in one row.
        const key = `${endDate} ${currency}`
        const row = rows.get(key) ?? { endDate, currency, ...(Object.fromEntries(NAMES.map((n) => [n, null])) as Record<Figure, null>) }
        rows.set(key, { ...row, [name]: reportedValue.raw })
      }
    }
  }
  return [...rows].sort(([a], [b]) => (a < b ? 1 : -1)).map(([, row]) => row)
}

/** How far Yahoo's two revenues of one year may differ before we show neither. */
const REVENUE_TOLERANCE = 0.05

/**
 * Yahoo sends no total revenue here (0 of 42 companies, 2026-12-24). Gross profit plus its
 * cost is the total by definition. Banks and insurers have no cost of revenue; there the
 * older service's total counts only when it fits this service's operating revenue, because
 * each of the two was wrong for some companies, by up to a factor of 2.6.
 */
function totalRevenue(row: AnnualStatement, older: Map<string, number>): number | null {
  if (row.grossProfit !== null && row.costOfRevenue !== null) return row.grossProfit + row.costOfRevenue
  const total = older.get(row.endDate)
  if (total === undefined || row.operatingRevenue === null) return null
  return Math.abs(total - row.operatingRevenue) <= REVENUE_TOLERANCE * Math.abs(row.operatingRevenue) ? total : null
}

const OlderIncome = z.object({ incomeStatementHistory: z.array(z.unknown()) })
const OlderYear = z.object({ endDate: z.date(), totalRevenue: z.number().finite() })

export type AnnualTables = ReturnType<typeof annualTables>

/** The two tables of the Financials tab. `rows` null: the statements could not be loaded. */
export function annualTables(rows: AnnualStatement[] | null, olderIncome: unknown) {
  const older = new Map<string, number>()
  const history = OlderIncome.safeParse(olderIncome)
  for (const sent of history.success ? history.data.incomeStatementHistory : []) {
    const year = OlderYear.safeParse(sent)
    if (year.success) older.set(year.data.endDate.toISOString().slice(0, 10), year.data.totalRevenue)
  }
  // Two of those listings named a new currency from year to year while their amounts ran on
  // smoothly, so some of the names are wrong. We cannot tell which.
  const all = rows ?? []
  const currencies = [...new Set(all.map((r) => r.currency))]
  const balances = all
    .filter((r) => [r.totalAssets, r.totalLiab, r.equity, r.cash, r.longTermDebt, r.currentAssets, r.currentLiab].some((v) => v !== null))
    .map(({ endDate, totalAssets, totalLiab, equity, cash, longTermDebt, currentAssets, currentLiab }) =>
      ({ endDate, totalAssets, totalLiab, equity, cash, longTermDebt, currentAssets, currentLiab }))
  const incomes = all
    .map((r) => ({ endDate: r.endDate, revenue: totalRevenue(r, older), grossProfit: r.grossProfit, netIncome: r.netIncome }))
    .filter((r) => r.revenue !== null || r.grossProfit !== null || r.netIncome !== null)
  const notes =
    rows === null ? ['The annual statements could not be loaded from Yahoo.']
    : balances.length + incomes.length === 0 ? ['Yahoo has no annual statements for this security.']
    : [
        ...(incomes.some((r) => r.revenue === null) ? ['A revenue of — : Yahoo has no total for that year, or two totals that differ by more than 5%.'] : []),
        ...(currencies.length > 1 ? [`Currency unknown: Yahoo names a different one from year to year (${currencies.map((c) => c ?? 'none').join(', ')}).`] : []),
      ]
  return { balances, incomes, statementsCurrency: currencies.length === 1 ? currencies[0] : null, statementsNote: notes.length > 0 ? notes.join(' ') : null }
}
