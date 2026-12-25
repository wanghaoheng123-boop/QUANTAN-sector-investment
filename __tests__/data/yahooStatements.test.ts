/** Q-230 — annual statements from Yahoo's fundamentals-timeseries service. Every number is invented. */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { annualTables, fetchAnnualStatements } from '@/lib/data/yahooStatements'

type Point = { asOfDate: string; currencyCode?: string; reportedValue: { raw: unknown } } | null
const point = (asOfDate: string, raw: unknown, currencyCode = 'USD'): Point => ({ asOfDate, currencyCode, reportedValue: { raw } })
/** Yahoo's answer: one entry per figure; a figure it does not have comes without its list. */
const answer = (figures: Record<string, Point[]>) => ({
  __SYNTHETIC__: true,
  timeseries: { result: [...Object.entries(figures).map(([type, points]) => ({ meta: { type: [type] }, timestamp: [1], [type]: points })), { meta: { type: ['annualNothing'] } }] },
})
const fetchMock = vi.fn()
const reply = (body: unknown, status = 200) => fetchMock.mockImplementation(async () => new Response(JSON.stringify(body), { status }))
const load = (symbol = 'ACME') => { vi.stubGlobal('fetch', fetchMock); return fetchAnnualStatements(symbol) }
afterEach(() => { vi.unstubAllGlobals(); fetchMock.mockReset() })

describe('fetchAnnualStatements', () => {
  it('makes one row a year, newest first, from figures sent one by one', async () => {
    reply(answer({
      annualTotalAssets: [point('2024-12-31', 100), point('2025-12-31', 120)],
      annualNetIncome: [null, point('2024-12-31', -5), point('2025-12-31', 7)],
    }))
    const rows = await load()
    expect(rows.map((r) => [r.endDate, r.currency, r.totalAssets, r.netIncome, r.cash])).toEqual([
      ['2025-12-31', 'USD', 120, 7, null], ['2024-12-31', 'USD', 100, -5, null],
    ])
  })
  it('reads each figure from its own field', async () => {
    const fields = ['TotalAssets', 'TotalLiabilitiesNetMinorityInterest', 'StockholdersEquity', 'CashAndCashEquivalents', 'LongTermDebt', 'CurrentAssets', 'CurrentLiabilities', 'OperatingRevenue', 'CostOfRevenue', 'GrossProfit', 'NetIncome']
    reply(answer(Object.fromEntries(fields.map((f, i) => [`annual${f}`, [point('2025-12-31', i + 1)]]))))
    expect(await load()).toEqual([{
      endDate: '2025-12-31', currency: 'USD', totalAssets: 1, totalLiab: 2, equity: 3, cash: 4, longTermDebt: 5, currentAssets: 6,
      currentLiab: 7, operatingRevenue: 8, costOfRevenue: 9, grossProfit: 10, netIncome: 11,
    }])
  })
  it('keeps the currency of each year, and never puts two currencies in one row', async () => {
    reply(answer({
      annualTotalAssets: [point('2024-12-31', 9000, 'TRY'), point('2025-12-31', 120)],
      annualNetIncome: [point('2024-12-31', 5), point('2025-12-31', 7)],
    }))
    expect((await load()).map((r) => [r.endDate, r.currency, r.totalAssets, r.netIncome])).toEqual([
      ['2025-12-31', 'USD', 120, 7], ['2024-12-31', 'USD', null, 5], ['2024-12-31', 'TRY', 9000, null],
    ])
  })
  it('skips a value that is no number, a missing date and a missing currency, and keeps the rest', async () => {
    reply(answer({
      annualTotalAssets: [point('2025-12-31', 'n/a'), point('soon', 4), { asOfDate: '2023-12-31', reportedValue: { raw: 3 } }],
      annualNetIncome: [point('2025-12-31', 7)],
    }))
    expect((await load()).map((r) => [r.endDate, r.currency, r.totalAssets, r.netIncome])).toEqual([
      ['2025-12-31', 'USD', null, 7], ['2023-12-31', null, 3, null],
    ])
  })
  it('a security without statements has no rows; a refusal or another shape is an error', async () => {
    reply(answer({}))
    expect(await load('FUND')).toEqual([])
    reply(answer({ annualTotalAssets: [point('2025-12-31', 1)] }), 429)
    await expect(load()).rejects.toThrow(/429/)
    reply({ timeseries: { result: null, error: { code: 'x' } } })
    await expect(load()).rejects.toThrow()
  })
  it('asks for the last years of this symbol, with a time limit', async () => {
    reply(answer({}))
    await load('BRK-B')
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    const q = new URL(url).searchParams
    expect(new URL(url).pathname).toMatch(/\/timeseries\/BRK-B$/)
    expect(q.get('symbol')).toBe('BRK-B')
    expect(q.get('type')).toMatch(/annualTotalAssets,.*annualNetIncome/)
    expect(Number(q.get('period2')) - Number(q.get('period1'))).toBeGreaterThan(5 * 365 * 86_400)
    expect(init.signal).toBeInstanceOf(AbortSignal)
  })
})

