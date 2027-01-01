/** Q-306 — a missing Sharpe or Sortino ratio has its reason, also when there are returns enough. Every figure is invented. */
import { expect, it } from 'vitest'
import { buildFundamentalsPayload } from '@/lib/quant/buildFundamentalsPayload'

const Q = { wacc: 0.09, terminalGrowth: 0.025, gBear: 0.02, gBase: 0.06, gBull: 0.1 }
const technicals = (changes: number[]) => {
  const closes = changes.reduce((c, r) => [...c, c.at(-1)! * (1 + r)], [100])
  const dates = closes.map((_, i) => new Date(Date.UTC(2024, 0, 1) + i * 86400_000).toISOString().slice(0, 10))
  return buildFundamentalsPayload('X', {}, closes, dates, closes.map((c) => ({ open: c, high: c, low: c, close: c })), [], [], 100, Q).technicals
}
const withLosses = (n: number) => technicals(Array.from({ length: 200 }, (_, i) => (i < n ? -0.001 : 0.0002 + (i % 7) * 0.0001)))

it.each([[4, false], [29, false], [30, true]])('%s days with a loss: a Sortino ratio %s', (n, shown) => {
  const t = withLosses(n)
  expect(t.sharpe).not.toBeNull()
  expect(t.sortino !== null).toBe(shown)
  expect(t.ratiosUnavailable).toBe(shown ? null : `No Sortino ratio: it needs at least 30 days with a loss, and there are ${n}.`)
})

it('a price that stands still has neither', () => {
  const t = technicals(Array.from({ length: 200 }, () => 0))
  expect([t.sharpe, t.sortino]).toEqual([null, null])
  expect(t.ratiosUnavailable).toBe('No Sharpe or Sortino ratio: every daily return is the same.')
})
