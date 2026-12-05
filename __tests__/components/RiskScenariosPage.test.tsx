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
    expect(html).toContain('SPY $50,000')
    expect(html).toContain('AAPL $10,000')
  })
  it('does not name the historical episodes or carry developer copy', () => {
    expect(html).not.toMatch(/2008-style|COVID crash|VIX \+50%|Fed \+100/)
    expect(html).not.toContain('Phase 16')
  })
  it('formats money with currency and thousands separators', () => {
    expect(html).toMatch(/[+-−]?\$\d{1,3},\d{3}/)
  })
})
