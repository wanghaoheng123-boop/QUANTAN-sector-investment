'use client'

import { bootQuoteFrom, FAILED_REASON, mergeSectorBoot, mergeSectorTick, type SectorQuoteState } from '@/lib/liveQuoteState'
import { QuoteChangeLine, QuoteUnavailable, StreamStatusPill } from '@/components/QuoteHeadline'
import { useState, useEffect, useMemo, use } from 'react'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import dynamic from 'next/dynamic'
import { PanelSpinner } from '@/components/PanelSpinner'
import SessionMoveCard from '@/components/SessionMoveCard'
const DarkPoolPanel = dynamic(() => import('@/components/DarkPoolPanel'), {
  ssr: false,
  loading: () => <PanelSpinner label="short interest" />,
})
const NewsFeed = dynamic(() => import('@/components/NewsFeed'), {
  ssr: false,
  loading: () => <PanelSpinner label="news" />,
})
import WatchlistButton from '@/components/WatchlistButton'
import { SECTORS, getSectorBySlug } from '@/lib/sectors'
import type { DarkPoolAnalysis } from '@/lib/darkpool'
import { sessionMoveFor } from '@/lib/sessionMoves'
import { tradingDefaultEmaFlags } from '@/lib/chartEma'
import { STOCK_CHART_RANGES } from '@/lib/chartYahoo'
import { formatCompactNumber, formatCurrency, formatQuoteAge } from '@/lib/format'
import { TickerChart, useChartBars } from '@/components/TickerChart'
import { DashboardGuide } from '@/components/DashboardGuide'
import { MetricTooltip } from '@/components/MetricTooltip'
import { DataFreshnessIndicator } from '@/components/DataFreshnessIndicator'
import { useLiveQuote } from '@/hooks/useLiveQuote'

const SECTOR_MAIN_TABS = [
  ['chart', 'Chart'],
  ['darkpool', 'Short Interest'],
  ['news', 'News'],
] as const

