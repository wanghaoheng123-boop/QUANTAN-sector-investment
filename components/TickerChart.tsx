'use client'

/** The price chart of the stock and sector pages, and the loading of its bars. */
import { useCallback, useEffect, useRef, useState } from 'react'
import dynamic from 'next/dynamic'
import type { KLineChartProps } from '@/components/KLineChart'
import { ChartErrorBoundary } from '@/components/ChartErrorBoundary'
import { DataFreshnessIndicator } from '@/components/DataFreshnessIndicator'
import { BAR_SIZE, isStockIntradayPollRange } from '@/lib/chartYahoo'
import { assertNotSynthetic } from '@/lib/synthetic'

const KLineChart = dynamic(() => import('@/components/KLineChart'), { ssr: false })

/** Bars of 1 to 5 minutes are asked for twice a minute, to stay near the live quote. */
const pollMs = (range: string) => (['1m', '3m', '5m'].includes(range) ? 30_000 : 60_000)
/** Longer than the server waits for Yahoo on most timeframes, shorter than the time to the next refresh. */
const ANSWER_WAIT_MS = 25_000
/** The route answers 404 when Yahoo has none. */
const NO_BARS = 'no bars in this period'

/** One answer of /api/chart, with the ticker and timeframe it was asked for. */
interface ChartBars extends Pick<KLineChartProps, 'candles' | 'before' | 'volumeUnit' | 'paidOut' | 'currency' | 'interval' | 'missingDay' | 'range'> {
  ticker: string
  cached: boolean
  /** When /api/chart gave this answer: a copy on the way can be older than the request. */
  loadedAt: Date
}

/** Loads the bars of one ticker and timeframe, again and again while `active`. A refresh that fails keeps them. */
export function useChartBars(ticker: string, range: string, active: boolean) {
  const [bars, setBars] = useState<ChartBars | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  /** The only request whose answer counts. */
  const current = useRef<AbortController | null>(null)

  const load = useCallback(async () => {
    current.current?.abort()
    const mine = new AbortController()
    current.current = mine
    const timer = setTimeout(() => mine.abort(), ANSWER_WAIT_MS)
    setLoading(true)
    try {
      // The browser may keep an answer for 30 s and longer: a refresh from its copy would hide a failure.
      // The CDN can still answer with a copy up to 90 s old, so `loadedAt` counts the age.
      const r = await fetch(`/api/chart/${encodeURIComponent(ticker)}?range=${encodeURIComponent(range)}`, { signal: mine.signal, cache: 'no-store' })
      if (r.status === 404) throw new Error(NO_BARS)
      if (!r.ok) throw new Error(`HTTP ${r.status}`)
      const data = await r.json()
      if (current.current !== mine) return
      // I3: r.json() is `any`, so this is where invented bars could still get in.
      assertNotSynthetic(data, 'chart API response')
      assertNotSynthetic(data?.candles, 'chart API candles')
      assertNotSynthetic(data?.before, 'chart API older bars')
      if (data?.error) throw new Error(typeof data.error === 'string' ? data.error : 'Chart data unavailable')
      if (!data?.candles?.length) throw new Error(NO_BARS)
      setBars({
        ticker, range, candles: data.candles, before: data.before, volumeUnit: data.volumeUnit, paidOut: data.paidOut, currency: data.currency ?? null, interval: data.interval ?? null,
        missingDay: data.missingDay ?? null, cached: data._cached === true,
        loadedAt: new Date(Date.now() - 1000 * Math.max(0, parseInt(r.headers.get('age') ?? '', 10) || 0)),
      })
      setError(null)
    } catch (e) {
      if (current.current !== mine) return
      console.error(`[Chart] ${ticker} ${range}:`, e)
      setError(mine.signal.aborted ? `no answer in ${ANSWER_WAIT_MS / 1000} s` : (e instanceof Error && e.message) || 'Chart fetch failed')
      // Bars of another timeframe must not stand under this one's name.
      setBars((kept) => (kept?.range === range ? kept : null))
    } finally {
      clearTimeout(timer)
      if (current.current === mine) setLoading(false)
    }
  }, [ticker, range])

  useEffect(() => {
    if (!active) return
    load()
    const poll = isStockIntradayPollRange(range) ? setInterval(load, pollMs(range)) : undefined
    return () => {
      clearInterval(poll)
      current.current?.abort()
      current.current = null
    }
  }, [active, range, load])

  return { ticker, range, bars: bars?.ticker === ticker ? bars : null, error, loading, reload: load }
}

