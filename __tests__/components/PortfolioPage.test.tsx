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
    expect(html).toContain('60-trading-day time exit')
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
  it('refuses a real-looking but impossible date: 2025-02-30', () => {
    const res = parsePortfolioResults({ ...GOOD, protocol: { oosBoundary: '2025-02-30' } })
    expect(res.ok).toBe(false)
    if (!res.ok) expect(res.reason).toMatch(/oosBoundary/)
  })
  it('accepts a leap day: 2024-02-29', () => {
    expect(parsePortfolioResults({ ...GOOD, protocol: { oosBoundary: '2024-02-29' } }).ok).toBe(true)
  })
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

describe('prior-use sentence is only shown for the run whose prior use is recorded (R11)', () => {
  const REVIEW = 'This results file differs from the run whose prior use is recorded (T-0003, T-0009); it needs review before it is shown.'
  const render = (over: Record<string, unknown>) =>
    renderToStaticMarkup(<OosValidationCard result={parsePortfolioResults({ ...GOOD, ...over })} />)
  it('refuses maxHoldDays 40 with the review reason, no T-000x provenance claim, no numbers', () => {
    const out = render({
      selectedConfig: { exitConfig: { maxHoldDays: 40 }, portfolioOverrides: {} },
      protocol: { oosBoundary: '2026-03-01' },
    })
    expect(out).toContain(REVIEW)
    expect(out).toContain('—')
    expect(out).not.toMatch(/40-(trading-)?day|trades from|had already been chosen/)
  })
  it('refuses a different boundary even with hold 60', () => {
    expect(render({ protocol: { oosBoundary: '2026-03-01' } })).toContain(REVIEW)
  })
  it('renders the literal 60-trading-day sentence for the recorded run', () => {
    const out = render({})
    expect(out).not.toContain(REVIEW)
    expect(out).toContain('The 60-trading-day hold had already been chosen on this same 2025–2026 data')
  })
})

describe('"no trial-registry entry" cannot go stale silently (R11)', () => {
  it('TRIAL_REGISTRY.jsonl has no portfolio-backtest row', () => {
    const rows = readFileSync(join(__dirname, '../../.quantlab/TRIAL_REGISTRY.jsonl'), 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l) as { script?: string | null; experiment?: string })
    expect(rows.length).toBeGreaterThan(5)
    const hits = rows.filter((r) => /portfolio[:-]backtest|label-?matched/i.test(`${r.script ?? ''} ${r.experiment ?? ''}`))
    expect(hits).toEqual([])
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
