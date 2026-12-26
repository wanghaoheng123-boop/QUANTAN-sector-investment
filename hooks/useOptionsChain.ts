'use client'

import { useEffect, useRef, useState } from 'react'
import { toIsoDate } from '@/lib/format'
import type { EnrichedChain } from '@/lib/options/chain'
import type { UnusualFlowItem } from '@/lib/options/flow'
import type { GexResult } from '@/lib/options/gex'

/** How long the figures stay on screen before they are asked for again. The CDN keeps an answer as long (`s-maxage=300`). */
export const OPTIONS_RENEW_MS = 5 * 60_000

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
 * A renewal is due five minutes after this browser last asked. It does not go by `fetchedAt`: a copy
 * from the CDN can arrive older than that, and would be asked for again without end.
 */
export function useOptionsChain(ticker: string, open: boolean) {
  const [figures, setFigures] = useState<OptionsFigures | null>(null)
  /** The vendor lists no options for this ticker. */
  const [none, setNone] = useState(false)
  /** The expiry a click asked for, until its answer is here (Q-237). An answer holds one expiry. */
  const [wanted, setWanted] = useState<string | null>(null)
  /** Why the first load, or the chosen expiry, did not arrive (Q-140 B2: an outage is not "no options"). */
  const [error, setError] = useState<string | null>(null)
  /** Why the last renewal did not arrive. The figures on screen are the ones before it. */
  const [renewError, setRenewError] = useState<string | null>(null)
  /** The expiry that was on screen until the vendor stopped listing it. */
  const [goneExpiry, setGoneExpiry] = useState<string | null>(null)

  const onScreen = useRef<OptionsFigures | null>(null)
  const askedAt = useRef(0)

  useEffect(() => {
    if (!open) return
    let timer: ReturnType<typeof setTimeout> | undefined
    let running: AbortController | null = null
    let empty = false

    const load = async () => {
      const own = new AbortController()
      running = own
      const sentAt = Date.now()
      const ask = (day: string) => fetch(`/api/options/${encodeURIComponent(ticker)}?date=${day}`, { cache: 'no-store', signal: own.signal })
      const before = onScreen.current
      if (wanted || !before) setError(null)
      setNone(false)
      try {
        const shown = toIsoDate(before?.chain.currentExpiry, '')
        let gone: string | null = null
        let r = await ask(wanted ?? shown)
        if (r.status === 404 && !wanted && shown) {
          gone = shown
          r = await ask('')
        }
        // 422: an index. Our route offers no options for it, and its answer lists no expiry.
        if (!r.ok && r.status !== 422) throw new Error(r.status === 429 ? 'too many requests — try again shortly' : `server error ${r.status}`)
        const data = await r.json()
        if (own.signal.aborted) return
        if (data.expirationDates?.length) {
          const next: OptionsFigures = {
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
          onScreen.current = next
          setFigures(next)
          setError(null)
          setRenewError(null)
          if (gone || wanted) setGoneExpiry(gone)
        } else if (before) {
          throw new Error('the answer holds no options')
        } else {
          empty = true
          setNone(true)
        }
        askedAt.current = sentAt
      } catch (err: unknown) {
        if (own.signal.aborted) return
        console.warn('[stock/options] fetch failed', ticker, err)
        const why = err instanceof Error ? err.message : 'network error'
        if (wanted) setError(`${wanted} failed to load (${why}).`)
        else {
          askedAt.current = sentAt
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
      const age = Date.now() - askedAt.current
      // Below 0: the clock was set back.
      if (age < 0 || age >= OPTIONS_RENEW_MS) void load()
      else timer = setTimeout(plan, OPTIONS_RENEW_MS - age)
    }

    document.addEventListener('visibilitychange', plan)
    if (wanted || !onScreen.current) void load()
    else plan()
    return () => {
      document.removeEventListener('visibilitychange', plan)
      clearTimeout(timer)
      running?.abort()
    }
  }, [ticker, open, wanted])

  return { figures, none, error, renewError, goneExpiry, wantedExpiry: wanted, pickExpiry: setWanted }
}
