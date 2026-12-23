/**
 * Q-203 — the Technicals tab says why a stock has no beta or correlation to SPY.
 * The payload comes from the real builder; every price is invented.
 */
import { expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { buildFundamentalsPayload } from '@/lib/quant/buildFundamentalsPayload'
import { TechnicalsTab } from '@/components/stock/quantlab/tabs/TechnicalsTab'
import type { QuantLabPayload } from '@/components/stock/quantlab/types'

const closes = Array.from({ length: 320 }, (_, i) => 100 + i + Math.sin(i) * 3)
const dates = closes.map((_, i) => new Date(Date.UTC(2024, 0, 1) + i * 86_400_000).toISOString().slice(0, 10))
const ohlc = closes.map((c) => ({ open: c, high: c + 1, low: c - 1, close: c }))
const Q = { wacc: 0.09, terminalGrowth: 0.025, gBear: 0.02, gBase: 0.06, gBull: 0.1 }
const noop = () => {}

function html(endsWithNewYork: boolean) {
  const data = buildFundamentalsPayload('X', {}, closes, dates, ohlc, closes, dates, 150, Q, undefined, { running: false, endsWithNewYork }) as unknown as QuantLabPayload
  return renderToStaticMarkup(<TechnicalsTab data={data} adv={null} advLoading={false} kellyP={0.5} setKellyP={noop} kellyWin={1} setKellyWin={noop} kellyLoss={1} setKellyLoss={noop} />)
}

it('a dash comes with its reason', () => {
  expect(html(false)).toMatch(/ρ \(log ret, ~6m\): —/)
  expect(html(false)).toMatch(/closes at another time/)
})

it('a number comes without one', () => {
  expect(html(true)).toMatch(/ρ \(log ret, ~6m\): 1\.00/)
  expect(html(true)).not.toMatch(/closes at another time/)
})
