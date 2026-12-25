// @vitest-environment jsdom
/**
 * Q-165 — the max-pain gauge states a definition, not a forecast.
 *
 * Pre-Q-165 it said "Stocks sometimes gravitate toward max pain near
 * expiration" (an untested prediction), coloured the max-pain-vs-spot gap
 * green when max pain sat above spot and red below (a directional reading),
 * and drew a red→green gradient under the gauge.
 */
import { describe, it, expect } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import MaxPainGauge from '@/components/options/MaxPainGauge'

const cases = [
  ['above spot', 105],
  ['below spot', 95],
  ['at spot', 100],
] as const

const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/\s+/g, ' ')

describe.each(cases)('MaxPainGauge — max pain %s', (_name, mp) => {
  const html = renderToStaticMarkup(<MaxPainGauge maxPain={mp} spot={100} />)

  it('makes no "gravitate" claim', () => {
    expect(text(html)).not.toMatch(/gravitat|magnet|\bpin(s|ning|ned)?\b/i)
  })

  it('applies no up/down colour anywhere in the markup', () => {
    expect(html).not.toMatch(/emerald|green|red-\d/)
  })

  it('states the definition, the scope and the open-interest timing', () => {
    const t = text(html)
    expect(t).toContain('the strike that minimises the total open-interest-weighted payout to option holders at expiry')
    expect(t).toContain('expiry chosen above only')
    expect(t).toContain("open interest as of the vendor's last update")
  })

  it('still reports the gap to spot as a plain fact', () => {
    const t = text(html)
    if (mp === 100) expect(t).toContain('At spot')
    else expect(t).toContain(`5.0% ${mp > 100 ? 'above' : 'below'} spot`)
  })
})
