// @vitest-environment jsdom
/**
 * Q-173 — /portfolio renders only the out-of-sample block, parses the results
 * file with zod, and names a schema mismatch instead of printing a stale hint.
 */
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import { join } from 'path'
import { renderToStaticMarkup } from 'react-dom/server'
import PortfolioPage from '@/app/portfolio/page'
import FactorAttributionPage from '@/app/portfolio/factor-attribution/page'
import ScenariosPage from '@/app/risk/scenarios/page'
import { parsePortfolioResults } from '@/lib/backtest/portfolioResults'
import { OosValidationCard } from '@/components/portfolio/OosValidationCard'

const committed = JSON.parse(
  readFileSync(join(__dirname, '../../scripts/portfolio-backtest-results.json'), 'utf8'),
) as { oosValidation: { totalTrades: number }; isRanking: unknown[] }

describe('PortfolioPage against the committed results file', () => {
  const html = renderToStaticMarkup(<PortfolioPage />)
  it('no stale "Run npm run portfolio:backtest" hint', () => {
    expect(html).not.toContain('portfolio:backtest')
  })
  it('never renders an in-sample best config', () => {
    expect(html).not.toContain('Best config')
    expect(html).not.toContain('labelMatched_H60_shippedDefault')
  })
  it('shows the OOS trade count, the trial count and the window', () => {
    expect(html).toContain(`${committed.oosValidation.totalTrades} trades`)
    expect(html).toContain(`${committed.isRanking.length} configurations`)
    expect(html).toContain('2025-01-01')
  })
  it('carries the no-skill-claim sentence', () => {
    expect(html).toContain('No claim of skill is supported')
  })
})

describe('parsePortfolioResults', () => {
  it('rejects the old shape (ranking/computedAt) with a named reason', () => {
    const r = parsePortfolioResults({ computedAt: 'x', ranking: [] })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.reason).toMatch(/oosValidation/)
  })
  it('rejects non-objects and non-finite Sharpe', () => {
    expect(parsePortfolioResults(null).ok).toBe(false)
    expect(
      parsePortfolioResults({
        oosValidation: { totalTrades: 3, sharpeRatio: 'x' },
        protocol: { oosBoundary: '2025-01-01' },
      }).ok,
    ).toBe(false)
  })
  it('renders a named reason, not a number, for a schema mismatch', () => {
    const out = renderToStaticMarkup(
      <OosValidationCard result={parsePortfolioResults({ ranking: [] })} />,
    )
    expect(out).toContain('—')
    expect(out).toMatch(/schema mismatch/i)
    expect(out).toContain('oosValidation')
  })
})

describe('no nested <main> (UX-14): the layout owns <main>', () => {
  const pages: [string, () => React.ReactElement][] = [
    ['/portfolio', () => <PortfolioPage />],
    ['/portfolio/factor-attribution', () => <FactorAttributionPage />],
    ['/risk/scenarios', () => <ScenariosPage />],
  ]
  for (const [name, el] of pages) {
    it(`${name} renders no <main>`, () => {
      expect((renderToStaticMarkup(el()).match(/<main[\s>]/g) ?? []).length).toBe(0)
    })
  }
})
