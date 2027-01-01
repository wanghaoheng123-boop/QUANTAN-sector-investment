// @vitest-environment jsdom
/** Q-198 — the header's pill says whose hours it shows, and the page's pill claims only what is known. */
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import MarketStatus from '@/components/MarketStatus'
import { StreamStatusPill } from '@/components/QuoteHeadline'

afterEach(() => { cleanup(); vi.useRealTimers() })

it('the header pill names the US market', () => {
  vi.useFakeTimers({ now: new Date('2026-12-22T15:00:00Z') })
  render(<MarketStatus />)
  expect(screen.getByRole('status')).toHaveTextContent('US RTH')
  expect(screen.getByRole('status')).toHaveAccessibleName('US market status: Regular Trading Hours')
})

const seconds = (n: number) => new Date(Date.now() - n * 1000).toISOString()
const tokyo = (marketOpen: boolean | null, quoteTime: string | null) => ({ marketOpen, calendar: 'unknown' as const, timeZone: 'Asia/Tokyo', quoteTime })
it.each([
  ['LIVE', tokyo(true, seconds(5)), {}, /market open$/],
  ['OPEN', tokyo(true, seconds(1200)), {}, /^Market open, but we have no trade from the last 2 minutes\./],
  ['OPEN', tokyo(true, null), {}, /^Market open, but we have no trade from the last 2 minutes\./],
  ['CLOSED', tokyo(false, seconds(5)), {}, /market closed/],
  ['HOURS UNKNOWN', tokyo(null, seconds(5)), {}, /^The data does not say whether this market is open$/],
  ['RECONNECT', tokyo(true, seconds(5)), { connected: false }, /^Reconnecting/],
  ['DEGRADED', tokyo(true, seconds(5)), { error: 'no answer' }, /^Stream degraded: no answer$/],
])('the page pill reads %s', (label, quote, over, title) => {
  render(<StreamStatusPill quote={quote} connected supported error={null} {...over} />)
  expect(screen.getByRole('status')).toHaveTextContent(label)
  expect(screen.getByRole('status').getAttribute('title')).toMatch(title)
})
