'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { toIsoDate } from '@/lib/format'
import type { EnrichedChain } from '@/lib/options/chain'
import type { UnusualFlowItem } from '@/lib/options/flow'
import type { GexResult } from '@/lib/options/gex'

/** The CDN keeps an answer this long (`s-maxage=300`) and says in `Age` how old its copy is. After that the route is asked. */
const COPY_MS = 5 * 60_000
const PAUSE_MS = 10_000
/** The longest wait for the next question. A question comes PAUSE_MS after the copy ran out, so it never gets the same one. */
export const OPTIONS_RENEW_MS = COPY_MS + PAUSE_MS
/** When a request without an answer counts as failed. The route gives up on the vendor after 28 seconds. */
const LIMIT_MS = 30_000

/** One answer of /api/options. It is one object, so that no figure of an older answer stays beside a newer one. */
export interface OptionsFigures {
  chain: EnrichedChain
  gex: GexResult | null
  flow: UnusualFlowItem[]
  sentiment: {
    maxPain: number | null
    putCallVolumeRatio: number | null
    putCallVolumeRatioReason?: string | null
    putCallOiRatio: number | null
    putCallOiRatioReason?: string | null
  } | null
  /** What the route says about the vendor's delay, as it came. The page that shows it reads it. */
  dataProvenance: unknown
  /** When our server got the answer from the vendor. It is not the time of the quotes. */
  fetchedAt: string | null
}

/** What the route sends. JSON has no dates. */
type Answer = Omit<EnrichedChain, 'ticker' | 'expirationDates' | 'currentExpiry'> & Partial<Omit<OptionsFigures, 'chain'>> & {
  symbol: string
  expirationDates: string[]
  currentExpiry: string | null
  unusualFlow?: UnusualFlowItem[]
}

/** The figures of an answer. It throws when a renewal brought nothing to replace `before` with, so that this is always said. */
function take(data: Answer, before: OptionsFigures | null, isRenewal: boolean): OptionsFigures {
  if (isRenewal && before) {
    if (!data.calls.length && !data.puts.length && (before.chain.calls.length || before.chain.puts.length)) throw new Error('the answer holds no contracts')
    if (data.fetchedAt && before.fetchedAt && data.fetchedAt <= before.fetchedAt) throw new Error('the answer is not newer')
  }
  return {
    chain: {
      ticker: data.symbol,
      underlyingPrice: data.underlyingPrice,
      expirationDates: data.expirationDates.map((d) => new Date(d)),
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
}

/**
 * The options figures of a ticker, loaded when `open` turns true and renewed while it stays true
 * and the page is visible (Q-263).
 *
 * Without a choice of the reader every request asks for the nearest expiry, like the first one, and
 * the panel shows what a new visitor would see: the route moves on to the next expiry an hour before
 * the close, but only when none is named.
 */
export function useOptionsChain(ticker: string, open: boolean) {
  const [figures, setFigures] = useState<OptionsFigures | null>(null)
  /** The vendor lists no options for this ticker. */
  const [none, setNone] = useState(false)
  /** The expiry a click asked for, until its answer is here (Q-237). An answer holds one expiry. */
  const [wanted, setWanted] = useState<string | null>(null)
  /** Why the first load, or the last expiry a click asked for, did not arrive (Q-140 B2: an outage is not "no options"). */
  const [error, setError] = useState<string | null>(null)
  /** Why the last renewal brought nothing. The figures on screen are the ones before it. */
  const [renewError, setRenewError] = useState<string | null>(null)
  /** The last change of the expiry that was not a click. `isGone`: the reader had chosen `from`, and the vendor's list did not hold it any more. */
  const [moved, setMoved] = useState<{ from: string; to: string; isGone: boolean } | null>(null)

  const onScreen = useRef<OptionsFigures | null>(null)
  /** The expiry on screen, if the reader chose it. */
  const chosen = useRef<string | null>(null)
  /** When to ask again. */
  const next = useRef({ at: 0, isAfterFailure: false })

  useEffect(() => {
    if (!open) return
    let timer: ReturnType<typeof setTimeout> | undefined
    let running: AbortController | null = null
    let over = false
    let isIndex = false

    const load = async () => {
      const own = new AbortController()
      running = own
      setTimeout(() => own.abort(), LIMIT_MS) // Without effect once the answer is here.
      let age = 0
      const ask = async (day: string): Promise<Answer> => {
        const r = await fetch(`/api/options/${encodeURIComponent(ticker)}?date=${day}`, { cache: 'no-store', signal: own.signal })
        // 422: an index. Our route offers no options for it, and its answer lists no expiry.
        isIndex = r.status === 422
        if (!r.ok && !isIndex) throw Object.assign(new Error(r.status === 429 ? 'too many requests — try again shortly' : `server error ${r.status}`), { status: r.status })
        age = Number(r.headers.get('age')) * 1000 || 0
        return r.json()
      }
      const before = onScreen.current
      const day = wanted ?? chosen.current ?? ''
      let isGone = false
      if (wanted || !before) setError(null)
      try {
        const data = await ask(day).catch(async (err) => {
          if (wanted || !day || err.status !== 404) throw err
          const nearest = await ask('')
          // One 404 can also come from an empty answer of the vendor.
          if (!nearest.expirationDates?.length || nearest.expirationDates.some((d) => toIsoDate(d) === day)) throw err
          isGone = true
          return nearest
        })
        if (over) return
        if (data.expirationDates?.length) {
          const got = take(data, before, !wanted)
          const [was, is] = [before, got].map((f) => toIsoDate(f?.chain.currentExpiry, ''))
          onScreen.current = got
          setFigures(got)
          setNone(false)
          setRenewError(null)
          if (wanted || isGone) chosen.current = wanted
          if (wanted) setMoved(null)
          else if (was && was !== is) {
            setMoved({ from: was, to: is, isGone })
            setError(null) // It says that `was` is still shown.
          }
        } else if (before) {
          throw new Error('the answer holds no options')
        } else {
          setNone(true)
        }
        next.current = { at: Date.now() + COPY_MS - Math.min(Math.max(age, 0), COPY_MS) + PAUSE_MS, isAfterFailure: false }
      } catch (err: unknown) {
        if (over) return
        console.warn('[stock/options] fetch failed', ticker, err)
        const why = own.signal.aborted ? 'no answer' : err instanceof Error ? err.message : 'network error'
        if (wanted) setError(`${wanted} failed to load (${why}).`)
        else {
          next.current = { at: Date.now() + OPTIONS_RENEW_MS, isAfterFailure: true }
          if (before) setRenewError(why)
          else {
            setNone(false)
            setError(why)
          }
        }
      }
      running = null
      if (wanted) setWanted(null) // Runs this effect again.
      else plan()
    }

    const plan = () => {
      clearTimeout(timer)
      if (running || isIndex || document.hidden) return
      const wait = next.current.at - Date.now()
      // More than the longest wait: the clock was set back.
      if (wait <= 0 || wait > OPTIONS_RENEW_MS) void load()
      else timer = setTimeout(plan, wait)
    }
    /** A laptop can wake up before its network does. */
    const onOnline = () => {
      if (next.current.isAfterFailure) next.current.at = 0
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

  /** A click on the expiry on screen asks for nothing. It takes back a click whose answer is not here yet. */
  const pickExpiry = useCallback((day: string) => setWanted(day === toIsoDate(onScreen.current?.chain.currentExpiry, '') ? null : day), [])

  return { figures, none, error, renewError, moved, wantedExpiry: wanted, pickExpiry }
}
