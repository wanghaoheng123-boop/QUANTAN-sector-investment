/**
 * Q-086 accountant S8 — the DCF refusal is RENDERED, not just computed.
 *
 * `data-testid="dcf-not-applicable"` had no reader anywhere, so the refusal's
 * display path was untested ("tagged code is not a fixed effect"). These
 * render the Valuation and Summary tabs from a payload built by the real
 * `buildFundamentalsPayload`, so the path from builder to screen is the one
 * under test. B5: a refused name must not show buy/sell zones on Summary.
 */
import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { buildFundamentalsPayload } from '@/lib/quant/buildFundamentalsPayload'
import { ValuationTab } from '@/components/stock/quantlab/tabs/ValuationTab'
import { SummaryTab } from '@/components/stock/quantlab/tabs/SummaryTab'
import type { QuantLabPayload } from '@/components/stock/quantlab/types'

const Q = { wacc: 0.09, terminalGrowth: 0.025, gBear: 0.02, gBase: 0.06, gBull: 0.1 }

function series(n: number) {
  const closes: number[] = []
  const dates: string[] = []
  let level = 100
  for (let i = 0; i < n; i++) {
    level *= 1 + 0.0015 + Math.sin(i * 0.7) * 0.004
    closes.push(level)
    dates.push(new Date(Date.UTC(2024, 0, 1) + i * 86400_000).toISOString().slice(0, 10))
  }
  return { closes, dates, ohlc: closes.map((c) => ({ open: c, high: c + 0.4, low: c - 0.4, close: c })) }
}

function payload(sector: string, industry: string, q = Q, cash = {}): QuantLabPayload {
  const { closes, dates, ohlc } = series(320)
  return buildFundamentalsPayload('X', {
    summaryProfile: { longName: 'X Corp', sector, industry },
    financialData: { freeCashflow: 8e9, targetMeanPrice: 180, ...cash },
    defaultKeyStatistics: { sharesOutstanding: 1e9, impliedSharesOutstanding: 1e9, forwardEps: 8, forwardPE: 20 },
  }, closes, dates, ohlc, closes, dates, 150, q, undefined, undefined, { quoteType: 'EQUITY', marketCap: 1e11, forwardPE: 20 }) as unknown as QuantLabPayload
}

const noop = () => {}
const valuation = (data: QuantLabPayload, bear = 0.02) => renderToStaticMarkup(
  <ValuationTab data={data} wacc={0.09} setWacc={noop} tg={0.025} setTg={noop} gBear={bear} setGBear={noop}
    gBase={0.06} setGBase={noop} gBull={0.1} setGBull={noop} buildQuery={() => ''} fetchPayload={async () => {}} />,
)
const summary = (data: QuantLabPayload) => renderToStaticMarkup(<SummaryTab data={data} summaryOpen={false} setSummaryOpen={noop} />)

it('a falling cash flow has a minus sign, not a hyphen (Q-226)', () => {
  expect(valuation(payload('Technology', 'Software'), -0.05)).toContain('−5.0%')
})

// Q-274: every company got the same multiple of its cash flow, and the page did not say so.
describe('what the settings alone decide', () => {
  const effect = (q = Q, industry = 'Software', sector = 'Technology') =>
    /data-testid="dcf-effect"[^>]*>(.*?)<\/p>/.exec(valuation(payload(sector, industry, q)))?.[1].replace(/<[^>]+>/g, '') ?? null

  it('the page says the growth, the years, the multiple and what one point of the rate changes', () => {
    expect(effect()).toBe('Base case: cash flow growth of 6.0% a year for 5 years and 2.5% a year after that, discounted at 9.0% a year. '
      + 'With these settings every company that gets a value is valued at 18.3 times the free cash flow named below, so any company priced above that comes out below its price. '
      + 'A discount rate one percentage point higher makes the value 14% lower; one point lower makes it 18% higher. '
      + 'A gap to the price can come from the settings, the cash flow or this simple model; it is no evidence that the price is wrong.')
  })

  it('it follows the settings of the calculation, not the sliders', () => {
    expect(effect({ ...Q, terminalGrowth: 0.03, gBase: 0.05 })).toMatch(/of 5\.0% a year for 5 years and 3\.0% .* 18\.7 times .* 14% lower; one point lower makes it 20% higher/)
  })

  it('says when a lower rate is too close to the growth after year five', () => {
    expect(effect({ ...Q, wacc: 0.05 })).toMatch(/discounted at 5\.0% .* higher makes the value 29% lower; one point lower is too close to the growth after year 5 for this model\. A gap/)
  })

  it('says nothing where there is no value', () => {
    expect(effect(Q, 'Banks - Regional', 'Financial Services')).toBeNull()
  })

  it('says that the defaults are not made for this company', () => {
    expect(valuation(payload('Technology', 'Software'))).toMatch(/The defaults for growth and discount rate are placeholders, the same for every company, not estimates for this one/)
  })
})

