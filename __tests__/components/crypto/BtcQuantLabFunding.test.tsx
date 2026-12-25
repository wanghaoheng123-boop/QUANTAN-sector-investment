// @vitest-environment jsdom
/**
 * Q-174: the lab says who pays, over which interval and what that comes to in a
 * year. It called the same rate BULLISH or BEARISH before, from two limits that
 * had no source.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import BtcQuantLab from '@/components/crypto/BtcQuantLab'

const __SYNTHETIC__CANDLES = Array.from({ length: 60 }, (_, i) => ({
  time: 1_700_000_000 + i * 86_400, open: 60_000 + i * 10, high: 60_200 + i * 10, low: 59_800 + i * 10, close: 60_050 + i * 10, volume: 1_000,
}))

const VALENCE = /green|red|orange|amber|cyan|sky|lime|emerald|rose|teal/

async function lab(fundingRate: number, fundingIntervalHours: number | null, shown: string) {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
    fundingRate, fundingIntervalHours, nextFundingTime: null, openInterest: 1e10, accountBuyRatio: null, accountSellRatio: null,
    longShortRatio: 1.1, longAccountPct: 0.52, shortAccountPct: 0.48, source: 'Bybit', fetchedAt: '2026-12-25T07:00:00.000Z',
  }))))
  render(<BtcQuantLab candles={__SYNTHETIC__CANDLES} />)
  await waitFor(() => expect(screen.getAllByText(shown)).toHaveLength(2)) // the grid cell and the Funding & OI card
}

const parent = (label: string) => screen.getByText(label).parentElement as HTMLElement

/** Every class on the element and its descendants, joined. */
const classesOf = (el: Element) => [el, ...el.querySelectorAll('*')].map((e) => e.getAttribute('class') ?? '').join(' ')

describe('BtcQuantLab: the funding rate', () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals() })

  it.each([
    [0.001, '+0.1000%', 'LONGS PAY', 'Longs pay shorts, +109.50% a year if it stayed the same'],
    [-0.001, '−0.1000%', 'SHORTS PAY', 'Shorts pay longs, −109.50% a year if it stayed the same'],
  ])('%s: who pays and the year, no direction and no colour', async (rate, shown, side, sentence) => {
    await lab(rate, 8, shown)
    const cell = parent('Funding Rate')
    expect(cell).toHaveTextContent(`Funding Rate${shown}${side}`)
    const card = parent('Funding Rate (8h)')
    expect(card).toHaveTextContent(sentence)
    expect(card).toHaveTextContent('Resting rate +0.0100%')
    expect(`${cell.textContent} ${card.textContent}`).not.toMatch(/bull|bear/i)
    expect(classesOf(cell) + classesOf(card)).not.toMatch(VALENCE)
  })

  it('takes the interval from the reply', async () => {
    await lab(0.0001, 4, '+0.0100%')
    expect(parent('Funding Rate (4h)')).toHaveTextContent('+21.90% a year if it stayed the same')
    expect(parent('Funding Rate (4h)')).toHaveTextContent('Resting rate +0.0050%')
  })

  it('without an interval names none, and gives neither a year nor a resting rate', async () => {
    await lab(0.0001, null, '+0.0100%')
    const [cell, card] = screen.getAllByText('Funding Rate').map((e) => e.parentElement as HTMLElement)
    expect(cell).toHaveTextContent('LONGS PAY')
    expect(card.textContent).toBe('Funding Rate+0.0100%Longs pay shorts')
  })

  it('says below what the figure is', async () => {
    await lab(0.0001, 8, '+0.0100%')
    expect(screen.getByText(/Funding is Bybit's estimate for its next payment, in percent per interval/)).toBeInTheDocument()
  })
})
