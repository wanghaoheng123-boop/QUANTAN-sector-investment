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

const GOOD = {
  timestamp: '2026-07-16T17:32:23.549Z',
  instruments: 56,
  protocol: { oosBoundary: '2025-01-01' },
  selectedConfig: { exitConfig: { maxHoldDays: 60 }, portfolioOverrides: {} },
  oosValidation: {
    totalTrades: 58,
    sharpeRatio: 0.158,
    maxConcurrentPositions: 10,
    exitReasonBreakdown: { time_exit: 48, end_of_data: 10 },
  },
  isRanking: [{}, {}, {}],
}

describe('PortfolioPage against the committed results file', () => {
  const html = renderToStaticMarkup(<PortfolioPage />)
  it('no stale "Run npm run portfolio:backtest" hint', () => {
    expect(html).not.toContain('portfolio:backtest')
  })
  it('never renders an in-sample best config', () => {
    expect(html).not.toContain('Best config')
    expect(html).not.toContain('labelMatched_H60_shippedDefault')
  })
  it('renders no performance statistic: no Sharpe, win rate, return or drawdown', () => {
    expect(html).not.toMatch(/sharpe|win rate|drawdown|return|0\.16\b/i)
  })
  it('is headed as a hold-out that is NOT a fresh test', () => {
    expect(html).toContain('Hold-out backtest (not a fresh test)')
  })
  it('states the subject from the file and the execution model', () => {
    expect(html).toContain('60-day time exit')
    expect(html).toContain('up to 10 positions')
    expect(html).toContain('56-name present-day survivor list')
    expect(html).toContain('net of 11 bp per side')
  })
  it('states n, window, end-of-data trades and staleness', () => {
    expect(html).toContain(`${committed.oosValidation.totalTrades} trades from 2025-01-01`)
    expect(html).toContain('2026-07-16')
    expect(html).toContain('10 of the 58 trades closed at end of data')
    expect(html).toContain('not re-run since')
    expect(html).toContain('rewritten by weekly refreshes')
  })
  it('states the trial count as a lower bound with no registry entry, and prior use of the period', () => {
    expect(html).toContain(`at least ${committed.isRanking.length} configurations`)
    expect(html).toContain('no trial-registry entry')
    expect(html).toContain('T-0003')
    expect(html).toContain('T-0009')
    expect(html).toContain('not untouched')
  })
  it('closes with PBO not computed and no skill claim', () => {
    expect(html).toContain('PBO is not computed. No claim of skill is supported.')
  })
  it('has no green/success colouring on the card (M7)', () => {
    expect(html).not.toMatch(/(emerald|green|lime|teal)-\d{2,3}/)
  })
})

describe('parsePortfolioResults', () => {
  it('accepts a well-formed file and exposes no Sharpe', () => {
    const r = parsePortfolioResults(GOOD)
    expect(r.ok).toBe(true)
    if (r.ok) expect(JSON.stringify(r.oos)).not.toMatch(/sharpe/i)
  })
  it('rejects the old shape (ranking/computedAt) with a named reason', () => {
    const r = parsePortfolioResults({ computedAt: 'x', ranking: [] })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.reason).toMatch(/oosValidation/)
  })
  it('rejects null', () => {
    expect(parsePortfolioResults(null).ok).toBe(false)
  })
  const refusals: [string, unknown, RegExp][] = [
    ['oosBoundary not an ISO date', { ...GOOD, protocol: { oosBoundary: 'sometime' } }, /oosBoundary/],
    ['timestamp not a datetime', { ...GOOD, timestamp: 'yesterday' }, /timestamp/],
    ['isRanking shorter than 2', { ...GOOD, isRanking: [{}] }, /isRanking/],
    ['isRanking missing', { ...GOOD, isRanking: undefined }, /isRanking/],
    [
      'fewer than 30 OOS trades',
      { ...GOOD, oosValidation: { ...GOOD.oosValidation, totalTrades: 29 } },
      /totalTrades/,
    ],
  ]
  for (const [name, input, reason] of refusals) {
    it(`refuses: ${name}, rendering a dash and a reason`, () => {
      const res = parsePortfolioResults(input)
      expect(res.ok).toBe(false)
      const out = renderToStaticMarkup(<OosValidationCard result={res} />)
      expect(out).toContain('—')
      expect(out).toMatch(reason)
      expect(out).not.toMatch(/trades from/)
    })
  }
  it('accepts exactly 30 trades (the named minimum)', () => {
    expect(
      parsePortfolioResults({ ...GOOD, oosValidation: { ...GOOD.oosValidation, totalTrades: 30 } }).ok,
    ).toBe(true)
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
