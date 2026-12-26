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

const json = (body: unknown, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers })
/** The figures of answer number n: spot 100 + n, max pain 200 + n, gamma 300 + n, volume ratio n. The CDN has had it for ageMs. */
const good = (day: string, n: number, days = DAYS, ageMs = 0, more = {}) => json({
  symbol: 'TEST', underlyingPrice: 100 + n, expirationDates: days.map((d) => `${d}T00:00:00.000Z`),
  currentExpiry: `${day || days[0]}T00:00:00.000Z`, calls: [{ strike: n }], puts: [],
  gex: { totalGex: 300 + n }, unusualFlow: [], sentiment: { maxPain: 200 + n, putCallVolumeRatio: n, putCallOiRatio: null },
  fetchedAt: new Date(Date.now() - ageMs).toISOString(), dataProvenance: { delayedMinutes: 15, realtime: false }, ...more,
}, 200, ageMs ? { age: String(ageMs / 1000) } : {})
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
    const { pickExpiry } = t.now()
    expect(t.now().figures).toMatchObject({ chain: { underlyingPrice: 101 }, gex: { totalGex: 301 }, sentiment: { maxPain: 201 }, fetchedAt: '2031-03-03T15:00:00.000Z' })
    await pass(OPTIONS_RENEW_MS - 1)
    expect(asked).toHaveLength(1)
    await pass(1)
    expect(asked.map((a) => a.at)).toEqual([0, OPTIONS_RENEW_MS])
    expect(t.now().figures).toMatchObject({ chain: { underlyingPrice: 102 }, gex: { totalGex: 302 }, sentiment: { maxPain: 202 }, fetchedAt: '2031-03-03T15:05:10.000Z' })
    await pass(OPTIONS_RENEW_MS)
    expect(t.spot()).toBe(103)
    expect(t.now().pickExpiry).toBe(pickExpiry) // The table renders again only for new figures.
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
    const moved = { from: DAYS[0], to: DAYS[1], isGone: false }
    expect([t.day(), t.now().moved]).toEqual([DAYS[1], moved])
    await pass(OPTIONS_RENEW_MS)
    expect([t.day(), t.now().moved]).toEqual([DAYS[1], moved])
    await t.pick(DAYS[2])
    expect(t.now().moved).toBeNull()
  })

  it('without a choice it shows what a new visitor sees, also when that is an earlier expiry again', async () => {
    // The route sends the earlier one when the vendor's answer for the next one fails. Waiting for the later one froze the panel.
    const t = await openTab((_day, n) => good(DAYS[1], n), (_day, n) => good(DAYS[0], n), (_day, n) => good(DAYS[1], n))
    await pass(OPTIONS_RENEW_MS)
    expect([t.day(), t.spot(), t.now().moved]).toEqual([DAYS[0], 102, { from: DAYS[1], to: DAYS[0], isGone: false }])
    await pass(OPTIONS_RENEW_MS)
    expect([t.day(), t.spot(), t.now().moved]).toEqual([DAYS[1], 103, { from: DAYS[0], to: DAYS[1], isGone: false }])
  })

  it('a chosen expiry that is no longer listed: the nearest one from then on, and it is said', async () => {
    const left = [DAYS[0], DAYS[2]]
    const t = await openTab(good, good, (day, n) => left.includes(day) || !day ? good(day, n, left) : notListed())
    await t.pick(DAYS[1])
    await pass(2 * OPTIONS_RENEW_MS)
    expect(asked.map((a) => a.day)).toEqual(['', DAYS[1], DAYS[1], '', ''])
    expect([t.day(), t.spot(), t.now().moved, t.now().renewError]).toEqual([DAYS[0], 105, { from: DAYS[1], to: DAYS[0], isGone: true }, null])
  })

  it.each([['an empty block', {}], ['no block at all', { currentExpiry: null }]])('a chosen expiry that is gone while the vendor sends %s for the nearest one: the table stays, and it is said', async (_name, more) => {
    const left = [DAYS[0], DAYS[2]]
    const t = await openTab(good, good, notListed, (day, n) => good(day, n, left, 0, { calls: [], ...more }), notListed, (day, n) => good(day, n, left))
    await t.pick(DAYS[1])
    await pass(OPTIONS_RENEW_MS)
    expect([t.day(), t.spot(), t.now().moved, t.now().renewError]).toEqual([DAYS[1], 102, null, 'the answer holds no contracts'])
    await pass(OPTIONS_RENEW_MS)
    expect([t.day(), t.spot(), t.now().moved, t.now().renewError]).toEqual([DAYS[0], 106, { from: DAYS[1], to: DAYS[0], isGone: true }, null])
  })

  it.each([['lists it still', good], ['lists nothing', () => json({ expirationDates: [] })]])('a 404 for a chosen expiry while the vendor %s: a failed renewal, and the choice stays', async (_name, nearest) => {
    const t = await openTab(good, good, notListed, nearest, good)
    await t.pick(DAYS[2])
    await pass(OPTIONS_RENEW_MS)
    expect([t.day(), t.spot(), t.now().moved, t.now().renewError]).toEqual([DAYS[2], 102, null, 'server error 404'])
    await pass(OPTIONS_RENEW_MS)
    expect([t.day(), t.spot(), t.now().renewError]).toEqual([DAYS[2], 105, null])
  })

  it('a server error for a chosen expiry is not followed by a second question', async () => {
    const t = await openTab(good, good, () => json({}, 503))
    await t.pick(DAYS[2])
    await pass(OPTIONS_RENEW_MS)
    expect([asked.length, t.day(), t.now().renewError]).toEqual([3, DAYS[2], 'server error 503'])
  })

  it.each([['older', 14 * MINUTE], ['the same', OPTIONS_RENEW_MS]])('a copy that is %s does not replace what is on screen, and that is said', async (_name, ageMs) => {
    const t = await openTab(good, (day, n) => good(day, n, DAYS, ageMs), (day, n) => good(day, n, DAYS, 2 * ageMs), good)
    await pass(2 * OPTIONS_RENEW_MS)
    expect([asked.map((a) => a.at), t.spot(), t.now().figures!.fetchedAt, t.now().renewError]).toEqual([[0, OPTIONS_RENEW_MS, 2 * OPTIONS_RENEW_MS], 101, '2031-03-03T15:00:00.000Z', 'the answer is not newer'])
    await pass(OPTIONS_RENEW_MS)
    expect([t.spot(), t.now().renewError]).toEqual([104, null])
  })

  it.each([
    [0, OPTIONS_RENEW_MS], [200_000, 110_000], [299_000, 11_000], [900_000, 10_000], [-1000, OPTIONS_RENEW_MS], [NaN, OPTIONS_RENEW_MS],
  ])('a copy that is %i ms old already: it asks again after %i ms, when the CDN has let go of it', async (ageMs, wait) => {
    await openTab((day, n) => { const r = good(day, n, DAYS, 0); r.headers.set('age', String(ageMs / 1000)); return r }, good)
    await pass(wait - 1)
    expect(asked).toHaveLength(1)
    await pass(1 + OPTIONS_RENEW_MS)
    expect(asked.map((a) => a.at)).toEqual([0, wait, wait + OPTIONS_RENEW_MS])
  })

  it('one old copy that never changes is not asked for every ten seconds', async () => {
    const copy = () => good('', 1, DAYS, Date.now() - START + 14 * MINUTE)
    const t = await openTab(copy)
    await pass(10_000 + 2 * OPTIONS_RENEW_MS)
    expect([asked.map((a) => a.at), t.now().renewError]).toEqual([[0, 10_000, 10_000 + OPTIONS_RENEW_MS, 10_000 + 2 * OPTIONS_RENEW_MS], 'the answer is not newer'])
  })

  it('an answer without contracts does not empty the table; a chosen expiry without contracts is shown', async () => {
    const bare = (day: string, n: number) => good(day, n, DAYS, 0, { calls: [] })
    const t = await openTab(good, bare, bare, bare)
    await pass(OPTIONS_RENEW_MS)
    expect([t.spot(), t.now().figures!.chain.calls, t.now().renewError]).toEqual([101, [{ strike: 1 }], 'the answer holds no contracts'])
    await t.pick(DAYS[1])
    expect([t.day(), t.spot(), t.now().renewError]).toEqual([DAYS[1], 103, null])
    await pass(OPTIONS_RENEW_MS)
    expect([t.spot(), t.now().renewError]).toEqual([104, null])
  })

  it('a table with puts alone is not emptied either', async () => {
    const t = await openTab((day, n) => good(day, n, DAYS, 0, { calls: [], puts: [{ strike: n }] }), (day, n) => good(day, n, DAYS, 0, { calls: [] }))
    await pass(OPTIONS_RENEW_MS)
    expect([t.spot(), t.now().renewError]).toEqual([101, 'the answer holds no contracts'])
  })

  it('an answer with puts alone is not an empty one', async () => {
    const t = await openTab(good, (day, n) => good(day, n, DAYS, 0, { calls: [], puts: [{ strike: n }] }))
    await pass(OPTIONS_RENEW_MS)
    expect([t.spot(), t.now().renewError]).toEqual([102, null])
  })

  it('a click on the expiry on screen asks for nothing and does not hold on to it, and takes back a click before it', async () => {
    const t = await openTab(good, hang, good)
    await t.pick(DAYS[0])
    expect([asked.length, t.now().wantedExpiry]).toEqual([1, null])
    await t.pick(DAYS[2])
    expect(t.now().wantedExpiry).toBe(DAYS[2])
    await t.pick(DAYS[0])
    expect([asked[1].signal.aborted, t.now().wantedExpiry, t.now().error, t.day()]).toEqual([true, null, null, DAYS[0]])
    await pass(OPTIONS_RENEW_MS)
    expect(asked.map((a) => a.day)).toEqual(['', DAYS[2], ''])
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
    await t.tab(false)
    await t.tab(true)
    expect(asked).toHaveLength(2)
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

  it.each([-3 * 60 * MINUTE, -MINUTE, 3 * 60 * MINUTE])('a clock that is wrong by %i ms changes no question and no figure', async (off) => {
    vi.setSystemTime(START + off)
    const server = (ageMs: number) => (day: string, n: number) => good(day, n, DAYS, ageMs, { fetchedAt: new Date(Date.now() - off - ageMs).toISOString() })
    const t = await openTab(server(200_000), server(0))
    await pass(110_000 + OPTIONS_RENEW_MS)
    expect([asked.map((a) => a.at - off), t.spot(), t.now().renewError]).toEqual([[0, 110_000, 110_000 + OPTIONS_RENEW_MS], 103, null])
  })

  it('a clock that is set back does not stop the renewal', async () => {
    const t = await openTab(good, (day, n) => good(day, n, DAYS, 0, { fetchedAt: '2031-03-03T15:05:10.000Z' })) // The server's clock is right.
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

  it('the message of a click ends when the panel moves: it names the expiry that was still shown', async () => {
    const t = await openTab(good, () => json({}, 503), (_day, n) => good(DAYS[1], n))
    await t.pick(DAYS[1])
    expect(t.now().error).toBe(`${DAYS[1]} failed to load (server error 503).`)
    await pass(OPTIONS_RENEW_MS)
    expect([t.day(), t.now().error]).toEqual([DAYS[1], null])
  })

  it('a chosen expiry that is not listed is an error, not another expiry', async () => {
    const t = await openTab(good, (day, n) => day === DAYS[2] ? notListed() : good(day, n))
    await t.pick(DAYS[2])
    expect([t.day(), t.spot(), t.now().error, t.now().moved, asked.length]).toEqual([DAYS[0], 101, `${DAYS[2]} failed to load (server error 404).`, null, 2])
  })

  it('a first load that fails is tried again after five minutes, not at once', async () => {
    const t = await openTab(() => json({}, 429), good)
    expect([t.now().figures, t.now().error, asked.length]).toEqual([null, 'too many requests — try again shortly', 1])
    await pass(OPTIONS_RENEW_MS)
    expect([t.spot(), t.now().error]).toEqual([102, null])
  })

  it('an empty first answer is no reason to stop: the vendor sends one now and then', async () => {
    const t = await openTab(() => json({ expirationDates: [] }), () => json({}, 503), good)
    expect([t.now().figures, t.now().none, t.now().error]).toEqual([null, true, null])
    await pass(OPTIONS_RENEW_MS)
    expect([t.now().none, t.now().error]).toEqual([false, 'server error 503'])
    await pass(OPTIONS_RENEW_MS)
    expect([t.spot(), t.now().none, t.now().error]).toEqual([103, false, null])
  })

  it('an empty first answer and then a good one: the figures, and no longer "no options"', async () => {
    const t = await openTab(() => json({ expirationDates: [] }), good)
    await pass(OPTIONS_RENEW_MS)
    expect([t.spot(), t.now().none]).toEqual([102, false])
  })

  it('an index is not asked for again while the tab stays open', async () => {
    const t = await openTab(() => json({ error: 'Options data is not available for index symbols.' }, 422))
    expect([t.now().figures, t.now().none, t.now().error]).toEqual([null, true, null])
    await pass(60 * MINUTE)
    expect(asked).toHaveLength(1)
  })
})
