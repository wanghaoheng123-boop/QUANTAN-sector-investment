// @vitest-environment jsdom
/**
 * Q-161 (UX-1) — the shared freshness badge, rendered.
 *
 * Before this file the component was imported by NO test (diag-ux/untested.sh,
 * 2026-11-19). The classifier behind it is covered in
 * `__tests__/data/freshness.test.ts`; what was never pinned is what the badge
 * SHOWS and what it ANNOUNCES, and that is where the four UX-1 defects lived:
 *
 *   1. a 1-second age tick inside `role="status"`, so a screen reader heard
 *      "~11s ago, ~12s ago, …" for as long as the page was open;
 *   2. `stale` and `cached` with their age in aria-label/title only — design
 *      invariant I2 asks for "STALE with age", visibly;
 *   3. compact mode as an 8 px coloured dot and nothing else — colour as the
 *      sole carrier of the state;
 *   4. derived artifacts (a backtest computed 4 minutes ago) judged as quotes:
 *      pulsing "Live" after a compute, red "Stale" two minutes later, and no
 *      refresh can clear it.
 *
 * Every instant is built from a UTC timestamp. 2026-09-14 is a Monday; 15:00Z
 * is 11:00 ET, inside the US session.
 */
import { act, cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DataFreshnessIndicator } from '@/components/DataFreshnessIndicator'

const NOW = Date.parse('2026-09-14T15:00:00Z') // Mon 11:00 ET, session open
const SUNDAY = Date.parse('2026-09-13T14:00:00Z') // Sun 10:00 ET, market shut
const FRI_CLOSE = Date.parse('2026-09-11T20:00:00Z') // Fri 16:00 ET

/**
 * Text a sighted user sees: the badge with every `.sr-only` node removed.
 * Without the strip, an assertion about VISIBLE text could be satisfied by
 * the screen-reader copy, which is exactly the place the age used to hide.
 */
function visibleText(root: HTMLElement): string {
  const clone = root.cloneNode(true) as HTMLElement
  clone.querySelectorAll('.sr-only').forEach((n) => n.remove())
  return (clone.textContent ?? '').replace(/\s+/g, ' ').trim()
}

/** Every node a screen reader would treat as a live region. */
function liveRegions(root: HTMLElement): HTMLElement[] {
  return Array.from(
    root.querySelectorAll<HTMLElement>(
      '[aria-live]:not([aria-live="off"]), [role="status"], [role="alert"], [role="log"], [role="timer"]',
    ),
  )
}

