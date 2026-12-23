/**
 * Q-206 — Yahoo's quote gives the dividend yield in percent (2.5), the Quant Lab
 * prints a fraction as percent. The page said 250.00%. Every number is invented.
 */
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { buildFundamentalsPayload } from '@/lib/quant/buildFundamentalsPayload'
import { TechnicalsTab } from '@/components/stock/quantlab/tabs/TechnicalsTab'
import type { QuantLabPayload } from '@/components/stock/quantlab/types'

const { quoteMock } = vi.hoisted(() => ({ quoteMock: vi.fn() }))
const bars = Array.from({ length: 300 }, (_, i) => {
  const close = 100 + i + Math.sin(i) * 3
  return { date: new Date(Date.UTC(2026, 0, 1) + i * 86_400_000), open: close, high: close + 1, low: close - 1, close, volume: 1000 }
})
vi.mock('yahoo-finance2', () => ({ default: class { quote = quoteMock; chart = async () => ({ quotes: bars, meta: {} }) } }))

const noop = () => {}

it.each([[2.5, '2.50%'], [0, '0.00%'], [undefined, '—']])('Yahoo\'s %s is printed as %s', async (dividendYield, printed) => {
  quoteMock.mockResolvedValue({ symbol: 'X', dividendYield })
  const { GET } = await import('@/app/api/analytics/[ticker]/route')
  const res = await GET(new Request('http://localhost/api/analytics/X'), { params: Promise.resolve({ ticker: 'X' }) })
  const adv = await res.json()

  const closes = bars.map((b) => b.close)
  const dates = bars.map((b) => b.date.toISOString().slice(0, 10))
  const data = buildFundamentalsPayload('X', {}, closes, dates, bars, closes, dates, 150, { wacc: 0.09, terminalGrowth: 0.025, gBear: 0.02, gBase: 0.06, gBull: 0.1 }) as unknown as QuantLabPayload
  const html = renderToStaticMarkup(<TechnicalsTab data={data} adv={adv} advLoading={false} kellyP={0.5} setKellyP={noop} kellyWin={1} setKellyWin={noop} kellyLoss={1} setKellyLoss={noop} />)
  expect(html).toContain(`Div. yield: ${printed}`)
})
