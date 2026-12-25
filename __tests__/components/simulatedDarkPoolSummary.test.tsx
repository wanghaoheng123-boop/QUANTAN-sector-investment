// @vitest-environment jsdom
/**
 * Q-232 — invented dark-pool figures never stand on a page without saying so.
 *
 * The sector page labelled its two tiles; the stock page showed the same tiles on
 * its first tab without a word, beside "All data from Yahoo Finance".
 */
import { render, screen } from '@testing-library/react'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import SimulatedDarkPoolSummary from '@/components/SimulatedDarkPoolSummary'
import { generateDarkPoolPrints } from '@/lib/mockData'
import type { DarkPoolPrint } from '@/lib/sectors'
import { markSynthetic } from '@/lib/synthetic'

const print = (size: number, sentiment: DarkPoolPrint['sentiment']): DarkPoolPrint =>
  ({ ...generateDarkPoolPrints('TEST').value[0], size, sentiment })

describe('the dark-pool tiles', () => {
  it('say that they are simulated, above the figures', () => {
    const { container } = render(
      <SimulatedDarkPoolSummary
        prints={markSynthetic([print(1_000_000, 'BULLISH'), print(500_000, 'BEARISH'), print(700_000, 'BULLISH')])}
      />,
    )
    expect(container.textContent).toBe(
      'Dark Pool SummaryIllustrative: simulated prints, not market data.Total Block Vol2.2MSimulated prints tagged BULLISH (random)2/3',
    )
    expect(screen.getByRole('heading', { name: 'Dark Pool Summary' })).toBeTruthy()
    // A random tag gets no green or red.
    expect(container.innerHTML).not.toMatch(/green|red-|emerald/)
  })

  it('are left out when there are no prints', () => {
    expect(render(<SimulatedDarkPoolSummary prints={markSynthetic([])} />).container.innerHTML).toBe('')
  })
})

describe('invented data in the app', () => {
  const files = execFileSync('git', ['ls-files', 'app', 'components', 'hooks'], { encoding: 'utf8' })
    .split('\n').filter((f) => /\.tsx?$/.test(f))
  const code = (f: string) => readFileSync(f, 'utf8')

  it('is opened only by components that carry the label themselves, never by a page', () => {
    const opened = files.filter((f) => code(f).includes('unwrapSynthetic(')).sort()
    expect(opened).toEqual(['components/DarkPoolPanel.tsx', 'components/SimulatedDarkPoolSummary.tsx'])
    for (const f of opened) expect(code(f), f).toMatch(/Illustrative/)
  })

  it('no page that shows it says that all its data are real', () => {
    const pages = files.filter((f) => code(f).includes('generateDarkPoolPrints'))
    expect(pages.length).toBeGreaterThan(1)
    for (const f of pages) expect(code(f), f).not.toMatch(/All data from|Real-Time Data Feed/i)
    // Where a page names its sources, the prints are named as simulated.
    for (const f of pages.filter((p) => p.startsWith('app/'))) expect(code(f), f).toMatch(/ are simulated( for illustration|\.)/)
  })
})
