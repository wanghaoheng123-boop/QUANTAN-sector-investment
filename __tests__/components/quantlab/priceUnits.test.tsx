/**
 * Q-213 / Q-195 — every price in the Quant Lab has the unit it is in and enough digits.
 * The payload comes from the real builder. __SYNTHETIC__: every number is invented.
 */
import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { buildFundamentalsPayload } from '@/lib/quant/buildFundamentalsPayload'
import { SummaryTab } from '@/components/stock/quantlab/tabs/SummaryTab'
import { TechnicalsTab } from '@/components/stock/quantlab/tabs/TechnicalsTab'
import { ValuationTab } from '@/components/stock/quantlab/tabs/ValuationTab'
import type { QuantLabPayload } from '@/components/stock/quantlab/types'

const Q = { wacc: 0.09, terminalGrowth: 0.025, gBear: 0.02, gBase: 0.06, gBull: 0.1 }
const noop = () => {}

function payload(currency: string | null, scale = 1, symbol = 'X'): QuantLabPayload {
  const closes = Array.from({ length: 320 }, (_, i) => scale * (102 + i * 0.2 + Math.sin(i * 0.7)))
  const dates = closes.map((_, i) => new Date(Date.UTC(2024, 0, 1) + i * 86400_000).toISOString().slice(0, 10))
  const ohlc = closes.map((c) => ({ open: c, high: c * 1.01, low: c * 0.99, close: c }))
  return buildFundamentalsPayload(symbol, {
    summaryProfile: { sector: 'Technology', industry: 'Software' },
    financialData: { freeCashflow: 8e9 * scale, targetMeanPrice: 180 * scale, financialCurrency: currency ?? undefined },
    defaultKeyStatistics: { sharesOutstanding: 1e9, impliedSharesOutstanding: 1e9, forwardEps: 8 * scale, forwardPE: 20 },
  }, closes, dates, ohlc, [], [], 163.25 * scale, Q, currency, { running: false, endsWithNewYork: true }, { quoteType: 'EQUITY', marketCap: 1e11, forwardPE: 20 }) as unknown as QuantLabPayload
}

const tabs = {
  Summary: (data: QuantLabPayload) => <SummaryTab data={data} summaryOpen={false} setSummaryOpen={noop} />,
  Technicals: (data: QuantLabPayload) => (
    <TechnicalsTab data={data} adv={null} advLoading={false} kellyP={0.5} setKellyP={noop} kellyWin={1} setKellyWin={noop} kellyLoss={1} setKellyLoss={noop} />
  ),
  Valuation: (data: QuantLabPayload) => (
    <ValuationTab data={data} wacc={0.09} setWacc={noop} tg={0.025} setTg={noop} gBear={0} setGBear={noop} gBase={0} setGBase={noop} gBull={0} setGBull={noop} buildQuery={() => ''} fetchPayload={async () => {}} />
  ),
}
const text = (tab: keyof typeof tabs, data: QuantLabPayload) => renderToStaticMarkup(tabs[tab](data)).replace(/<[^>]*title="([^"]*)"[^>]*>/g, ' $1 ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')

/** The words in front of each price. */
const PRICES: Array<[keyof typeof tabs, string]> = [
  ...['Price', 'Analyst target', 'Buy ceiling', 'Fair mid', 'Spot', 'Sell floor', 'Rail span', 'for this model): ≤'].map((w) => ['Summary', w] as ['Summary', string]),
  ...['SMA20', 'SMA50', 'SMA200', '200DMA:', '2 ATR below:', '2 ATR above:', 'High:', 'Low:', '38.2%:', '50%:', '61.8%:', ' P', 'R1', 'S1', 'R2', 'S2', 'R3/S3']
    .map((w) => ['Technicals', w] as ['Technicals', string]),
  ...['DCF base anchor', 'Analyst mean target', 'heuristic'].map((w) => ['Valuation', w] as ['Valuation', string]),
]
const after = (words: string, page: string) => page.split(`${words} `)[1]?.match(/^[^\s–]+(?: EUR)?/)?.[0]

