/**
 * Q-143 — wherever /backtest renders a Sharpe, it renders it beside the
 * comparator: buy-and-hold of the same name over the same window on the same
 * construction, the difference with its standard error, and the share of
 * capital actually invested (owner decision 2026-11-19).
 *
 * Colour is a claim. The Analysis tab painted any Sharpe ≥ 1 emerald and any
 * Sortino ≥ 1 emerald — a threshold with no source, against no null. Under the
 * corrected construction a fair share of rows clear 1 while holding the same
 * name does as well or better. Emerald/red now mean "more than two standard
 * errors from the comparator"; everything else is neutral, which is the
 * permitted reading — indistinguishable from holding the same name (I5).
 */
import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import InstrumentTable from '@/components/backtest/InstrumentTable'
import { AnalysisTab } from '@/components/backtest/AnalysisTab'
import { PeriodSplitPanel } from '@/components/backtest/PeriodSplitPanel'
import { getMetric } from '@/lib/metricGlossary'
import type { BacktestResult } from '@/lib/backtest/engine'

function result(over: Record<string, unknown>): BacktestResult {
  return {
    ticker: 'AAA', sector: 'Tech', initialPrice: 100, finalPrice: 110,
    totalReturn: 0.05, annualizedReturn: 0.012, sharpeRatio: 0.94, sortinoRatio: 1.21,
    comparatorSharpe: 0.86, comparatorSortino: 1.12, sharpeDiff: 0.087, sharpeDiffSE: 0.321, sharpeDiffZ: 0.27,
    avgGrossExposure: 0.035,
    maxDrawdown: 0.02, winRate: 0.6, profitFactor: 1.4, avgTradeReturn: 0.01,
    totalTrades: 3, closedTrades: [], openTrade: null, dailyReturns: [], equityCurve: [1, 2],
    equityDates: ['2026-01-05', '2026-01-06'], positionValueCurve: [0, 0], lastBarDate: '2026-01-06',
    days: 1200, confidenceAvg: 70, bnhReturn: 0.4, excessReturn: -0.35, unaffordableEntries: 0,
    ...over,
  } as unknown as BacktestResult
}

/** The markup of one table row, located by its ticker cell. */
function row(html: string, ticker: string): string {
  const at = html.indexOf(`>${ticker}<`)
  expect(at, `row ${ticker} rendered`).toBeGreaterThan(-1)
  return html.slice(html.lastIndexOf('<tr', at), html.indexOf('</tr>', at))
}
/** Class list of the cell whose text is exactly `text`. */
function cellClass(rowHtml: string, text: string): string {
  const m = rowHtml.match(new RegExp(`<td class="([^"]*)"[^>]*>${text.replace(/[.+]/g, '\\$&')}</td>`))
  expect(m, `cell "${text}"`).not.toBeNull()
  return m![1]
}

describe('InstrumentTable — Sharpe beside B&H Sharpe, Δ ± SE and average invested', () => {
  const html = renderToStaticMarkup(<InstrumentTable sectorColors={{}} results={[result({})]} />)
  const r = row(html, 'AAA')

  it('has the comparator columns', () => {
    expect(html).toContain('B&amp;H Sharpe')
    expect(html).toContain('Δ ± SE')
    expect(html).toContain('Invested')
  })

  it('renders the pair, the difference with its SE, and the exposure on the row', () => {
    expect(r).toContain('>0.94<')
    expect(r).toContain('>0.86<')
    expect(r).toContain('+0.09 ± 0.32')
    expect(r).toContain('>3.5%<')
  })

  it('a missing comparator renders "—", never a lone Sharpe beside a blank', () => {
    const h = renderToStaticMarkup(<InstrumentTable sectorColors={{}} results={[
      result({ ticker: 'OLD', comparatorSharpe: undefined, sharpeDiff: undefined, sharpeDiffSE: undefined, sharpeDiffZ: undefined, avgGrossExposure: undefined }),
    ]} />)
    const old = row(h, 'OLD')
    expect(old).not.toContain('>0.94<')
    expect(old).not.toContain('undefined')
    expect(old).not.toContain('NaN')
  })
})