interface TickerChartProps extends Pick<KLineChartProps, 'color' | 'indicators'> {
  chart: ReturnType<typeof useChartBars>
  title: string
  /** The unit of the prices, where the page knows it. Otherwise the one the bars came with. */
  currency?: string
  quoteDegraded: boolean
}

export function TickerChart({ chart, title, currency, color, indicators, quoteDegraded }: TickerChartProps) {
  const { ticker, range, bars, error, loading, reload } = chart
  const retry = (
    <button
      type="button"
      aria-disabled={loading}
      onClick={() => { if (!loading) reload() }}
      className="px-3 py-1.5 rounded-lg bg-slate-800 border border-slate-700 text-slate-300 text-xs hover:border-cyan-500/40 hover:text-cyan-400"
    >
      {loading ? 'Retrying…' : 'Retry chart'}
    </button>
  )
  const failed = bars && error
  return (
    <div className="bg-slate-900/60 rounded-2xl border border-slate-800 p-4 shadow-xl">
      <div className="flex items-center justify-between mb-3 flex-wrap gap-2">
        <span className="text-sm font-semibold text-white">{ticker} · {title}</span>
        <div className="flex items-center gap-3 text-xs text-slate-400 font-mono">
          {isStockIntradayPollRange(range) && (
            <span className="text-green-400/60">● REFRESHES EVERY {pollMs(range) / 1000}s</span>
          )}
          {/* Announced, unlike the price itself: reading out every tick would be noise. */}
          {quoteDegraded && <span role="status" className="text-amber-400/70">QUOTE DEGRADED</span>}
          {bars && bars.range !== range && <span>{bars.range} on show · Loading {range}…</span>}
          {bars?.interval && BAR_SIZE[bars.interval] && <span>{BAR_SIZE[bars.interval]} BARS</span>}
          {bars?.cached && <DataFreshnessIndicator cached label="chart" />}
        </div>
      </div>
      <div className={failed ? 'mb-3 flex items-center justify-between gap-3 rounded-lg border border-amber-500/30 bg-amber-950/20 px-3 py-2' : undefined}>
        {/* Always there: a screen reader announces a change in a status, not the arrival of one. */}
        <p role="status" className="text-xs text-amber-200/90">
          {failed && `Refresh failed (${error}). These ${bars.range} bars were loaded ${bars.loadedAt.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}.`}
        </p>
        {failed && bars.range === range && retry}
      </div>
      {bars ? (
        <ChartErrorBoundary label={ticker} fallbackHeight={480}>
          <KLineChart
            candles={bars.candles}
            before={bars.before}
            volumeUnit={bars.volumeUnit}
            paidOut={bars.paidOut}
            color={color}
            ticker={ticker}
            currency={currency ?? bars.currency}
            interval={bars.interval}
            missingDay={bars.missingDay}
            range={bars.range}
            hideTimeframeSelector
            showRSI
            indicators={indicators}
          />
        </ChartErrorBoundary>
      ) : loading ? (
        <div className="h-[480px] bg-slate-800/20 rounded-xl animate-pulse flex items-center justify-center border border-slate-800/50">
          <span className="text-slate-400 text-sm">Loading chart data…</span>
        </div>
      ) : (
        <div className="h-[480px] bg-slate-800/10 rounded-xl flex flex-col items-center justify-center gap-3 border border-dashed border-amber-500/30">
          <span className="text-amber-400/90 text-sm font-medium">Chart unavailable</span>
          <p className="text-slate-400 text-xs font-mono max-w-md text-center px-4">{error}</p>
          {retry}
        </div>
      )}
    </div>
  )
}