describe('annualTables', () => {
  const row = (over: Record<string, unknown>) => ({
    endDate: '2025-12-31', currency: 'USD', totalAssets: null, totalLiab: null, equity: null, cash: null, longTermDebt: null, currentAssets: null,
    currentLiab: null, operatingRevenue: null, costOfRevenue: null, grossProfit: null, netIncome: null, ...over,
  })
  const older = (totalRevenue: number, endDate: unknown = new Date('2025-12-31T00:00:00Z')) => ({ incomeStatementHistory: [{ endDate, totalRevenue, grossProfit: 0, netIncome: 1 }] })
  const revenue = (over: Record<string, unknown>, old?: unknown) => annualTables([row(over)], old).incomes[0]?.revenue

  it('revenue is gross profit plus its cost, whatever the older service says', () => {
    expect(revenue({ grossProfit: 40, costOfRevenue: 60, operatingRevenue: 95 }, older(39))).toBe(100)
    expect(revenue({ grossProfit: -10, costOfRevenue: 60 })).toBe(50)
  })
  it('without a cost of revenue (banks, insurers) two services must agree within 5%', () => {
    expect(revenue({ operatingRevenue: 100, netIncome: 1 }, older(104))).toBe(104)
    expect(revenue({ operatingRevenue: 100, netIncome: 1 }, older(96))).toBe(96)
    expect(revenue({ operatingRevenue: 100, netIncome: 1 }, older(106))).toBeNull()
    expect(revenue({ operatingRevenue: 100, netIncome: 1 }, older(94))).toBeNull()
    expect(revenue({ operatingRevenue: 100, netIncome: 1 }, older(100, new Date('2024-12-31T00:00:00Z')))).toBeNull()
    expect(revenue({ operatingRevenue: 100, netIncome: 1 })).toBeNull()
    expect(revenue({ grossProfit: 40, operatingRevenue: 100 })).toBeNull()
  })
  it('says why a revenue is missing', () => {
    expect(annualTables([row({ operatingRevenue: 100, netIncome: 1 })], older(200)).statementsNote).toMatch(/revenue.*—|— .*revenue/i)
    expect(annualTables([row({ grossProfit: 40, costOfRevenue: 60 })], undefined).statementsNote).toBeNull()
  })
  it('a missing gross profit stays missing: the older service sends 0 for every company', () => {
    expect(annualTables([row({ netIncome: 1, operatingRevenue: 100 })], older(100)).incomes[0]).toMatchObject({ grossProfit: null, netIncome: 1 })
  })
  it('puts a year in a table only if it has a figure for that table', () => {
    const t = annualTables([row({ totalAssets: 5 }), row({ endDate: '2024-12-31', netIncome: 3 })], undefined)
    expect(t.balances.map((b) => b.endDate)).toEqual(['2025-12-31'])
    expect(t.incomes.map((r) => r.endDate)).toEqual(['2024-12-31'])
  })
  it('trusts no currency when the years of one company name different ones', () => {
    const years = (...currencies: (string | null)[]) => annualTables(currencies.map((currency, i) => row({ endDate: `202${5 - i}-12-31`, currency, totalAssets: 5, netIncome: 1, grossProfit: 4, costOfRevenue: 6 })), undefined)
    const mixed = years('USD', 'TRY', 'USD')
    expect(mixed).toMatchObject({ statementsCurrency: null, statementsNote: expect.stringMatching(/USD.*TRY/) })
    expect(mixed.balances).toHaveLength(3)
    expect(years('USD', null).statementsCurrency).toBeNull()
    expect(years('USD', 'USD')).toMatchObject({ statementsCurrency: 'USD', statementsNote: null })
    expect(years(null)).toMatchObject({ statementsCurrency: null, statementsNote: null })
    expect(annualTables([row({ netIncome: 1 }), row({ endDate: '2024-12-31', currency: 'TRY', netIncome: 1 })], undefined).statementsNote).toMatch(/revenue.*TRY/i)
  })
  it('tells "could not be loaded" from "there are none"', () => {
    expect(annualTables(null, undefined)).toMatchObject({ balances: [], incomes: [], statementsNote: expect.stringMatching(/could not be loaded/) })
    expect(annualTables([], undefined).statementsNote).toMatch(/no annual statements/i)
  })
})
