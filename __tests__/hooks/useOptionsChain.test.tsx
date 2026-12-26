// @vitest-environment jsdom
/**
 * Q-263 — the options tab loaded its figures once per page visit. Three hours later the panel still said
 * "delayed by approximately 15 minutes" over the same figures. Every answer here holds its own numbers,
 * so an old figure cannot pass for a new one.
 */
import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { OPTIONS_RENEW_MS, useOptionsChain } from '@/hooks/useOptionsChain'

const START = Date.parse('2031-03-03T15:00:00Z')
const DAYS = ['2031-03-07', '2031-03-14', '2031-03-21']
const MINUTE = 60_000

let asked: { day: string; signal: AbortSignal; at: number }[]
let hidden: boolean
/** What the server does with the next requests; the last entry stays. */
let answers: ((day: string, n: number) => Response | Promise<Response> | Error)[]

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
/** The figures of answer number n: spot 100 + n, max pain 200 + n, gamma 300 + n, volume ratio n. */
const good = (day: string, n: number, days = DAYS, ageMs = 0, more = {}) => json({
  symbol: 'TEST', underlyingPrice: 100 + n, expirationDates: days.map((d) => `${d}T00:00:00.000Z`),
  currentExpiry: `${day || days[0]}T00:00:00.000Z`, calls: [], puts: [],
  gex: { totalGex: 300 + n }, unusualFlow: [], sentiment: { maxPain: 200 + n, putCallVolumeRatio: n, putCallOiRatio: null },
  fetchedAt: new Date(Date.now() - ageMs).toISOString(), dataProvenance: { delayedMinutes: 15, realtime: false }, ...more,
})
const notListed = () => json({ error: 'No options expire on that day' }, 404)
/** No answer comes; a cancelled request fails, as in a browser. */
const hang = () => new Promise<Response>((_, reject) => {
  asked[asked.length - 1].signal.addEventListener('abort', () => reject(asked[asked.length - 1].signal.reason))
})
const pass = async (ms: number) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms) }) }
const setHidden = async (to: boolean) => { hidden = to; await act(async () => { document.dispatchEvent(new Event('visibilitychange')); await vi.advanceTimersByTimeAsync(0) }) }

async function openTab(...plan: typeof answers) {
  answers = plan.length ? plan : [good]
  const view = renderHook(({ open }) => useOptionsChain('TEST', open), { initialProps: { open: true } })
  await pass(0)
  const now = () => view.result.current
  return {
    now, pick: async (day: string) => { act(() => now().pickExpiry(day)); await pass(0) },
    tab: async (open: boolean) => { view.rerender({ open }); await pass(0) },
    spot: () => now().figures?.chain.underlyingPrice, day: () => new Date(now().figures!.chain.currentExpiry!).toISOString().slice(0, 10),
  }
}

beforeEach(() => {
  vi.useFakeTimers({ now: START })
  asked = []
  hidden = false
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden })
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
    const day = new URL(url, 'http://localhost').searchParams.get('date') ?? ''
    asked.push({ day, signal: init.signal!, at: Date.now() - START })
    const n = asked.length
    const answer = await answers[Math.min(n, answers.length) - 1](day, n)
    if (answer instanceof Error) throw answer
    return answer
  }))
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  delete (document as { hidden?: boolean }).hidden
})

