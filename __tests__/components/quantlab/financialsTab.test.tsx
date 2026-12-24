/** Q-230 — the Financials tab: the tables name their currency, and an empty table is not shown. Invented numbers. */
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { FinancialsTab } from '@/components/stock/quantlab/tabs/FinancialsTab'
import { fmtB } from '@/components/stock/quantlab/formatters'
import type { QuantLabPayload } from '@/components/stock/quantlab/types'

const text = (data: Partial<QuantLabPayload>) =>
  renderToStaticMarkup(<FinancialsTab data={{ balances: [], incomes: [], statementsNote: null, ...data } as QuantLabPayload} />).replace(/<[^>]+>/g, '|').replace(/\|+/g, '|')

it('prints currency, dates and figures', () => {
  const incomes = [
    { endDate: '2025-12-31', revenue: 4e9, grossProfit: null, netIncome: -2e9 },
    { endDate: '2024-12-31', revenue: 9e9, grossProfit: 1e9, netIncome: 1e9 },
  ]
  const html = text({ incomes, statementsCurrency: 'USD' })
  expect(html).toContain('Income (annual, in USD)')
  expect(html).toMatch(/2025-12-31\|4\.00B\|—\|−2\.00B\|2024-12-31\|9\.00B/)
  expect(html).not.toContain('Balance sheet')
  expect(text({ incomes, statementsCurrency: null })).toContain('Income (annual, currency unknown)')
})

it.each([[2.5e12, '2.50T'], [-2e9, '−2.00B'], [3e6, '3.00M'], [-1500, '−1.50K'], [12, '12.00'], [-0.001, '0.00'], [0, '0.00'], [null, '—'], [NaN, '—']])('fmtB(%s) is %s', (n, printed) => {
  expect(fmtB(n)).toBe(printed)
})

it('without rows shows the reason and no empty table', () => {
  const html = text({ statementsNote: 'Yahoo has no annual statements for this security.' })
  expect(html).toContain('Yahoo has no annual statements')
  expect(html).not.toMatch(/Balance sheet|Net income/)
})

it('explains why assets can be more than liabilities plus equity', () => {
  const html = text({ statementsCurrency: 'EUR', balances: [{ endDate: '2025-12-31', totalAssets: 9e9, totalLiab: 3e9, equity: 4e9, cash: null, longTermDebt: null, currentAssets: null, currentLiab: null }] })
  expect(html).toContain('Balance sheet (annual, in EUR)')
  expect(html).toMatch(/2025-12-31\|9\.00B\|3\.00B\|4\.00B\|—/)
  expect(html).toMatch(/outside owners/i)
})
