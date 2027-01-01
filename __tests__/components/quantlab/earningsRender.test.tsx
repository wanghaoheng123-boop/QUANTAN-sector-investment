import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { buildFundamentalsPayload } from '@/lib/quant/buildFundamentalsPayload'
import { SummaryTab } from '@/components/stock/quantlab/tabs/SummaryTab'
import type { QuantLabPayload } from '@/components/stock/quantlab/types'

/** From Yahoo's answer to the page: the box showed the quarter of a year ago as the last one, and never a date. Invented figures. */
function text(isEarningsDateEstimate: boolean) {
  const closes = Array.from({ length: 320 }, (_, i) => 100 + Math.sin(i))
  const dates = closes.map((_, i) => new Date(Date.UTC(2024, 0, 1 + i)).toISOString().slice(0, 10))
  const quarter = (day: string, epsActual: number) => ({ quarter: new Date(day), epsActual, epsEstimate: 1 })
  const payload = buildFundamentalsPayload('X', {
    calendarEvents: { earnings: { earningsDate: [new Date('2999-01-28T21:00:00Z')], isEarningsDateEstimate } },
    earningsHistory: { history: [quarter('2025-12-31', 0.5), quarter('2026-09-30', 1.3)] },
  }, closes, dates, closes.map((c) => ({ open: c, high: c + 1, low: c - 1, close: c })), closes, dates, 100,
  { wacc: 0.09, terminalGrowth: 0.025, gBear: 0.02, gBase: 0.06, gBull: 0.1 }) as unknown as QuantLabPayload
  return renderToStaticMarkup(<SummaryTab data={payload} summaryOpen={false} setSummaryOpen={() => {}} />).replace(/<[^>]*>/g, '')
}

describe('the earnings box of the Summary tab', () => {
  it('shows the newest reported quarter and the next date, and says when Yahoo estimates that date', () => {
    expect(text(true)).toMatch(/Next earnings2999-01-28 \(estimate\)Last quarter \(ended\)2026-09-30EPS act \/ est1\.30 \/ 1\.00Surprise %\+30\.0%/)
    expect(text(false)).toContain('Next earnings2999-01-28Last quarter')
  })
})
