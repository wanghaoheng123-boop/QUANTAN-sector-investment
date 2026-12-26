'use client'

import { useEffect, useRef, useState } from 'react'
import { toIsoDate } from '@/lib/format'
import type { EnrichedChain } from '@/lib/options/chain'
import type { UnusualFlowItem } from '@/lib/options/flow'
import type { GexResult } from '@/lib/options/gex'

/**
 * The CDN keeps an answer this long (`s-maxage=300`). After that it still hands out the old copy,
 * and gets a new one from us at the same time, which whoever asks PAUSE_MS later receives.
 */
const COPY_MS = 5 * 60_000
const PAUSE_MS = 10_000
/** How long the figures stay on screen before they are asked for again. A little earlier, the same copy would come back. */
export const OPTIONS_RENEW_MS = COPY_MS + PAUSE_MS
/** When a request without an answer counts as failed. The route gives up on the vendor after 28 seconds. */
const LIMIT_MS = 30_000

/** One answer of /api/options. It is one object, so that no figure of an older answer stays beside a newer one. */
export interface OptionsFigures {
  chain: EnrichedChain
  gex: GexResult | null
  flow: UnusualFlowItem[]
  sentiment: { maxPain: number | null; putCallVolumeRatio: number | null; putCallOiRatio: number | null } | null
  /** What the route says about the vendor's delay, as it came. The page that shows it reads it. */
  dataProvenance: unknown
  /** When our server got the answer from the vendor. It is not the time of the quotes. */
  fetchedAt: string | null
}

/**
 * The options figures of a ticker, loaded when `open` turns true and renewed while it stays true
 * and the page is visible (Q-263).
 *
 * Without a choice of the reader every request asks for the nearest expiry, like the first one: the
 * route moves on to the next expiry an hour before the close, but only when none is named.
 */
export function useOptionsChain(ticker: string, open: boolean) {
  const [figures, setFigures] = useState<OptionsFigures | null>(null)
  /** The vendor lists no options for this ticker. */
  const [none, setNone] = useState(false)
  /** The expiry a click asked for, until its answer is here (Q-237). An answer holds one expiry. */
  const [wanted, setWanted] = useState<string | null>(null)
  /** Why the first load, or the last expiry a click asked for, did not arrive (Q-140 B2: an outage is not "no options"). */
  const [error, setError] = useState<string | null>(null)
  /** Why the last renewal did not arrive. The figures on screen are the ones before it. */
  const [renewError, setRenewError] = useState<string | null>(null)
  /** The expiry that was on screen until a renewal brought another one. */
  const [movedFrom, setMovedFrom] = useState<string | null>(null)

  const onScreen = useRef<OptionsFigures | null>(null)
  /** The expiry on screen, if the reader chose it. */
  const chosen = useRef<string | null>(null)
  /** `second`: asked for again after PAUSE_MS, because the first answer was an old copy. */
  const next = useRef({ at: 0, second: false })

  useEffect(() => {
    if (!open) return
    let timer: ReturnType<typeof setTimeout> | undefined
    let running: AbortController | null = null
    let over = false
    let empty = false
    let failed = false

    const load = async () => {
      const own = new AbortController()
      running = own
      setTimeout(() => own.abort(new Error('no answer')), LIMIT_MS) // Without effect once the answer is here.
      const ask = async (day: string) => {
        const r = await fetch(`/api/options/${encodeURIComponent(ticker)}?date=${day}`, { cache: 'no-store', signal: own.signal })
        // 422: an index. Our route offers no options for it, and its answer lists no expiry.
        if (r.ok || r.status === 422) return r.json()
        throw Object.assign(new Error(r.status === 429 ? 'too many requests — try again shortly' : `server error ${r.status}`), { status: r.status })
      }
      const before = onScreen.current
      const day = wanted ?? chosen.current ?? ''
      let isGone = false
      if (wanted || !before) setError(null)
      setNone(false)
      try {
        const data = await ask(day).catch(async (err) => {
          if (wanted || !day || err.status !== 404) throw err
          const nearest = await ask('')
          // One 404 can also come from an empty answer of the vendor.
          if (!nearest.expirationDates?.length || nearest.expirationDates.some((d: string) => toIsoDate(d) === day)) throw err
          isGone = true
          return nearest
        })
        if (over) return
        failed = false
        if (data.expirationDates?.length) {
          const got: OptionsFigures = {
            chain: {
              ticker: data.symbol,
              underlyingPrice: data.underlyingPrice,
              expirationDates: data.expirationDates.map((d: string) => new Date(d)),
              currentExpiry: data.currentExpiry ? new Date(data.currentExpiry) : null,
              calls: data.calls,
              puts: data.puts,
            },
            gex: data.gex ?? null,
            flow: data.unusualFlow ?? [],
            sentiment: data.sentiment ?? null,
            dataProvenance: data.dataProvenance,
            fetchedAt: data.fetchedAt ?? null,
          }
          const [was, is] = [before, got].map((f) => toIsoDate(f?.chain.currentExpiry, ''))
          const isNewer = !before?.fetchedAt || !got.fetchedAt || got.fetchedAt > before.fetchedAt
          // Without a choice the expiry only moves on. When the vendor's answer for the next one fails, the route sends the one before.
          if (wanted || isGone || (isNewer && is >= was)) {
            onScreen.current = got
            setFigures(got)
            if (wanted) setMovedFrom(null)
            else if (was && was !== is) setMovedFrom(was)
          }
          if (wanted || isGone) chosen.current = wanted
          setRenewError(null)
          const isOldCopy = got.fetchedAt != null && Date.now() - Date.parse(got.fetchedAt) >= COPY_MS
          const second = isOldCopy && !next.current.second
          next.current = { at: Date.now() + (second ? PAUSE_MS : OPTIONS_RENEW_MS), second }
        } else if (before) {
          throw new Error('the answer holds no options')
        } else {
          empty = true
          setNone(true)
        }
      } catch (err: unknown) {
        if (over) return
        console.warn('[stock/options] fetch failed', ticker, err)
        const why = err instanceof Error ? err.message : 'network error'
        if (wanted) setError(`${wanted} failed to load (${why}).`)
        else {
          failed = true
          next.current = { at: Date.now() + OPTIONS_RENEW_MS, second: false }
          if (before) setRenewError(why)
          else setError(why)
        }
      }
      running = null
      if (wanted) setWanted(null) // Runs this effect again.
      else plan()
    }

    const plan = () => {
      clearTimeout(timer)
      if (running || empty || document.hidden) return
      const wait = next.current.at - Date.now()
      // More than the longest wait: the clock was set back.
      if (wait <= 0 || wait > OPTIONS_RENEW_MS) void load()
      else timer = setTimeout(plan, wait)
    }
    /** A laptop can wake up before its network does. */
    const onOnline = () => {
      if (failed) next.current.at = 0
      plan()
    }

    document.addEventListener('visibilitychange', plan)
    window.addEventListener('online', onOnline)
    if (wanted || !onScreen.current) void load()
    else plan()
    return () => {
      document.removeEventListener('visibilitychange', plan)
      window.removeEventListener('online', onOnline)
      clearTimeout(timer)
      over = true
      running?.abort()
    }
  }, [ticker, open, wanted])

  return { figures, none, error, renewError, movedFrom, wantedExpiry: wanted, pickExpiry: setWanted }
}
