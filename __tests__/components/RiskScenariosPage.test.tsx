// @vitest-environment jsdom
/**
 * Q-173 — /risk/scenarios is labelled hypothetical: ILLUSTRATIVE badge, a
 * source per row, vol in points, one current-exposure line, no per-row Δ/Vega.
 */
import { describe, it, expect } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import ScenariosPage from '@/app/risk/scenarios/page'

const html = renderToStaticMarkup(<ScenariosPage />)

describe('/risk/scenarios — Q-173', () => {
  it('renders an ILLUSTRATIVE badge', () => {
    expect(html).toContain('ILLUSTRATIVE')
  })
  it('says the shocks are hypothetical, hand-set, not measured replays', () => {
    expect(html).toMatch(/hypothetical/i)
    expect(html).toMatch(/not measured replays/i)
  })
  it('has a Source column and one Hypothetical source cell per scenario row', () => {
    expect(html).toContain('>Source<')
    expect((html.match(/data-source="hypothetical"/g) ?? []).length).toBe(5)
  })
  it('has no Δ or Vega column header', () => {
    expect(html).not.toContain('<th class="px-4 py-2">Δ</th>')
    expect(html).not.toMatch(/<th[^>]*>\s*Vega\s*<\/th>/)
    expect(html).not.toMatch(/<th[^>]*>\s*Δ\s*<\/th>/)
  })
  it('labels vol shocks in points', () => {
    expect(html).toMatch(/vol \+\d+ pts/)
  })
  it('shows ONE current-exposure line with dollar delta per underlying', () => {
    expect(html).toContain('SPY $35,000')
    expect(html).toContain('AAPL $10,000')
  })
  it('does not name the historical episodes or carry developer copy', () => {
    expect(html).not.toMatch(/2008-style|COVID crash|VIX \+50%|Fed \+100/)
    expect(html).not.toContain('Phase 16')
  })
  it('pins the exact rendered P&L and P&L % for every row (M1/M2: hand-computed)', () => {
    const rows: [string, string, string][] = [
      ['Hypothetical: equity −10%, vol +25 pts', '−$2,500', '−4.17%'],
      ['Hypothetical: equity −5%, vol +8 pts', '−$1,645', '−2.74%'],
      ['Hypothetical: equity −35%, vol +80 pts', '−$4,825', '−8.04%'],
      ['Hypothetical: equity −30%, vol +100 pts', '−$3,000', '−5.00%'],
      ['Hypothetical: equity −8%, vol +60 pts', '+$320', '+0.53%'],
    ]
    for (const [label, pnl, pct] of rows) {
      const cell = (t: string, rest = '') => `<td class="[^"]*"${rest}>${t.replace(/[+$.]/g, '\\$&')}</td>`
      expect(html).toMatch(new RegExp(
        `${cell(label)}${cell('Hypothetical', ' data-source="hypothetical"')}${cell(pnl)}${cell(pct)}`,
      ))
    }
  })
  // Q-277: on a phone the "−" stood on a line of its own above "$2,500", so a loss read as a gain.
  it('never parts the sign of a result from its number', () => {
    const results = [...html.matchAll(/<td class="([^"]*)">([−+][$\d][^<]*)<\/td>/g)]
    expect(results).toHaveLength(10)
    for (const [, classes, text] of results) expect(classes.split(' '), text).toContain('whitespace-nowrap')
  })
  it('leaves the source out on a phone, heading and cells alike; each name says it there', () => {
    const source = [...html.matchAll(/<t[hd] class="([^"]*)"[^>]*>(?:Source|Hypothetical)<\/t[hd]>/g)]
    expect(source).toHaveLength(6)
    for (const [, classes] of source) expect(classes).toMatch(/^hidden sm:table-cell /)
    const names = [...html.matchAll(/<td class="([^"]*)">Hypothetical: /g)]
    expect(names).toHaveLength(5)
    for (const [, classes] of names) expect(classes).not.toContain('nowrap') // The name gives way, so that the results are in sight.
  })
  it('pins the total-vega line and states the cross-underlying vol assumption', () => {
    expect(html).toContain('total vega +$60 per vol point')
    expect(html).toMatch(/implied vols? (of every underlying )?move(s)? by the same number of points/)
  })
  it('shows one explicit option line; share lines carry no vega', () => {
    expect(html).toMatch(/1 long SPY put/)
    expect(html).toMatch(/shares carry no vega/i)
  })
  it('caption states the NAV derived from the demo shares, and the approximation limits (R12)', () => {
    expect(html).toContain('NAV is the $60,000 of shares')
    expect(html).toContain('the put&#x27;s premium is not included, so P&amp;L % is slightly overstated')
    expect(html).toMatch(/second-order \(delta, gamma, vega\) approximation with no theta/)
    expect(html).toMatch(/can differ widely from repricing the put/)
  })
  it('formats money with currency and thousands separators', () => {
    expect(html).toMatch(/[+\-−]\$\d{1,3},\d{3}/)
  })
})
