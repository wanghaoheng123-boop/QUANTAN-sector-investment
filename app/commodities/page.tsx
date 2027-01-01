'use client'

import { UI_LOCALE, formatEtDateTime, formatSignedPoints } from '@/lib/format'
import { LocalTime } from '@/components/LocalTime'
import { newestTrade, tradeNote } from '@/lib/liveQuoteState'
import { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { COMMODITY_INSTRUMENTS, CommodityCategory } from '@/lib/commodities'
import WatchlistButton from '@/components/WatchlistButton'

interface Quote {
  ticker: string
  price: number
  // Q-145: nullable — /api/prices sends null for a field Yahoo omitted.
  change: number | null
  changePct: number | null
  volume: number | null
  quoteTime?: string | null
}

const CATEGORY_ORDER: CommodityCategory[] = ['broad', 'energy', 'metals', 'agriculture', 'volatility']

export default function CommoditiesPage() {
  const [quotes, setQuotes] = useState<Record<string, Quote>>({})
  const [filter, setFilter] = useState<CommodityCategory | 'ALL'>('ALL')
  const [lastUpdate, setLastUpdate] = useState<Date | null>(null)
  /** Q-140 (I2): a failed poll is said; the last good prices are marked as such. */
  const [fetchFailed, setFetchFailed] = useState(false)

  const tickers = useMemo(() => COMMODITY_INSTRUMENTS.map((c) => c.ticker), [])

  // Phase 14 wave 20: AbortSignal-aware poll + structured catch logging.
  // Prior silent `catch { /* network */ }` made transient failures invisible.
  const fetchPrices = useCallback(async (signal?: AbortSignal) => {
    try {
      const q = tickers.map(encodeURIComponent).join(',')
      const res = await fetch(`/api/prices?tickers=${q}`, { signal })
      if (signal?.aborted) return
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const data = await res.json()
      if (signal?.aborted) return
      // Q-185: no price for any ticker is a failed refresh; keep the last good ones.
      if (!data.quotes?.length) throw new Error('no ticker was priced')
      setFetchFailed(false)
      if (data.quotes) {
        const map: Record<string, Quote> = {}
        data.quotes.forEach((row: Quote) => {
          map[row.ticker] = row
        })
        setQuotes(map)
        setLastUpdate(new Date())
      }
    } catch (err) {
      if (signal?.aborted || (err instanceof DOMException && err.name === 'AbortError')) return
      console.warn('[commodities] fetch failed', err)
      setFetchFailed(true)
    }
  }, [tickers])

  useEffect(() => {
    let activeController = new AbortController()
    void fetchPrices(activeController.signal)
    const id = setInterval(() => {
      activeController.abort()
      activeController = new AbortController()
      void fetchPrices(activeController.signal)
    }, 20_000)
    return () => {
      clearInterval(id)
      activeController.abort()
    }
  }, [fetchPrices])

  // Phase 14 wave 20: spread BEFORE sort. Prior code: when filter === 'ALL',
  // `list = COMMODITY_INSTRUMENTS` and `list.sort()` mutated the IMPORTED
  // module constant. Any other consumer reading COMMODITY_INSTRUMENTS in
  // any order other than ticker-ascending would silently get re-sorted data
  // after this page mounted once.
  const rows = useMemo(() => {
    const list =
      filter === 'ALL' ? COMMODITY_INSTRUMENTS : COMMODITY_INSTRUMENTS.filter((c) => c.category === filter)
    return [...list].sort((a, b) => a.ticker.localeCompare(b.ticker, UI_LOCALE))
  }, [filter])

  const newest = newestTrade(Object.values(quotes))

  return (
    <div className="min-h-screen max-w-7xl mx-auto px-4 py-10 space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold text-white tracking-tight">Commodities & futures proxies</h1>
          <p className="text-slate-400 text-sm mt-2 max-w-2xl leading-relaxed">
            ETF and ETP proxies for energy, metals, and agriculture. Use charts on each symbol page; verify roll yield and tax treatment with your desk before sizing.
          </p>
        </div>
        <div className="text-xs text-slate-400 font-mono">
          {lastUpdate ? <>Last update <LocalTime value={lastUpdate} /></> : fetchFailed ? 'Prices failed to load' : 'Loading…'}
          {newest && <div className="mt-1">{`Newest trade · ${formatEtDateTime(newest)}`}</div>}
          {fetchFailed && lastUpdate && (
            <div role="status" className="text-amber-400 mt-1">Latest poll failed — showing the last successful update.</div>
          )}
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => setFilter('ALL')}
          className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
            filter === 'ALL' ? 'bg-amber-600/20 border-amber-500/40 text-amber-200' : 'border-slate-700 text-slate-400 hover:bg-slate-800'
          }`}
        >
          All
        </button>
        {CATEGORY_ORDER.filter((c) => c !== 'volatility').map((c) => (
          <button
            key={c}
            type="button"
            onClick={() => setFilter(c)}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium border capitalize transition-colors ${
              filter === c ? 'bg-amber-600/20 border-amber-500/40 text-amber-200' : 'border-slate-700 text-slate-400 hover:bg-slate-800'
            }`}
          >
            {c}
          </button>
        ))}
      </div>

      <div className="rounded-2xl border border-slate-800 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-800 bg-slate-900/80 text-left text-xs uppercase tracking-wider text-slate-400">
                <th className="px-1.5 min-[360px]:px-2 sm:px-4 py-3">Symbol</th>
                <th className="px-1.5 min-[360px]:px-2 sm:px-4 py-3">Name</th>
                <th className="px-1.5 min-[360px]:px-2 sm:px-4 py-3 hidden md:table-cell">Category</th>
                <th className="px-1.5 min-[360px]:px-2 sm:px-4 py-3 text-right font-mono">Last</th>
                <th className="px-1.5 min-[360px]:px-2 sm:px-4 py-3 text-right font-mono">Chg %</th>
                <th className="px-1.5 min-[360px]:px-2 sm:px-4 py-3 text-right hidden sm:table-cell font-mono">Volume</th>
                <th className="px-1.5 min-[360px]:px-2 sm:px-4 py-3">Watch</th>
                <th className="px-1.5 min-[360px]:px-2 sm:px-4 py-3">Chart</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((c) => {
                const q = quotes[c.ticker]
                const pct = q?.changePct ?? null
                const up = pct != null && pct >= 0
                return (
                  <tr key={c.ticker} className="border-b border-slate-800/80 hover:bg-slate-900/40">
                    <td className="px-1.5 min-[360px]:px-2 sm:px-4 py-3">
                      <span className="font-mono font-semibold text-white">{c.ticker}</span>
                    </td>
                    <td className="px-1.5 min-[360px]:px-2 sm:px-4 py-3 text-slate-300 max-w-[6rem] min-[360px]:max-w-[7rem] sm:max-w-[200px]">
                      <div className="sm:truncate" title={c.description}>
                        {c.name}
                      </div>
                      <div className="text-xs text-slate-400 line-clamp-2 sm:block sm:truncate">{c.benchmarkNote}</div>
                    </td>
                    <td className="px-1.5 min-[360px]:px-2 sm:px-4 py-3 hidden md:table-cell capitalize text-slate-400">{c.category}</td>
                    <td className="px-1.5 min-[360px]:px-2 sm:px-4 py-3 text-right font-mono text-white">
                      {q ? q.price.toFixed(2) : '—'}
                      {lastUpdate && <div className="text-[10px] text-slate-400">{tradeNote(q, newest)}</div>}
                    </td>
                    <td
                      className={`px-1.5 min-[360px]:px-2 sm:px-4 py-3 text-right font-mono ${pct != null ? (up ? 'text-emerald-400' : 'text-red-400') : 'text-slate-400'}`}
                    >
                      {formatSignedPoints(pct)}
                    </td>
                    <td className="px-1.5 min-[360px]:px-2 sm:px-4 py-3 text-right font-mono text-slate-400 hidden sm:table-cell">
                      {q && q.volume ? `${(q.volume / 1e6).toFixed(2)}M` : '—'}
                    </td>
                    <td className="px-1.5 min-[360px]:px-2 sm:px-4 py-3">
                      <WatchlistButton ticker={c.ticker} iconOnly className="!px-2 !py-1" />
                    </td>
                    <td className="px-1.5 min-[360px]:px-2 sm:px-4 py-3">
                      <Link
                        href={`/stock/${c.ticker.toLowerCase()}`}
                        className="text-blue-400 hover:text-blue-300 text-xs font-medium"
                      >
                        Open →
                      </Link>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}
