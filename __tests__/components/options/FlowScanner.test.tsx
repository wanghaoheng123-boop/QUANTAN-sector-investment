// @vitest-environment jsdom
/**
 * Q-165 (DV-1, DV-4) — the unusual-flow screen renders facts, not a side.
 *
 * Fixture: deriv-demo1 §C. Two mid-filled prints at 1.05 inside a 1.00/1.10
 * quote — a call with 3000 contracts and a put with 1000 — on a call-heavy
 * day. Pre-Q-165 the call was labelled BEARISH (not "near" the ask = sold) and
 * the overall label read BEARISH; a call with open interest 0 rendered
 * "9999.0x" from a sentinel. Yahoo options data is delayed ≥15 minutes and
 * carries no trade side, so no side can be supported at all.
 */
import { describe, it, expect } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import FlowScanner from '@/components/options/FlowScanner'
import { unusualFlow } from '@/lib/options/flow'
import type { CallOrPut } from '@/lib/options/chain'

const mk = (sym: string, strike: number, last: number, bid: number, ask: number, vol: number, oi: number | undefined): CallOrPut => ({
  contractSymbol: sym, strike, lastPrice: last, change: 0, volume: vol, openInterest: oi, bid, ask,
  contractSize: 'REGULAR', expiration: new Date(Date.UTC(2026, 10, 20)), lastTradeDate: new Date(Date.UTC(2026, 10, 13)),
  impliedVolatility: 0.3, inTheMoney: false,
})

const midFilledCallHeavy = () => unusualFlow(
  [mk('C1', 210, 1.05, 1.0, 1.1, 3000, 100), mk('C0', 215, 1.05, 1.0, 1.1, 3000, 0)],
  [mk('P1', 190, 1.05, 1.0, 1.1, 1000, 100)],
)

const html = () => renderToStaticMarkup(<FlowScanner items={midFilledCallHeavy()} />)
const text = () => html().replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')

describe('FlowScanner — no BULLISH / BEARISH anywhere', () => {
  it('the mid-filled call-heavy fixture renders no direction label', () => {
    // Red-team R2: case-insensitive — a per-row 'Bullish' / 'Bearish' passed
    // the upper-case-only pattern with every test green.
    expect(html()).not.toMatch(/bullish|bearish/i)
    expect(text()).not.toMatch(/sentiment/i)
  })

  it('the call/put column is neutral: no green/red classes on the rows', () => {
    expect(html()).not.toMatch(/emerald|red-\d/)
  })

  it('states the screen as a fact', () => {
    expect(text()).toContain('volume at least 3× open interest and at least 500 contracts')
  })

  it('still lists the contracts, with their side as a fact', () => {
    const t = text()
    expect(t).toContain('C1')
    expect(t).toContain('P1')
    expect(t).toMatch(/\bCALL\b/)
    expect(t).toMatch(/\bPUT\b/)
  })
})

describe('FlowScanner — Vol/OI when open interest is 0', () => {
  it('renders "new (OI 0)", not the 9999 sentinel', () => {
    const t = text()
    expect(t).toContain('new (OI 0)')
    expect(t).not.toContain('9999')
  })

  it('a finite ratio still renders as a multiple', () => {
    expect(text()).toContain('30.0x') // 3000 / 100
  })
})

describe('FlowScanner — missing open interest is shown as missing (red-team R1)', () => {
  const rows = () => {
    const div = document.createElement('div')
    div.innerHTML = renderToStaticMarkup(<FlowScanner items={unusualFlow(
      [mk('CZERO', 215, 1.05, 1.0, 1.1, 3000, 0), mk('CMISS', 220, 1.05, 1.0, 1.1, 900, undefined)], [],
    )} />)
    const byContract = new Map<string, string[]>()
    for (const tr of div.querySelectorAll('tbody tr')) {
      const cells = [...tr.querySelectorAll('td')].map((td) => (td.textContent ?? '').trim())
      byContract.set(cells[0], cells)
    }
    return { byContract, text: div.textContent ?? '' }
  }
  const OI = 5
  const VOL_OI = 6

  it('a row without open interest reads "n/a" / "OI n/a", not "—" / "new (OI 0)"', () => {
    const r = rows().byContract.get('CMISS')!
    expect(r[OI]).toBe('n/a')
    expect(r[VOL_OI]).toBe('OI n/a')
  })

  it('a genuine open interest of 0 reads "0" / "new (OI 0)"', () => {
    const r = rows().byContract.get('CZERO')!
    expect(r[OI]).toBe('0')
    expect(r[VOL_OI]).toBe('new (OI 0)')
  })

  it('the panel says why a row without open interest is listed', () => {
    expect(rows().text).toContain('Rows marked OI n/a came from the vendor without open interest, so the 3× test could not be applied to them.')
  })
})
