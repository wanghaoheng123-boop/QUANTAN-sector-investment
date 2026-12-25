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

async function lab(fundingRate: number, fundingIntervalHours: number | null, shown: string, nextFundingTime: string | null = null, restingFundingRate: number | null = 0.0001) {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
    fundingRate, restingFundingRate, fundingIntervalHours, nextFundingTime, openInterest: 1e10,
    longShortRatio: 1.1, longAccountPct: 0.52, shortAccountPct: 0.48, source: 'OKX', asOf: new Date(Date.now() - 300_000).toISOString(), fetchedAt: '2026-12-25T07:00:00.000Z',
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
    const cell = parent('Funding Rate (est.)')
    expect(cell).toHaveTextContent(`Funding Rate (est.)${shown}${side}`)
    const card = parent('Funding Rate (8h)')
    expect(card).toHaveTextContent(sentence)
    expect(card).toHaveTextContent('Resting rate +0.0100%')
    expect(`${cell.textContent} ${card.textContent}`).not.toMatch(/bull|bear/i)
    expect(classesOf(cell) + classesOf(card)).not.toMatch(VALENCE)
  })

  it('takes the interval from the reply', async () => {
    await lab(0.0001, 4, '+0.0100%')
    expect(parent('Funding Rate (4h)')).toHaveTextContent('+21.90% a year if it stayed the same')
  })

  it('without an interval or a resting rate names none, and gives no year', async () => {
    await lab(0.0001, null, '+0.0100%', null, null)
    expect(parent('Funding Rate (est.)')).toHaveTextContent('LONGS PAY')
    expect(parent('Funding Rate').textContent).toBe('Funding Rate+0.0100%Estimate for the next payment; it can still change sidesLongs pay shorts')
    expect(document.body.textContent).not.toContain('resting rate')
  })

  it('a rate of zero: neither side pays', async () => {
    await lab(0, 8, '0.0000%')
    expect(parent('Funding Rate (est.)')).toHaveTextContent('NO PAYMENT')
    expect(parent('Funding Rate (8h)')).toHaveTextContent('Neither side pays')
  })

  it.each([
    [60_000, /Estimate for the payment at \d{1,2}:\d\d(:\d\d)? [AP]M [^,;]+; it can still change sides/],
    // Refreshes can fail for hours, and the last answer stays on the page.
    [-1_000, /Estimate for the payment at \d{1,2}\/\d{1,2}\/\d{4}, .*, which is over/],
  ])('names the time of the payment, and says when it is over (%i ms from now)', async (ms, text) => {
    await lab(0.0001, 8, '+0.0100%', new Date(Date.now() + ms).toISOString())
    // `LocalTime` prints a dash until it is mounted.
    await waitFor(() => expect(parent('Funding Rate (8h)').textContent).toMatch(text))
  })

  it('gives the time of the oldest figure, not of the visit, and says whose ratio it is', async () => {
    const seen = new Date(Date.now() - 300_000).toLocaleTimeString('en-US').replace(/:\d\d (.M)$/, '')
    await lab(0.0001, 8, '+0.0100%')
    await waitFor(() => expect(parent('Data Source').textContent).toContain(`Oldest figure: ${seen}`))
    expect(parent('Long/Short Ratio')).toHaveTextContent('Longs: 52.0% of accounts, all BTC contracts at OKX')
  })

  it('says below what the figures are', async () => {
    await lab(0.0001, 8, '+0.0100%')
    expect(document.body.textContent).toContain('Funding is OKX\'s running estimate for its next payment, in percent per interval; early in an interval it often changes sides.')
    expect(document.body.textContent).toContain(`The exchange's formula gives the resting rate, not zero, while the contract trades, on average, close to its index.`)
  })
})