/** What each live region exposes: its text and any accessible name it carries. */
function liveSnapshot(root: HTMLElement): Array<[string, string | null]> {
  return liveRegions(root).map((n) => [n.textContent ?? '', n.getAttribute('aria-label')])
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(NOW)
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('(a) the ticking age is not inside a live region', () => {
  it('a `recent` badge: 5 s of ticks leave every live region unchanged', () => {
    // 30 s old: `recent` (10–120 s). +5 s crosses no state boundary, so a
    // correct badge has nothing to announce — only the age moved.
    const { container } = render(<DataFreshnessIndicator quoteTime={NOW - 30_000} />)
    expect(visibleText(container)).toContain('30s')

    // Non-vacuous: the badge HAS a live region. An implementation that simply
    // deleted it would otherwise pass the comparison below.
    expect(liveRegions(container).length).toBeGreaterThan(0)

    const before = liveSnapshot(container)
    act(() => { vi.advanceTimersByTime(5_000) })
    // The visible age did tick, so the clock is genuinely running in this test...
    expect(visibleText(container)).toContain('35s')
    // ...and none of it reached a live region.
    expect(liveSnapshot(container)).toEqual(before)
  })

  it('POSITIVE CONTROL: a degradation (recent -> stale) IS announced, once', () => {
    const { container } = render(<DataFreshnessIndicator quoteTime={NOW - 100_000} label="Response" />)
    const live = () => liveRegions(container).map((n) => n.textContent ?? '').join(' ')
    expect(live()).not.toMatch(/stale/i)

    act(() => { vi.advanceTimersByTime(25_000) }) // 125 s: past RECENT_MAX_SEC
    expect(live()).toMatch(/stale/i)
    expect(live()).toContain('Response')

    // And the stale state's own tick does not re-announce.
    const once = liveSnapshot(container)
    act(() => { vi.advanceTimersByTime(5_000) })
    expect(liveSnapshot(container)).toEqual(once)
  })

  it('mounting already degraded announces nothing; the state is in the page, not news', () => {
    const { container } = render(<DataFreshnessIndicator cached label="chart" />)
    expect(liveRegions(container).map((n) => n.textContent).join('')).toBe('')
  })

  it('a recovery clears the announcement rather than announcing it', () => {
    const { container, rerender } = render(<DataFreshnessIndicator quoteTime={NOW - 30_000} />)
    act(() => { vi.advanceTimersByTime(100_000) }) // -> stale
    expect(liveRegions(container).map((n) => n.textContent).join('')).toMatch(/stale/i)
    rerender(<DataFreshnessIndicator quoteTime={Date.now() - 1_000} />) // fresh tick -> live
    expect(liveRegions(container).map((n) => n.textContent).join('')).toBe('')
  })

  it('a feed that loses its timestamp (live -> unknown) is announced', () => {
    // The degraded-feed case from Q-101: the vendor stamp disappears.
    const { container, rerender } = render(<DataFreshnessIndicator quoteTime={NOW - 1_000} label="desk feed" />)
    rerender(<DataFreshnessIndicator quoteTime={null} label="desk feed" />)
    expect(liveRegions(container).map((n) => n.textContent).join('')).toMatch(/unknown/i)
  })
})

describe('(b) alarm states show their age as visible text', () => {
  it('`stale` shows the age, not only the word', () => {
    const { container } = render(<DataFreshnessIndicator quoteTime={NOW - 185_000} />)
    const text = visibleText(container)
    expect(text).toMatch(/stale/i)
    expect(text).toContain('3m 05s')
  })

  it('`cached` with a known timestamp shows the age', () => {
    const { container } = render(<DataFreshnessIndicator quoteTime={NOW - 41 * 60_000} cached />)
    const text = visibleText(container)
    expect(text).toContain('Cached')
    expect(text).toContain('41m')
  })

  it('`cached` with no timestamp says Cached and invents no age', () => {
    const { container } = render(<DataFreshnessIndicator cached />)
    expect(visibleText(container)).toBe('Cached')
  })

  it('a session-skipping stale under the equity calendar shows its age too', () => {
    // Friday's close judged at Monday midday: a whole session with no tick.
    const { container } = render(<DataFreshnessIndicator quoteTime={FRI_CLOSE} calendar="us-equity" />)
    const text = visibleText(container)
    expect(text).toMatch(/stale/i)
    expect(text).toContain('67h 00m')
  })
})

describe('(c) compact mode is never colour alone', () => {
  it('compact `cached` shows the visible word "Cached"', () => {
    const { container } = render(<DataFreshnessIndicator cached compact />)
    expect(visibleText(container)).toContain('Cached')
  })

  it.each([
    ['live', { quoteTime: NOW - 1_000 }, /live/i],
    ['recent', { quoteTime: NOW - 30_000 }, /30s/],
    ['stale', { quoteTime: NOW - 600_000 }, /stale/i],
    ['delayed', { delayedMinutes: 15 }, /delayed/i],
    ['cached', { cached: true }, /cached/i],
    ['unknown', { quoteTime: null }, /—/],
  ] as const)('compact %s carries a visible word', (_kind, props, word) => {
    const { container } = render(<DataFreshnessIndicator compact {...props} />)
    expect(visibleText(container)).toMatch(word)
  })

  // Red-team BLOCK (2026-11-29): the only two badges fed a VENDOR stamp
  // (/desk, /sector) are compact, so a word-only compact stale meant I2's
  // "STALE with age" reached no live-quote surface at all.
  it.each([
    [600_000, 'Stale 10m'],
    [185_000, 'Stale 3m'],
    [67 * 3600_000, 'Stale 67h'],
  ])('compact stale at %s ms shows its age as VISIBLE text: %s', (ageMs, expected) => {
    const { container } = render(<DataFreshnessIndicator compact quoteTime={NOW - ageMs} />)
    expect(visibleText(container)).toBe(expected)
  })

  it('compact stale under the equity calendar shows its age (the /desk and /sector case)', () => {
    const { container } = render(<DataFreshnessIndicator compact quoteTime={FRI_CLOSE} calendar="us-equity" label="desk feed" />)
    expect(visibleText(container)).toBe('Stale 67h')
  })

  it('compact cached shows a short age when one exists, and invents none when it does not', () => {
    const aged = render(<DataFreshnessIndicator compact cached quoteTime={NOW - 41 * 60_000} />)
    expect(visibleText(aged.container)).toBe('Cached 41m')
    aged.unmount()
    const bare = render(<DataFreshnessIndicator compact cached />)
    expect(visibleText(bare.container)).toBe('Cached')
  })

  // Red-team re-gate (2026-11-29): `/close/i` let "At close · Stale 67h" survive.
  // A closed market is not a stale feed (I2), so the compact word is exactly this.
  it('compact atClose reads exactly "At close", never a stale age', () => {
    vi.setSystemTime(SUNDAY)
    const { container } = render(<DataFreshnessIndicator compact quoteTime={FRI_CLOSE} calendar="us-equity" />)
    expect(visibleText(container)).toBe('At close')
  })
})

describe('(d) artifact mode — a derived result is judged against its TTL', () => {
  it('ttl 3600, age 300 s: neither "Live" nor "Stale"; says when it was computed', () => {
    const { container } = render(<DataFreshnessIndicator mode="artifact" ttlSec={3600} quoteTime={NOW - 300_000} />)
    const text = visibleText(container)
    expect(text).not.toMatch(/\blive\b/i)
    expect(text).not.toMatch(/\bstale\b/i)
    expect(text).toMatch(/computed/i)
    expect(text).toContain('5m 00s')
  })

  it('ttl 3600, age 4000 s: "Stale", with the age', () => {
    const { container } = render(<DataFreshnessIndicator mode="artifact" ttlSec={3600} quoteTime={NOW - 4_000_000} />)
    const text = visibleText(container)
    expect(text).toMatch(/\bstale\b/i)
    expect(text).toContain('1h 06m')
  })

  it('a result computed one second ago is still not "Live"', () => {
    const { container } = render(<DataFreshnessIndicator mode="artifact" ttlSec={60} quoteTime={NOW - 1_000} />)
    expect(visibleText(container)).not.toMatch(/\blive\b/i)
  })

  it('cached still outranks it: a stored result says Cached, with its age', () => {
    const { container } = render(
      <DataFreshnessIndicator mode="artifact" ttlSec={3600} quoteTime={NOW - 41 * 60_000} cached />,
    )
    const text = visibleText(container)
    expect(text).toContain('Cached')
    expect(text).toContain('41m')
  })
})

describe('existing states are preserved (I2 closed findings must not regress)', () => {
  it('cached outranks live in what is SHOWN, not only in the classifier', () => {
    const { container } = render(<DataFreshnessIndicator quoteTime={NOW - 1_000} cached />)
    expect(visibleText(container)).not.toMatch(/\blive\b/i)
    expect(visibleText(container)).toContain('Cached')
  })

  it('delayed outranks live and names the delay', () => {
    const { container } = render(<DataFreshnessIndicator quoteTime={NOW - 1_000} delayedMinutes={15} />)
    expect(visibleText(container)).toBe('Delayed 15m')
  })

  it('a closed market reads At close with the session stamp, not Stale', () => {
    vi.setSystemTime(SUNDAY)
    const { container } = render(<DataFreshnessIndicator quoteTime={FRI_CLOSE} calendar="us-equity" />)
    const text = visibleText(container)
    expect(text).toMatch(/^At close/)
    expect(text).not.toMatch(/stale/i)
  })

  it('no timestamp renders "—", never an age', () => {
    const { container } = render(<DataFreshnessIndicator quoteTime={null} />)
    expect(visibleText(container)).toBe('—')
  })

  it('a live vendor tick still reads Live', () => {
    const { container } = render(<DataFreshnessIndicator quoteTime={NOW - 2_000} label="Quote" />)
    expect(visibleText(container)).toBe('Quote: Live')
  })

  it('assistive technology still gets the full description, label included', () => {
    // Structure-agnostic on purpose: before Q-161 the description was an
    // aria-label on the status root; after it, visually hidden text. Either
    // way the words must reach the accessibility tree.
    const { container } = render(<DataFreshnessIndicator cached label="chart" />)
    const exposed = [
      container.textContent ?? '',
      ...Array.from(container.querySelectorAll('[aria-label]')).map((n) => n.getAttribute('aria-label') ?? ''),
    ].join(' ')
    expect(exposed).toContain('chart: Value served from cache, not fetched live')
  })
})
