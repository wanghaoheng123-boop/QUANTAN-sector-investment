'use client'

import { fmtB } from '@/components/stock/quantlab/formatters'
import type { QuantLabPayload } from '@/components/stock/quantlab/types'

interface Year { endDate: string; currency: string | null }

function AnnualTable<Row extends Year>({ title, rows, columns }: {
  title: string
  rows: Row[]
  columns: [heading: string, figure: (row: Row) => number | null][]
}) {
  return (
    <section>
      <h3 className="mb-4 text-sm font-semibold text-white">{title}</h3>
      <div className="overflow-x-auto rounded-xl border border-slate-800">
        <table className="w-full text-xs font-mono">
          <thead>
            <tr className="text-slate-400 border-b border-slate-800 text-left">
              <th className="p-2">Year to</th>
              {columns.map(([heading]) => <th key={heading} className="p-2 text-right">{heading}</th>)}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={`${row.endDate} ${row.currency}`} className="border-b border-slate-800/60 text-slate-300">
                {/* Each year has its own unit: some companies changed theirs from one year to the next. */}
                <td className="p-2 text-slate-400 whitespace-nowrap">{`${row.endDate} ${row.currency ?? '(currency unknown)'}`}</td>
                {columns.map(([heading, figure]) => <td key={heading} className="p-2 text-right">{fmtB(figure(row))}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}

export function FinancialsTab({ data }: { data: QuantLabPayload }) {
  return (
    <div className="space-y-6">
      {data.balances.length > 0 && (
        <div>
          <AnnualTable title="Balance sheet (annual)" rows={data.balances} columns={[
            ['Assets', (b) => b.totalAssets],
            ['Liabilities', (b) => b.totalLiab],
            ['Equity', (b) => b.equity],
            ['Cash', (b) => b.cash],
            ['LT debt', (b) => b.longTermDebt],
            ['C. assets', (b) => b.currentAssets],
            ['C. liab.', (b) => b.currentLiab],
          ]} />
          <p className="mt-2 text-xs text-slate-400">
            Equity is the part of the company&apos;s own shareholders. The part of outside owners of its subsidiaries is not listed.
          </p>
        </div>
      )}
      {data.incomes.length > 0 && (
        <AnnualTable title="Income (annual)" rows={data.incomes} columns={[
          ['Revenue', (r) => r.revenue],
          ['Gross profit', (r) => r.grossProfit],
          ['Net income', (r) => r.netIncome],
        ]} />
      )}
      {data.statementsNote && <p className="text-xs text-slate-400">{data.statementsNote}</p>}
    </div>
  )
}