describe('useOptionsChain — the figures are renewed while they are on screen (Q-263)', () => {
  it('asks again after five minutes, and every figure and the time are of the new answer', async () => {
    const t = await openTab()
    expect(t.now().figures).toMatchObject({ chain: { underlyingPrice: 101 }, gex: { totalGex: 301 }, sentiment: { maxPain: 201 }, fetchedAt: '2031-03-03T15:00:00.000Z' })
    await pass(OPTIONS_RENEW_MS - 1)
    expect(asked).toHaveLength(1)
    await pass(1)
    expect(asked.map((a) => a.at)).toEqual([0, OPTIONS_RENEW_MS])
    expect(t.now().figures).toMatchObject({ chain: { underlyingPrice: 102 }, gex: { totalGex: 302 }, sentiment: { maxPain: 202 }, fetchedAt: '2031-03-03T15:05:10.000Z' })
    await pass(OPTIONS_RENEW_MS)
    expect(t.spot()).toBe(103)
    expect(vi.mocked(fetch).mock.calls.every(([, init]) => init?.cache === 'no-store')).toBe(true)
  })

  it('keeps the chosen expiry', async () => {
    const t = await openTab()
    await t.pick(DAYS[1])
    await pass(OPTIONS_RENEW_MS)
    expect(asked.map((a) => a.day)).toEqual(['', DAYS[1], DAYS[1]])
    expect([t.day(), t.spot()]).toEqual([DAYS[1], 103])
  })

  it('without a choice it asks for the nearest expiry, and says so when that is another one', async () => {
    // The day on screen is still listed: the route moves on an hour before the close.
    const t = await openTab(good, (_day, n) => good(DAYS[1], n))
    await pass(OPTIONS_RENEW_MS)
    expect(asked.map((a) => a.day)).toEqual(['', ''])
    expect([t.day(), t.now().movedFrom]).toEqual([DAYS[1], DAYS[0]])
    await pass(OPTIONS_RENEW_MS)
    expect([t.day(), t.now().movedFrom]).toEqual([DAYS[1], DAYS[0]])
    await t.pick(DAYS[2])
    expect(t.now().movedFrom).toBeNull()
  })

  it('without a choice it does not go back to an earlier expiry', async () => {
    const t = await openTab((_day, n) => good(DAYS[1], n), (_day, n) => good(DAYS[0], n), (_day, n) => good(DAYS[1], n))
    await pass(OPTIONS_RENEW_MS)
    expect([t.day(), t.spot(), t.now().movedFrom]).toEqual([DAYS[1], 101, null])
    await pass(OPTIONS_RENEW_MS)
    expect([t.day(), t.spot(), t.now().movedFrom]).toEqual([DAYS[1], 103, null])
  })

  it('a chosen expiry that is no longer listed: the nearest one from then on, and it is said', async () => {
    const later = DAYS.slice(1)
    const t = await openTab(good, good, (day, n) => later.includes(day) || !day ? good(day, n, later) : notListed())
    await t.pick(DAYS[0])
    await pass(2 * OPTIONS_RENEW_MS)
    expect(asked.map((a) => a.day)).toEqual(['', DAYS[0], DAYS[0], '', ''])
    expect([t.day(), t.spot(), t.now().movedFrom, t.now().renewError]).toEqual([DAYS[1], 105, DAYS[0], null])
  })

  it.each([['lists it still', good], ['lists nothing', () => json({ expirationDates: [] })]])('a 404 for a chosen expiry while the vendor %s: a failed renewal, and the choice stays', async (_name, nearest) => {
    const t = await openTab(good, good, notListed, nearest, good)
    await t.pick(DAYS[2])
    await pass(OPTIONS_RENEW_MS)
    expect([t.day(), t.spot(), t.now().movedFrom, t.now().renewError]).toEqual([DAYS[2], 102, null, 'server error 404'])
    await pass(OPTIONS_RENEW_MS)
    expect([t.day(), t.spot(), t.now().renewError]).toEqual([DAYS[2], 105, null])
  })

  it('a server error for a chosen expiry is not followed by a second question', async () => {
    const t = await openTab(good, good, () => json({}, 503))
    await t.pick(DAYS[2])
    await pass(OPTIONS_RENEW_MS)
    expect([asked.length, t.day(), t.now().renewError]).toEqual([3, DAYS[2], 'server error 503'])
  })

  it('an older copy does not replace what is on screen', async () => {
    const t = await openTab(good, (day, n) => good(day, n, DAYS, 14 * MINUTE))
    await pass(OPTIONS_RENEW_MS)
    expect([asked.length, t.spot(), t.now().figures!.fetchedAt, t.now().renewError]).toEqual([2, 101, '2031-03-03T15:00:00.000Z', null])
  })

  it('an old copy: it asks once more ten seconds later, when the CDN has the new one', async () => {
    const t = await openTab(good, (day, n) => good(day, n, DAYS, OPTIONS_RENEW_MS), good)
    await pass(OPTIONS_RENEW_MS + 10_000)
    expect([asked.map((a) => a.at), t.spot()]).toEqual([[0, OPTIONS_RENEW_MS, OPTIONS_RENEW_MS + 10_000], 103])
    await pass(OPTIONS_RENEW_MS)
    expect(asked).toHaveLength(4)
  })

  it('what an answer leaves out is missing, and does not stay from the answer before', async () => {
    const t = await openTab(good, (day, n) => good(day, n, DAYS, 0, { gex: undefined, sentiment: undefined, fetchedAt: undefined }), good)
    await pass(OPTIONS_RENEW_MS)
    expect(t.now().figures).toMatchObject({ chain: { underlyingPrice: 102 }, gex: null, sentiment: null, fetchedAt: null })
    await pass(OPTIONS_RENEW_MS)
    expect(t.spot()).toBe(103)
  })

  it('a request without an answer is given up after 30 seconds, and the renewal goes on', async () => {
    const t = await openTab(good, hang, good)
    await pass(OPTIONS_RENEW_MS)
    for (let i = 0; i < 20; i++) { await setHidden(true); await setHidden(false) }
    expect(asked).toHaveLength(2)
    await pass(30_000)
    expect([t.spot(), t.now().renewError]).toEqual([101, 'no answer'])
    await pass(OPTIONS_RENEW_MS)
    expect([asked.length, t.spot(), t.now().renewError]).toEqual([3, 103, null])
  })

  it('back online after a failure: it asks at once; without a failure it waits', async () => {
    const online = async () => { await act(async () => { window.dispatchEvent(new Event('online')); await vi.advanceTimersByTimeAsync(0) }) }
    const t = await openTab(good, () => new Error('Failed to fetch'), good)
    await online()
    expect(asked).toHaveLength(1)
    await pass(OPTIONS_RENEW_MS)
    expect(t.now().renewError).toBe('Failed to fetch')
    await online()
    expect([asked.length, t.spot(), t.now().renewError]).toEqual([3, 103, null])
  })

  it.each([
    ['a server error', () => json({}, 503), 'server error 503'],
    ['no connection', () => new Error('Failed to fetch'), 'Failed to fetch'],
    ['an answer without options', () => json({ expirationDates: [] }), 'the answer holds no options'],
  ])('%s: the old figures and their time stay, it is said, and the next answer clears it', async (_name, bad, why) => {
    const t = await openTab(good, bad, bad, good)
    await pass(OPTIONS_RENEW_MS)
    expect([t.spot(), t.now().figures!.fetchedAt, t.now().renewError]).toEqual([101, '2031-03-03T15:00:00.000Z', why])
    expect(asked).toHaveLength(2)
    await pass(OPTIONS_RENEW_MS)
    expect([t.spot(), t.now().renewError, asked.length]).toEqual([101, why, 3])
    await pass(OPTIONS_RENEW_MS)
    expect([t.spot(), t.now().renewError]).toEqual([104, null])
  })

  it('asks nothing while the page is hidden; on return only when five minutes have passed', async () => {
    const t = await openTab()
    await setHidden(true)
    await pass(2 * MINUTE)
    await setHidden(false)
    expect(asked).toHaveLength(1)
    await setHidden(true)
    await pass(60 * MINUTE)
    expect(asked).toHaveLength(1)
    await setHidden(false)
    expect([asked.length, t.spot()]).toEqual([2, 102])
  })

  it('asks nothing while another tab is open; on return only when five minutes have passed', async () => {
    const t = await openTab()
    await t.tab(false)
    await pass(2 * MINUTE)
    await t.tab(true)
    expect(asked).toHaveLength(1)
    await t.tab(false)
    await pass(60 * MINUTE)
    expect(asked).toHaveLength(1)
    await t.tab(true)
    expect([asked.length, t.spot()]).toEqual([2, 102])
  })

  it('answers that stay 14 minutes old are asked for twice per renewal, not without end', async () => {
    await openTab((day, n) => good(day, n, DAYS, 14 * MINUTE))
    await pass(2 * OPTIONS_RENEW_MS + 10_000)
    expect(asked.map((a) => a.at)).toEqual([0, 10_000, OPTIONS_RENEW_MS + 10_000, OPTIONS_RENEW_MS + 20_000])
  })

  it('a clock that is set back does not stop the renewal', async () => {
    const t = await openTab(good, (day, n) => good(day, n, DAYS, -24 * 60 * MINUTE)) // The server's clock is right.
    vi.setSystemTime(START - 24 * 60 * MINUTE)
    await pass(OPTIONS_RENEW_MS)
    expect([asked.length, t.spot()]).toEqual([2, 102])
  })

  it('leaving during the first load and coming back loads the figures', async () => {
    const t = await openTab(hang, good)
    expect(t.now().figures).toBeNull()
    await t.tab(false)
    expect([asked[0].signal.aborted, t.now().error]).toEqual([true, null])
    await t.tab(true)
    expect(t.spot()).toBe(102)
  })

  it('leaving during a renewal and coming back renews', async () => {
    const t = await openTab(good, hang, good)
    await pass(OPTIONS_RENEW_MS)
    await t.tab(false)
    expect(t.now().renewError).toBeNull()
    await t.tab(true)
    expect([asked.length, t.spot()]).toEqual([3, 103])
  })

  it('an expiry chosen during a renewal wins, also when the renewal answers last', async () => {
    let late: (r: Response) => void = () => {}
    const t = await openTab(good, () => new Promise<Response>((r) => { late = r }), good)
    await pass(OPTIONS_RENEW_MS)
    await t.pick(DAYS[2])
    await act(async () => { late(good(DAYS[0], 50)); await vi.advanceTimersByTimeAsync(0) })
    expect([t.day(), t.spot()]).toEqual([DAYS[2], 103])
  })

  it('a chosen expiry that fails does not put the renewal off', async () => {
    const t = await openTab(good, () => json({}, 503), good)
    await pass(4 * MINUTE)
    await t.pick(DAYS[2])
    expect([t.day(), t.spot(), t.now().error, t.now().renewError]).toEqual([DAYS[0], 101, `${DAYS[2]} failed to load (server error 503).`, null])
    await pass(OPTIONS_RENEW_MS - 4 * MINUTE)
    expect(asked.map((a) => [a.day, a.at])).toEqual([['', 0], [DAYS[2], 4 * MINUTE], ['', OPTIONS_RENEW_MS]])
    // The reader still has to know why the click changed nothing.
    expect([t.spot(), t.now().error]).toEqual([103, `${DAYS[2]} failed to load (server error 503).`])
    await t.pick(DAYS[1])
    expect([t.day(), t.now().error]).toEqual([DAYS[1], null])
  })

  it('a chosen expiry that is not listed is an error, not another expiry', async () => {
    const t = await openTab(good, (day, n) => day === DAYS[2] ? notListed() : good(day, n))
    await t.pick(DAYS[2])
    expect([t.day(), t.spot(), t.now().error, t.now().movedFrom, asked.length]).toEqual([DAYS[0], 101, `${DAYS[2]} failed to load (server error 404).`, null, 2])
  })

  it('a first load that fails is tried again after five minutes, not at once', async () => {
    const t = await openTab(() => json({}, 429), good)
    expect([t.now().figures, t.now().error, asked.length]).toEqual([null, 'too many requests — try again shortly', 1])
    await pass(OPTIONS_RENEW_MS)
    expect([t.spot(), t.now().error]).toEqual([102, null])
  })

  it('a security without options is not asked for again while the tab stays open', async () => {
    const t = await openTab(() => json({ error: 'Options data is not available for index symbols.' }, 422))
    expect([t.now().figures, t.now().none, t.now().error]).toEqual([null, true, null])
    await pass(60 * MINUTE)
    expect(asked).toHaveLength(1)
  })
})