describe('AnalysisTab — Sharpe colour compares against the instrument\'s own B&H, using its SE', () => {
  const html = renderToStaticMarkup(
    <AnalysisTab sectorColors={{}} results={[
      // ≥ 1 but below its own B&H, inside 2 SE: was emerald.
      result({ ticker: 'XXX', sharpeRatio: 1.5, comparatorSharpe: 2.0, sharpeDiff: -0.5, sharpeDiffSE: 0.8, sharpeDiffZ: -0.62, sortinoRatio: 1.8, comparatorSortino: 2.6 }),
      // < 1 but more than 2 SE above its own B&H: was amber.
      result({ ticker: 'YYY', sharpeRatio: 0.5, comparatorSharpe: 0.1, sharpeDiff: 0.4, sharpeDiffSE: 0.16, sharpeDiffZ: 2.5, sortinoRatio: 0.7, comparatorSortino: 0.15 }),
      // ≥ 0 but more than 2 SE below its own B&H: was amber.
      result({ ticker: 'ZZZ', sharpeRatio: 0.3, comparatorSharpe: 1.9, sharpeDiff: -1.6, sharpeDiffSE: 0.6, sharpeDiffZ: -2.67, sortinoRatio: 0.4, comparatorSortino: 2.9 }),
    ]} />,
  )

  it('inside ±2 SE is neutral even when Sharpe ≥ 1', () => {
    const c = cellClass(row(html, 'XXX'), '1.50')
    expect(c).not.toContain('emerald')
    expect(c).not.toContain('red')
  })
  it('more than 2 SE above its own B&H is emerald even when Sharpe < 1', () => {
    expect(cellClass(row(html, 'YYY'), '0.50')).toContain('emerald')
  })
  it('more than 2 SE below its own B&H is red even when Sharpe ≥ 0', () => {
    expect(cellClass(row(html, 'ZZZ'), '0.30')).toContain('red')
  })
  it('Sortino has no standard error here, so it is never coloured against a bare 1', () => {
    expect(cellClass(row(html, 'XXX'), '1.80')).not.toContain('emerald')
    expect(cellClass(row(html, 'YYY'), '0.70')).not.toContain('amber')
  })
  it('renders the B&H Sharpe and B&H Sortino beside them', () => {
    expect(html).toContain('B&amp;H Sharpe')
    expect(html).toContain('B&amp;H Sortino')
    expect(row(html, 'XXX')).toContain('>2.00<')
    expect(row(html, 'XXX')).toContain('>2.60<')
  })
})

describe('PeriodSplitPanel — period Sharpes come from the server, beside B&H, and the copy is true', () => {
  const periods = [1, 2, 3, 4].map((i) => ({
    index: i, bars: 260, totalReturn: 0.01 * i, annualizedReturn: 0.01 * i,
    comparatorTotalReturn: 0.1 * i,
    sharpe: 0.2 * i, comparatorSharpe: 0.42, sharpeDiff: 0.2 * i - 0.42, sharpeDiffSE: 0.55, sharpeDiffZ: (0.2 * i - 0.42) / 0.55,
    avgGrossExposure: 0.03,
  }))

  it('no longer claims idle cash makes the Sharpe negative; still says idle cash earns nothing', () => {
    const html = renderToStaticMarkup(<PeriodSplitPanel results={[result({ periodSplit: periods })]} />)
    expect(html).not.toMatch(/negative Sharpe/i)
    expect(html).toContain('Idle cash earns nothing')
  })

  it('renders each period\'s Sharpe beside buy-and-hold over the same period, with Δ ± SE', () => {
    const html = renderToStaticMarkup(<PeriodSplitPanel results={[result({ periodSplit: periods })]} />)
    expect(html).toContain('B&amp;H 0.42')
    expect(html).toContain('Δ +0.38 ± 0.55')
    expect(html).toContain('Invested 3.0%')
  })

  it('a response without the server split shows "—" with a reason; it does not recompute the old Sharpe in the browser', () => {
    const curve = Array.from({ length: 1000 }, (_, i) => 100_000 * (1 + 0.0003 * i) * (1 + 0.01 * Math.sin(i / 5)))
    const html = renderToStaticMarkup(<PeriodSplitPanel results={[result({ equityCurve: curve })]} />)
    expect(html).not.toMatch(/Sharpe: -?\d/)
    expect(html).toMatch(/not in this response/i)
  })
})

describe('glossary — the Sharpe tooltip describes the construction and points at the comparator', () => {
  const m = getMetric('sharpe')!
  it('drops the unsourced ">1 good, >2 excellent" scale', () => {
    expect(`${m.range} ${m.howToUse}`).not.toMatch(/excellent|elite|>1 good/i)
  })
  it('says what it is measured against', () => {
    expect(`${m.definition} ${m.howToUse}`).toMatch(/buy-and-hold/i)
    expect(m.definition).toMatch(/invested/i)
  })
})
