// @vitest-environment jsdom
/**
 * Q-165 (DV-3) — what the GEX panel SAYS, fed by the real `computeGex`.
 *
 * Pre-Q-165 the panel printed "Flip: $85.00" on scenario C (spot 100, dealer
 * gamma negative at spot, zero-gamma level ≈103.25), jumped from $78.16 to
 * $106.88 when a far-OTM put wing was added (A → B), never said that it
 * covers one expiry, and never stated the dealer-positioning assumption every
 * bar depends on.
 */
import { beforeEach, describe, it, expect } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import GexChart from '@/components/options/GexChart'
import { computeGex } from '@/lib/options/gex'
import { OI_A, OI_B, OI_C, OI_CALLS_ONLY, PRICING, SPOT, chain } from '../../options/gexScenarios'

type Oi = Parameters<typeof chain>[0]

function render(oi: Oi): { html: string; text: string } {
  const { calls, puts } = chain(oi)
  const html = renderToStaticMarkup(<GexChart gex={computeGex(calls, puts, SPOT, PRICING)} spot={SPOT} />)
  const text = html.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/\s+/g, ' ')
  return { html, text }
}

/** The price printed after the panel's "Flip" label. */
function displayedFlip(text: string): number | null {
  const m = text.match(/flip[^$]*\$(\d+\.\d\d)/i)
  return m ? Number(m[1]) : null
}

describe('GexChart — the "Flip" readout is the zero-gamma level', () => {
  it('scenario C shows ≈103.25, not the cumulative-sum $85.00', () => {
    const { text } = render(OI_C)
    expect(text).not.toContain('$85.00')
    const shown = displayedFlip(text)
    expect(shown).not.toBeNull()
    expect(Math.abs(shown! - 103.25)).toBeLessThan(0.5)
  })

  it('adding a far-OTM put wing (A → B) moves the displayed level by < 0.5', () => {
    const a = displayedFlip(render(OI_A).text)
    const b = displayedFlip(render(OI_B).text)
    expect(a).not.toBeNull()
    expect(b).not.toBeNull()
    expect(Math.abs(b! - a!)).toBeLessThan(0.5)
  })

  it('no crossing within ±15% → "—" with the reason, and no flip line', () => {
    const { html, text } = render(OI_CALLS_ONLY)
    expect(text).toMatch(/flip[^$]*—/i)
    expect(text).toContain('no crossing within ±15%')
    expect(html).not.toContain('stroke-dasharray')
  })
})

describe('GexChart — the chart is never wider than its box (Q-278)', () => {
  // On a phone the longest bar and its figure were out of sight, 106 px at 320 px.
  const strikeGex = [[90, -200e6], [100, 100e6], [110, -50e6], [120, 50e6], [130, 10e6]].map(([strike, gex]) => ({ strike, gex }))
  let svg: Element
  beforeEach(() => {
    const { calls, puts } = chain(OI_C)
    const html = renderToStaticMarkup(<GexChart gex={{ ...computeGex(calls, puts, SPOT, PRICING), strikeGex, zeroGammaLevel: 105, zeroGammaReason: null } as Parameters<typeof GexChart>[0]['gex']} spot={SPOT} />)
    svg = new DOMParser().parseFromString(html, 'text/html').querySelector('svg[role="img"]')!
  })
  const read = (selector: string, ...names: string[]) => [...svg.querySelectorAll(selector)].map((e) => [e.textContent, ...names.map((name) => e.getAttribute(name))].filter((v) => v !== ''))
  /** The axis stands at 180 of 440. */
  const AXIS = '40.909%'

  it('is as wide as its box, up to the 440 px of before, and its rows can be scrolled to', () => {
    expect([svg.getAttribute('width'), svg.getAttribute('style')]).toEqual(['100%', 'max-width:440px'])
    expect([...svg.parentElement!.classList]).toEqual(['overflow-y-auto', 'max-h-96'])
  })

  it('draws a negative bar to the left of the axis and a positive one to the right, in proportion', () => {
    expect(read('rect', 'x', 'width', 'y')).toEqual([
      ['0.000%', AXIS, '0'], [AXIS, '20.455%', '20'], ['30.682%', '10.227%', '40'], [AXIS, '10.227%', '60'], [AXIS, '2.045%', '80'],
    ])
    expect(read('line', 'x1', 'x2')[0]).toEqual([AXIS, AXIS])
  })

  it('draws the zero-gamma level across the chart, between the strikes beside it', () => {
    expect(read('line', 'x1', 'x2', 'y1', 'y2')[1]).toEqual(['0%', '100%', '30', '30'])
  })

  it('writes each strike before the axis', () => {
    expect(read('text[font-size="10"]', 'x', 'dx', 'text-anchor')).toEqual([90, 100, 110, 120, 130].map((strike) => [String(strike), AXIS, '-4', 'end']))
    // Under a red bar the grey strike could hardly be read.
    for (const strike of svg.querySelectorAll('text[font-size="10"]')) {
      expect(strike.previousElementSibling!.tagName).toBe('rect')
      expect([strike.getAttribute('paint-order'), strike.getAttribute('stroke')]).toEqual(['stroke', '#0f172a'])
    }
  })

  it('writes a figure into its own bar, and only where it does not stand over the strike', () => {
    // A bar of −50M has room for its figure, but not for the strike as well; one of 50M has none on a phone.
    expect(read('text[font-size="9"]', 'x', 'dx', 'text-anchor', 'class')).toEqual([
      ['−200.0M', '0.000%', '3', 'start', null], ['+100.0M', '61.364%', '-3', 'end', null], ['+50.0M', '51.136%', '-3', 'end', 'hidden sm:block'],
    ])
  })
})

describe('GexChart — scope and assumption are on the panel', () => {
  it('states that it covers one expiry', () => {
    expect(render(OI_C).text).toContain('expiry chosen above only')
  })

  // Red-team R3: an exact match of the rendered paragraph, not toContain of a
  // fragment — an appended sentence ("Sell puts below it.") must fail here.
  // The assumption reads "net sellers of calls and net buyers of puts" (the
  // gex glossary entry's wording): the first draft's "net sell calls and buy
  // puts" trips the shared decider's conjunction rule ("… and buy …").
  it('the panel paragraph is exactly the scope, assumption, units and definition', () => {
    const div = document.createElement('div')
    const { calls, puts } = chain(OI_C)
    div.innerHTML = renderToStaticMarkup(<GexChart gex={computeGex(calls, puts, SPOT, PRICING)} spot={SPOT} />)
    const paras = [...div.querySelectorAll('p')].map((p) => (p.textContent ?? '').replace(/\s+/g, ' ').trim())
    expect(paras).toEqual([
      'GEX for the expiry chosen above only. It assumes customers are net sellers of calls and net buyers of puts, ' +
      'so dealers are long calls and short puts; open interest as of the vendor\'s last update. ' +
      'Values are dollars of underlying delta per 1% move. The zero-gamma flip is the spot, within ±15% of ' +
      'today\'s and where at least 95% of the exposure is measured, at which this modelled gamma, recomputed at that spot with each contract\'s implied volatility ' +
      'and open interest held fixed, changes sign; where there are several, the nearest is shown.',
    ])
  })

  it('the legend makes no stabilising / amplifying prediction', () => {
    const { text } = render(OI_C)
    expect(text).not.toMatch(/stabilis|amplif/i)
  })
})