export default function SectorPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = use(params)
  const sector = getSectorBySlug(slug)
  if (!sector) notFound()

  // Q-145: every field Yahoo may omit is nullable and renders "—", never 0.
  const [quote, setQuote] = useState<SectorQuoteState | null>(null)
  // Q-145 (red-team R2): why there is no price, when the boot fetch says so.
  const [quoteMissing, setQuoteMissing] = useState<string | null>(null)
  const [darkPoolApiData, setDarkPoolApiData] = useState<DarkPoolAnalysis | null>(null)
  const [darkPoolApiLoading, setDarkPoolApiLoading] = useState(false)
  const [darkPoolApiError, setDarkPoolApiError] = useState<string | null>(null)
  const [activeTab, setActiveTab] = useState('chart')
  const [activeRange, setActiveRange] = useState('6M')
  const [quoteError, setQuoteError] = useState<string | null>(null)
  const chart = useChartBars(sector.etf, activeRange, activeTab === 'chart')

  // Phase 14 wave 37 — REAL-TIME QUOTE STREAM (replaces 15 s polling).
  //
  // Same pattern as app/stock/[ticker]/page.tsx wave 36: a one-shot REST
  // boot fetch populates the UI on first render (typical SSE first-event
  // latency: 1-2 s), then `useLiveQuote(sector.etf)` takes over via SSE.
  //
  // Why keep the REST boot path? SSE first-event arrival is bounded only
  // by the upstream Yahoo fetch — if Yahoo is slow we'd otherwise paint a
  // blank header for several seconds. The boot fetch gives instant feedback.
  useEffect(() => {
    const controller = new AbortController()
    fetch(`/api/prices?tickers=${encodeURIComponent(sector.etf)}`, { signal: controller.signal })
      .then((r) => {
        if (!r.ok) return Promise.reject(new Error(`HTTP ${r.status}`))
        return r.json()
      })
      .then((data) => {
        if (controller.signal.aborted) return
        const boot = bootQuoteFrom<SectorQuoteState & { ticker: string }>(data, sector.etf)
        if (boot.kind === 'priced') {
          setQuote((prev) => mergeSectorBoot(prev, boot.quote))
          setQuoteError(null)
          setQuoteMissing(null)
        } else {
          setQuoteMissing(boot.reason)
        }
      })
      .catch((e) => {
        if (controller.signal.aborted || (e instanceof DOMException && e.name === 'AbortError')) return
        setQuoteError(e instanceof Error ? e.message : 'Quote unavailable')
        setQuoteMissing(FAILED_REASON)
      })
    return () => controller.abort()
  }, [sector.etf])

  // SSE subscription: real-time quote updates.
  const live = useLiveQuote(sector.etf)

  // Merge live quote into the page's quote state. Preserves the volume /
  // 52w / pe fields from the boot REST fetch (SSE payloads carry just
  // price / change / volume / marketOpen).
  useEffect(() => {
    const tick = live.quote
    if (!tick) return
    // Q-145: the whole transition is mergeSectorTick — a tick without a change
    // is "—", never 0 and never the previous change; the quote time is the
    // VENDOR's stamp (Q-101), never this server's emit time.
    setQuote((prev) => mergeSectorTick(prev, tick))
    setQuoteError(null)
    setQuoteMissing(null)
  }, [live.quote])

  useEffect(() => {
    if (activeTab !== 'darkpool') return
    const controller = new AbortController()
    setDarkPoolApiLoading(true)
    setDarkPoolApiData(null)
    setDarkPoolApiError(null)
    fetch(`/api/darkpool/${encodeURIComponent(sector.etf)}`, { signal: controller.signal })
      // Q-140: a non-2xx body ({error}) used to be stored as the analysis, and
      // the panel then read `apiData.quote.price` on undefined.
      .then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json() })
      .then((data) => {
        if (controller.signal.aborted) return
        setDarkPoolApiData(data)
        setDarkPoolApiLoading(false)
      })
      .catch((err) => {
        if (controller.signal.aborted || (err instanceof DOMException && err.name === 'AbortError')) return
        // Phase 13 S2 fix (F5.4): dark-pool fetch failure now diagnosable.
        console.warn('[sector] dark-pool fetch failed for', sector.etf, err)
        setDarkPoolApiError('Short-interest data failed to load; try again shortly.')
        setDarkPoolApiLoading(false)
      })
    return () => controller.abort()
  }, [sector.etf, activeTab])

  const move = useMemo(() => sessionMoveFor(sector.etf, quote), [quote, sector.etf])

  const sectorIndicators = useMemo(
    () => ({
      ...tradingDefaultEmaFlags(),
      vwap: false,
      bollingerBands: false,
      fibonacci: false,
      volSma: true,
    }),
    []
  )

  // newsMarkers removed — live news headlines now shown in NewsFeed panel below chart


  return (
    <div className="min-h-screen">
      {/* Sector Header */}
      <div
        className="border-b border-slate-800 py-8"
        style={{ background: `linear-gradient(180deg, ${sector.color}08 0%, transparent 100%)` }}
      >
        <div className="max-w-7xl mx-auto px-4">
          <div className="flex items-start justify-between flex-wrap gap-4">
            <div className="flex items-center gap-4">
              <div
                className="w-12 h-12 shrink-0 rounded-xl flex items-center justify-center text-2xl shadow-lg"
                style={{ backgroundColor: `${sector.color}20`, border: `1px solid ${sector.color}40` }}
              >
                {sector.icon}
              </div>
              <div>
                <div className="flex items-center gap-2 mb-0.5">
                  <Link href="/" className="text-xs text-slate-400 hover:text-slate-200">Markets</Link>
                  <span className="text-slate-700 text-xs" aria-hidden="true">/</span>
                  <span className="text-xs" style={{ color: sector.color }}>{sector.name}</span>
                </div>
                <h1 className="text-2xl font-bold text-white">{sector.name} Sector</h1>
                <p className="text-sm text-slate-400 mt-0.5">{sector.description}</p>
              </div>
            </div>
            <div className="flex items-start gap-6">
              <WatchlistButton ticker={sector.etf} className="shrink-0" />
              {quote ? (
                <div className="text-right">
                  <div className="text-2xl font-bold text-white font-mono">{formatCurrency(quote.price)}</div>
                  <QuoteChangeLine change={quote.change} changePct={quote.changePct} />
                  <div className="text-xs text-slate-400 mt-1 font-mono">ETF: {sector.etf}</div>
                  {/* Phase 14 wave 37: real-time SSE stream status pill. */}
                  <div className="flex items-center justify-end gap-2 mt-1">
                    <StreamStatusPill quote={quote} connected={live.connected} supported={live.supported} error={live.error} />
                    <span className="text-[10px] text-slate-400">{formatQuoteAge(quote)}</span>
                  </div>
                </div>
              ) : quoteMissing ? (
                <QuoteUnavailable reason={quoteMissing} />
              ) : (
                <div className="space-y-2 text-right w-32">
                  <div className="h-7 bg-slate-800 rounded animate-pulse" />
                  <div className="h-5 bg-slate-800 rounded animate-pulse" />
                </div>
              )}
            </div>
          </div>

          {/* Quick stats */}
          {quote && (
            <div className="flex flex-wrap gap-4 mt-4 text-xs text-slate-400">
              <span className="flex items-center">
                52W High: <span className="text-white font-mono ml-1">{formatCurrency(quote.high52w)}</span>
                <MetricTooltip metricKey="high52w" compact />
              </span>
              <span className="flex items-center">
                52W Low: <span className="text-white font-mono ml-1">{formatCurrency(quote.low52w)}</span>
                <MetricTooltip metricKey="low52w" compact />
              </span>
              <span className="flex items-center">
                P/E: <span className="text-white font-mono ml-1">{quote.pe != null ? `${quote.pe.toFixed(1)}×` : '—'}</span>
                <MetricTooltip metricKey="pe" compact />
              </span>
              <span className="flex items-center">
                Vol: <span className="text-white font-mono ml-1">{formatCompactNumber(quote.volume)}</span>
                <MetricTooltip metricKey="volume" compact />
              </span>
              <span className="flex flex-wrap items-center gap-2">
                <span className="flex items-center">
                  Top Holdings:
                  <MetricTooltip metricKey="topHoldings" compact />
                </span>
                {sector.topHoldings.map(h => (
                  <Link key={h} href={`/stock/${h.toLowerCase()}`}>
                    <span className="font-mono text-xs px-2 py-0.5 rounded-full bg-slate-800 text-slate-300 hover:bg-slate-700 hover:text-white transition-colors cursor-pointer border border-slate-700 shadow-sm">{h}</span>
                  </Link>
                ))}
              </span>
              <span className="flex items-center gap-1">
                <DataFreshnessIndicator quoteTime={quote.quoteTime ? Date.parse(quote.quoteTime) : null} compact calendar="us-equity" marketOpen={quote.marketOpen} />
                <span className="text-[10px]">data freshness</span>
              </span>
            </div>
          )}
        </div>
      </div>

      <div className="max-w-7xl mx-auto px-4 py-8 space-y-6">
        <div className="grid grid-cols-1 xl:grid-cols-3 gap-8">
          {/* Left: Chart + Tabs */}
          <div className="xl:col-span-2 space-y-6">
            {/* Tab navigation */}
            <div className="flex items-center justify-between">
              <div
                role="tablist"
                className="flex gap-1 bg-slate-900 rounded-lg p-1 border border-slate-800"
                onKeyDown={(e) => {
                  const tabs = SECTOR_MAIN_TABS.map(([t]) => t)
                  const idx = tabs.indexOf(activeTab as typeof tabs[number])
                  if (e.key === 'ArrowRight') { e.preventDefault(); setActiveTab(tabs[(idx + 1) % tabs.length]) }
                  if (e.key === 'ArrowLeft')  { e.preventDefault(); setActiveTab(tabs[(idx - 1 + tabs.length) % tabs.length]) }
                }}
              >
                {SECTOR_MAIN_TABS.map(([tab, label]) => (
                  <button
                    key={tab}
                    id={`tab-${tab}`}
                    type="button"
                    role="tab"
                    aria-selected={activeTab === tab}
                    aria-controls={`panel-${tab}`}
                    tabIndex={activeTab === tab ? 0 : -1}
                    onClick={() => setActiveTab(tab)}
                    className={`px-4 py-1.5 text-xs font-medium rounded-md transition-all ${
                      activeTab === tab
                        ? 'bg-slate-700 text-white'
                        : 'text-slate-400 hover:text-slate-300'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              {activeTab === 'chart' && (
                <div className="flex flex-wrap justify-end gap-1 bg-slate-900 rounded-lg p-1 border border-slate-800 max-w-[min(100%,42rem)]">
                  {STOCK_CHART_RANGES.map((r) => (
                    <button
                      key={r}
                      type="button"
                      onClick={() => setActiveRange(r)}
                      aria-pressed={activeRange === r}
                      className={`px-2 py-1 text-[11px] rounded-md transition-all ${
                        activeRange === r
                          ? 'bg-slate-700 text-white'
                          : 'text-slate-400 hover:text-slate-300'
                      }`}
                    >
                      {r}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Chart tab */}
            {activeTab === 'chart' && (
              <TickerChart chart={chart} title="Candlestick Chart" currency="USD" color={sector.color} indicators={sectorIndicators} quoteDegraded={quoteError !== null} />
            )}

            {/* Short Interest tab */}
            {activeTab === 'darkpool' && (
              <div role="tabpanel" id="panel-darkpool" aria-labelledby="tab-darkpool">
                <DarkPoolPanel
                  ticker={sector.etf}
                  apiData={darkPoolApiData}
                  apiLoading={darkPoolApiLoading}
                  apiError={darkPoolApiError}
                />
              </div>
            )}

            {/* News tab */}
            {activeTab === 'news' && (
              <div role="tabpanel" id="panel-news" aria-labelledby="tab-news">
                <h3 className="text-sm font-semibold text-slate-300 mb-4">
                  {sector.name} Sector — Latest News
                </h3>
                <NewsFeed sector={sector.slug} color={sector.color} />
              </div>
            )}
          </div>

          {/* Right: session move + other sectors */}
          <div className="space-y-6">
            {/* Session move (Q-135: a measurement, not a signal) */}
            {move && (
              <div>
                <h3 className="text-xs font-medium text-slate-400 uppercase tracking-widest mb-3">
                  Session vs prior close (Yahoo)
                </h3>
                <SessionMoveCard move={move} />
              </div>
            )}

            {/* Related Sectors */}
            <div>
              <h3 className="text-xs font-medium text-slate-400 uppercase tracking-widest mb-3">Other Sectors</h3>
              <div className="space-y-2">
                {SECTORS.filter(s => s.slug !== sector.slug).slice(0, 5).map(s => (
                  <Link key={s.slug} href={`/sector/${s.slug}`}>
                    <div className="flex items-center justify-between p-3 rounded-xl border border-slate-800 hover:border-slate-700 hover:bg-slate-800/30 transition-all group">
                      <div className="flex items-center gap-2.5">
                        <span className="text-sm">{s.icon}</span>
                        <div>
                          <div className="text-xs font-medium text-white">{s.name}</div>
                          <div className="text-xs text-slate-400 font-mono">{s.etf}</div>
                        </div>
                      </div>
                      <span className="text-slate-400 group-hover:text-slate-200 text-xs transition-colors">→</span>
                    </div>
                  </Link>
                ))}
              </div>
            </div>
          </div>
        </div>

        {/* Q-171: the guide sits BELOW the data, so it no longer puts ~1.5 screens of
            prose between a phone reader and the first number. It is collapsed
            until the user opens it. (/desk still has its guide above the table;
            moving that is Q-160's job and is not done here.) */}
        {/* Onboarding guide for sector detail */}
        <DashboardGuide
          pageKey={`sector-${sector.slug}`}
          title={`${sector.name} (${sector.etf})`}
          summary={`${sector.description}. Use the chart for trend and the right column for today\u2019s session move.`}
          sections={[
            {
              title: 'Chart tab — what to look at',
              body: (
                <p>
                  Top panel = price (candlesticks). Below: <strong>RSI</strong> (overbought/oversold), <strong>MACD</strong> (trend momentum), <strong>ATR</strong> (volatility).
                  Hover crosshair shows OHLCV at any bar.
                </p>
              ),
            },
            {
              title: 'Short Interest tab — what is measured and what is not',
              body: (
                <p>
                  <strong>Measured:</strong> average daily volume, and short interest, days to cover and float where Yahoo publishes them. For sector ETFs it usually does not, so those fields show &mdash;.
                  {' '}<strong>Not measured:</strong> off-exchange (dark-pool) volume and trades. This data source does not publish them.
                </p>
              ),
            },
            {
              // Q-135: this described a composite BUY/SELL/HOLD signal with a
              // "Confidence %" that nothing on this page computes or renders.
              title: 'Right column — session move',
              body: (
                <p>
                  How far the sector ETF has moved today versus the prior close, from the latest Yahoo quote, with the quote&apos;s age.
                  It measures the move; it does not forecast a return and is not a trading signal.
                </p>
              ),
            },
            {
              // Red-team S1 (2026-10-17): this was "How to act" — trade setups
              // and a position-sizing rule, on a page whose signals Q-135
              // removed, and the kind of personal recommendation Q-083 gates.
              title: 'What this page is not',
              body: (
                <p>
                  Nothing here is a recommendation to buy or sell. The chart and indicators describe past prices and the session move describes today; none of it forecasts a return.
                  Research tooling, not investment advice.
                </p>
              ),
            },
          ]}
          legend={[
            { color: '#00d084', label: 'Green', meaning: 'candle closed above its open; session up vs prior close' },
            { color: '#ff6b7a', label: 'Red', meaning: 'candle closed below its open; session down vs prior close' },
            { color: '#fbbf24', label: 'Indicator overlay', meaning: 'EMA, MACD, ATR overlays on chart' },
          ]}
        />
      </div>
    </div>
  )
}