it('the value per share stands before the wide last column, which a narrow phone cut off, and can be scrolled to', () => {
  const html = valuation(payload('Technology', 'Software'))
  const rows = [...html.matchAll(/<tr[^>]*>(.*?)<\/tr>/g)].map(([, row]) => [...row.matchAll(/<t[hd][^>]*>(.*?)<\/t[hd]>/g)].map(([, cell]) => cell))
  expect(rows).toEqual([
    ['Scenario', 'Rate', 'Implied / sh', 'Terminal share'],
    ['Bear (higher discount rate, lower growth)', '10.5%', '96.00', '67%'],
    ['Base', '9.0%', '146.54', '75%'],
    ['Bull (lower or equal discount rate, higher growth)', '8.0%', '205.69', '79%'],
  ])
  expect(html).toMatch(/<div class="[^"]*overflow-x-auto[^"]*"><table/)
})

describe('DCF refusal reaches the screen', () => {
  it('Valuation says why there is no DCF, and shows no scenario value', () => {
    const html = valuation(payload('Financial Services', 'Banks - Regional'))
    expect(html).toContain('data-testid="dcf-not-applicable"')
    expect(html).toMatch(/No DCF: An FCF DCF does not apply to Banks - Regional: the balance sheet is the product/)
    expect(html).not.toMatch(/\$\d+\.\d{2}<\/td>/) // no implied value per share in the table
  })

  // Q-300: the page went on to describe the cash flow it had just refused.
  it.each([['above the cash from operations', { operatingCashflow: 6e9 }], ['missing', { freeCashflow: undefined }]])(
    'a cash flow that is %s is not described as the one of the model', (_, cash) => {
      const html = valuation(payload('Technology', 'Software', Q, cash))
      expect(html).toContain('data-testid="dcf-not-applicable"')
      expect(html).not.toContain('the cash flow is')
      expect(valuation(payload('Technology', 'Software'))).toContain('the cash flow is')
    })

  it('Summary draws no buy/sell zone for a refused name, and says why (B5)', () => {
    const html = summary(payload('Financial Services', 'Banks - Regional'))
    expect(html).toContain('data-testid="bands-refused"')
    expect(html).not.toMatch(/buy-zone ceiling/)
  })

  it('an admitted name renders scenarios with their rate and terminal share, and no refusal', () => {
    const v = valuation(payload('Technology', 'Software'))
    expect(v).not.toContain('dcf-not-applicable')
    expect(v).toMatch(/9\.0%/)          // base rate column
    expect(v).toMatch(/\d{2}%<\/td>/)   // terminal-value share column
    expect(v.replace(/<[^>]+>/g, '')).toMatch(/Shares are those of all classes, counted in units of the quoted one/)
    expect(summary(payload('Technology', 'Software'))).toMatch(/buy-zone ceiling/)
  })

  it('the scenario note renders when the growth inputs are out of order (re-gate M12)', () => {
    const { closes, dates, ohlc } = series(320)
    const data = buildFundamentalsPayload('X', {
      summaryProfile: { longName: 'X Corp', sector: 'Technology', industry: 'Software' },
      financialData: { freeCashflow: 8e9, targetMeanPrice: 180 },
      defaultKeyStatistics: { sharesOutstanding: 1e9, impliedSharesOutstanding: 1e9, forwardEps: 8, forwardPE: 20 },
    }, closes, dates, ohlc, closes, dates, 150, { ...Q, gBear: 0.12, gBase: 0.05, gBull: 0 }) as unknown as QuantLabPayload
    expect(valuation(data)).toMatch(/data-testid="dcf-scenario-note"[^>]*>Scenario labels are approximate: the growth inputs are not ordered/)
  })

  it('the cash-flow note hedges the vendor definition (B4) and says that the figure is often low (Q-274)', () => {
    const v = valuation(payload('Technology', 'Software'))
    expect(v.replace(/<[^>]+>/g, '')).toMatch(/Yahoo&#x27;s freeCashflow field \(often lower than the figure of the annual statement\), treated here/)
    expect(v).toMatch(/exact definition is not verified/)
    expect(v).not.toMatch(/levered free cash flow|already net of debt service/)
  })
})