describe('Quant Lab prices', () => {
  it.each(PRICES)('%s, %s: dollars, euros and no known unit', (tab, words) => {
    const read = (currency: string | null) => after(words, text(tab, payload(currency)))
    expect(read('USD')).toMatch(/^\$[\d,]+\.\d\d$/)
    expect(read('EUR')).toMatch(/^[\d,]+\.\d\d EUR$/)
    expect(read(null)).toMatch(/^[\d,]+\.\d\d$/)
  })
  it.each(Object.keys(tabs) as Array<keyof typeof tabs>)('no dollar sign is left on the %s tab of a share in euros', (tab) => {
    expect(text(tab, payload('EUR'))).not.toContain('$')
  })
  it.each(PRICES)('%s, %s: a price of 0.0000016 shows four figures', (tab, words) => {
    const shown = after(words, text(tab, payload('USD', 1e-8))) ?? ''
    expect(shown.replace(/^\$0\.0+/, '')).toMatch(/^[1-9]\d{3}$/)
  })
  it.each(PRICES)('%s, %s: a currency pair near 1.63 shows four decimals', (tab, words) => {
    expect(after(words, text(tab, payload('USD', 0.01, 'AAABBB=X')))).toMatch(/^\$\d\.\d{4}$/)
  })
  // Q-301: it showed the histogram, which is the line less the signal, so a line above its signal could read as below it.
  it('MACD is the line that its signal belongs to', () => {
    const data = payload('USD')
    const { line, signal, histogram } = data.technicals!.macd
    expect(new Set([line, signal, histogram].map((v) => v!.toFixed(3))).size).toBe(3)
    expect(text('Technicals', data)).toContain(` MACD ${line!.toFixed(3)} MACD sig ${signal!.toFixed(3)} `)
  })
  // Q-306: 4.04 stood there from 28 returns, as sure as any other figure.
  it('a Sharpe ratio has its standard error and its number of returns; without a sample there is the reason', () => {
    const data = payload('USD')
    const t = (technicals: Partial<QuantLabPayload['technicals']>) => text('Technicals', { ...data, technicals: { ...data.technicals, ...technicals } as QuantLabPayload['technicals'] })
    const shown = t({ sharpe: 0.62, sharpeStandardError: 0.68, sortino: 1.13, returnDays: 548 })
    expect(shown).toContain(' Sharpe (ann.): 0.62 ± 0.68 Sortino (ann.): 1.13 ')
    expect(shown).toContain(' From 548 daily returns. Dividends and fund payouts are counted as far as Yahoo lists them. ± is one standard error.')
    const none = t({ sharpe: null, sharpeStandardError: null, sortino: null, ratiosUnavailable: 'No Sharpe or Sortino ratio: too few.', returnDays: 28 })
    expect(none).toContain(' Sharpe (ann.): — Sortino (ann.): — ')
    expect(none).toContain(' No Sharpe or Sortino ratio: too few. From 28 daily returns.')
    expect(none).not.toContain('standard error')
    expect(shown).not.toContain('No Sharpe')
  })
  it('MACD and ATR of a currency pair show five', () => {
    const t = text('Technicals', payload('USD', 0.01, 'AAABBB=X'))
    for (const name of ['MACD', 'MACD sig', 'ATR(14)']) expect(t).toMatch(new RegExp(`${name.replace(/[()]/g, '\\$&')} -?\\d\\.\\d{5} `))
  })
  it('MACD and ATR of a tiny price are not zero', () => {
    const t = text('Technicals', payload('USD', 1e-8))
    expect(t).not.toMatch(/(MACD|MACD sig|ATR\(14\)) \$?-?0\.0+ /)
  })
  it('the three scenarios of the valuation table', () => {
    const cells = (currency: string | null) => text('Valuation', payload(currency)).match(/\d+\.\d% \S+(?: EUR)? \d+%/g) ?? []
    expect(cells('EUR')).toHaveLength(3)
    for (const cell of cells('EUR')) expect(cell).toMatch(/ [\d,]+\.\d\d EUR \d+%$/)
    for (const cell of cells('USD')) expect(cell).toMatch(/ \$[\d,]+\.\d\d \d+%$/)
  })
  it('the Bloomberg line uses the same unit', () => {
    const data = { ...payload('EUR'), priceSources: { display: 170, yahoo: 163.25, bloomberg: 170 } } as QuantLabPayload
    expect(text('Summary', data)).toMatch(/Bloomberg spot 170\.00 EUR \(Yahoo ref: 163\.25 EUR\)/)
  })
  it('the price rail: its two ends and the tooltip of each line', () => {
    const html = renderToStaticMarkup(tabs.Summary(payload('EUR')))
    expect(html.match(/<span>[\d,.]+ EUR<\/span>/g)).toHaveLength(2)
    expect(html.match(/title="[^"]*"/g)).toEqual(['Fair', 'Buy zone ceiling', 'Sell zone floor', 'Spot'].map((name) => expect.stringMatching(new RegExp(`^title="${name} [\\d,.]+ EUR"$`))))
  })
  it('enterprise value names its currency', () => {
    const data = payload('EUR')
    expect(text('Summary', { ...data, market: { ...data.market, enterpriseValue: 7e9 } })).toContain('EV (raw, EUR) 7.00B')
    expect(text('Summary', data)).toContain('EV (raw) —')
  })
})
