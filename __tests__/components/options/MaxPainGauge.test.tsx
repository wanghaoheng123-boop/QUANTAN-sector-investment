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
import { render } from '@testing-library/react'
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

/** Q-275: a marker further than 8% from the price stood outside the bar, where nobody saw it, or at its end, beside the wrong price. */
describe('the marker of max pain stands where the ends of the scale say', () => {
  it.each([105, 95, 107.9, 92.1, 113, 87, 160, 40, 350])('max pain of %d at a price of 100', (maxPain) => {
    const bar = render(<MaxPainGauge maxPain={maxPain} spot={100} />).container.querySelector('.overflow-hidden')!
    const [low, , high] = [...bar.nextElementSibling!.children].map((e) => Number(e.textContent!.replace(/[^\d.]/g, '')))
    const [pain, spot] = [...bar.children].map((e) => parseFloat((e as HTMLElement).style.left))
    const priceAt = (percent: number) => low + (percent / 100) * (high - low)
    expect([priceAt(pain), priceAt(spot)].map((n) => Math.round(n * 10) / 10)).toEqual([maxPain, 100])
    expect(Math.min(pain, spot, 100 - pain, 100 - spot)).toBeGreaterThan(2)
    expect(bar.textContent).toBe('') // The bar cuts off what stands above it.
  })
})
