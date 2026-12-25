/**
 * Q-208 — a share quoted in euros is compared with SPY in dollars, and the change of the
 * exchange rate is in neither figure. The page has to say so. Every price is invented.
 */
import { describe, expect, it } from 'vitest'
import { currencyGap } from '@/lib/quant/relativeStrength'
import { buildFundamentalsPayload } from '@/lib/quant/buildFundamentalsPayload'

describe('currencyGap', () => {
  it.each(['USD', 'USX'])('%s needs no note', (currency) => expect(currencyGap(currency)).toBeNull())
  it.each([['EUR', 'EUR'], ['GBp', 'GBP'], ['ILA', 'ILS']])('%s is named %s', (currency, name) => {
    expect(currencyGap(currency)).toBe(`Quoted in ${name}, SPY in US dollars; the change of the exchange rate is left out.`)
  })
  it.each([null, undefined, ''])('an unknown currency (%s) is not taken for dollars', (currency) => {
    expect(currencyGap(currency)).toMatch(/^Yahoo did not say which currency/)
  })
})

describe('buildFundamentalsPayload', () => {
  const dates = Array.from({ length: 80 }, (_, i) => new Date(Date.UTC(2026, 0, 1) + i * 86_400_000).toISOString().slice(0, 10))
  const own = dates.map((_, i) => 100 + i)
  const ohlc = own.map((c) => ({ open: c, high: c + 1, low: c - 1, close: c }))
  const build = (currency: string | null, days = 80) => buildFundamentalsPayload('X', {}, own.slice(-days), dates.slice(-days), ohlc.slice(-days),
    dates.map(() => 50), dates, 179, { wacc: 0.09, terminalGrowth: 0.025, gBear: 0.02, gBase: 0.06, gBull: 0.1 }, currency)
  const pillar = (p: ReturnType<typeof build>) => p.researchScore.pillars.find((x) => x.name.startsWith('Relative strength'))!.detail

  it('names the currency beside the figures and in the score that uses one of them', () => {
    const p = build('EUR')
    expect(p.relative.currencyNote).toBe(currencyGap('EUR'))
    expect(pillar(p)).toMatch(/^Higher return than SPY in window \(\+\d+\.\d%\)\. Quoted in EUR,/)
  })
  it('says nothing for dollars', () => {
    expect(build('USD').relative.currencyNote).toBeNull()
    expect(pillar(build('USD'))).toMatch(/%\)\.$/)
  })
  it('says nothing where there is no figure to explain', () => {
    expect(build('EUR', 20).relative).toMatchObject({ excessReturn20dVsSpy: null, currencyNote: null })
    expect(pillar(build('EUR', 20))).toBe('Insufficient overlap with SPY — not scored.')
  })
})
