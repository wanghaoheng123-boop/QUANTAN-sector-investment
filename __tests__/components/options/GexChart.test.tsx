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
import { describe, it, expect } from 'vitest'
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
