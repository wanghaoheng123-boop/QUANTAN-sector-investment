'use client'

import { useCallback, useEffect, useState } from 'react'
import type { QuantLabPayload, QuantLabSubTab } from '@/components/stock/quantlab/types'
import { QUANT_LAB_DEFAULT_QUERY } from '@/components/stock/quantlab/constants'

export type QuantLabAdvMetrics = {
  winRate252d: number | null
  betaVsSpyLogReturns: number | null
  betaStandardError: number | null
  correlationVsSpy1y: number | null
  payouts: {
    /** Of a year: the ex-dividend days, and the sum as a fraction of the latest price. */
    year: { from: string; to: string; days: number; ofPrice: number } | null
    newest: string | null
    /** Only if it is far above what the list adds up to. */
    yahooYield: number | null
    /** Yahoo's yield could not be asked for. */
    noQuote: boolean
    /** Set if the latest price is weeks old. Nothing else is then. */
    noPriceSince: string | null
  } | null
  avgVolume3m: number | null
  volumeUnit: string | null
  note?: string
}

export function useQuantLabFundamentals(ticker: string, sub: QuantLabSubTab) {
  const [data, setData] = useState<QuantLabPayload | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [summaryOpen, setSummaryOpen] = useState(false)

  const [wacc, setWacc] = useState(0.09)
  const [tg, setTg] = useState(0.025)
  const [gBear, setGBear] = useState(0.02)
  const [gBase, setGBase] = useState(0.05)
  const [gBull, setGBull] = useState(0.09)

  const [adv, setAdv] = useState<QuantLabAdvMetrics | null>(null)
  const [advLoading, setAdvLoading] = useState(false)
  /** Why there are no extended analytics, as a sentence (Q-140); null when they came. */
  const [advError, setAdvError] = useState<string | null>(null)
  const [advFetched, setAdvFetched] = useState(false)

  const [kellyP, setKellyP] = useState(0.55)
  const [kellyWin, setKellyWin] = useState(1.2)
  const [kellyLoss, setKellyLoss] = useState(1)

  const buildQuery = useCallback(
    () => `wacc=${wacc}&tg=${tg}&gBear=${gBear}&gBase=${gBase}&gBull=${gBull}`,
    [wacc, tg, gBear, gBase, gBull],
  )

  const fetchPayload = useCallback(
    async (queryString: string) => {
      setLoading(true)
      setErr(null)
      try {
        const r = await fetch(`/api/fundamentals/${encodeURIComponent(ticker)}?${queryString}`)
        const j = await r.json().catch(() => null)
        if (!r.ok || !j) {
          // Rate limit: { error: code, message }. Outage: { error: { code, message } }. Bad request: { error }.
          const reason = [j?.message, j?.error?.message, j?.error, !r.ok && r.statusText].find((s) => s && typeof s === 'string')
          throw new Error(reason || 'Load failed')
        }
        setData(j)
      } catch (e) {
        setErr(e instanceof Error ? e.message : 'Load failed')
        setData(null)
      } finally {
        setLoading(false)
      }
    },
    [ticker],
  )

  useEffect(() => {
    setWacc(0.09)
    setTg(0.025)
    setGBear(0.02)
    setGBase(0.05)
    setGBull(0.09)
    setAdv(null)
    setAdvError(null)
    setAdvFetched(false)
    fetchPayload(QUANT_LAB_DEFAULT_QUERY)
  }, [ticker, fetchPayload])

  const refresh = () => {
    setAdvFetched(false)
    void fetchPayload(buildQuery())
  }

  useEffect(() => {
    if (sub !== 'technicals' || advFetched) return
    setAdvFetched(true)
    setAdvLoading(true)
    setAdv(null)
    setAdvError(null)
    fetch(`/api/analytics/${encodeURIComponent(ticker)}`)
      .then(async (r) => {
        // A 502 used to set nothing, leaving an empty box with no reason.
        const j = r.ok || r.status === 404 ? await r.json() : null
        // No failure: Yahoo has no price history of this symbol, and the route says so.
        if (r.status === 404 && typeof j?.error === 'string') setAdvError(`${j.error}.`)
        else if (!r.ok) throw new Error(r.status === 429 ? 'too many requests — try again shortly' : `server error ${r.status}`)
        else if (j.error) throw new Error(typeof j.error === 'string' ? j.error : 'the analytics service reported an error')
        else
          setAdv({
            winRate252d: j.winRate252d ?? null,
            betaVsSpyLogReturns: j.betaVsSpyLogReturns ?? null,
            betaStandardError: j.betaStandardError ?? null,
            correlationVsSpy1y: j.correlationVsSpy1y ?? null,
            payouts: j.payouts ?? null,
            avgVolume3m: j.avgVolume3m ?? null,
            volumeUnit: j.volumeUnit ?? null,
            note: j.note,
          })
      })
      .catch((fetchErr) => {
        console.warn('[QuantLabPanel] advanced metrics fetch failed for', ticker, fetchErr)
        setAdvError(`Extended analytics failed to load (${fetchErr instanceof Error ? fetchErr.message : 'network error'}).`)
      })
      .finally(() => setAdvLoading(false))
  }, [sub, ticker, advFetched])

  return {
    data,
    err,
    loading,
    summaryOpen,
    setSummaryOpen,
    wacc,
    setWacc,
    tg,
    setTg,
    gBear,
    setGBear,
    gBase,
    setGBase,
    gBull,
    setGBull,
    adv,
    advLoading,
    advError,
    kellyP,
    setKellyP,
    kellyWin,
    setKellyWin,
    kellyLoss,
    setKellyLoss,
    buildQuery,
    fetchPayload,
    refresh,
  }
}
