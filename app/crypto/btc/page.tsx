'use client'

import { useState, useEffect, useMemo, useRef, useCallback } from 'react'
import BtcQuantLab from '@/components/crypto/BtcQuantLab'
import CryptoChartBoundary from '@/components/crypto/CryptoChartBoundary'
import BtcHeader from '@/components/crypto/BtcHeader'
import BtcTabBar from '@/components/crypto/BtcTabBar'
import BtcChartPanel from '@/components/crypto/BtcChartPanel'
import { useBtcCandles } from '@/components/crypto/hooks/useBtcCandles'
import { useBtcKlineWs } from '@/components/crypto/hooks/useBtcKlineWs'
import { useBtcPriceWs } from '@/components/crypto/hooks/useBtcPriceWs'
import {
  buildIndicatorConfig,
  btcDefaultEmaSelection,
  type ChartEmaKey,
  type ChartVisKey,
} from '@/lib/chartEma'

export default function BtcPage() {
  const [activeTab, setActiveTab] = useState<'chart' | 'quant'>('chart')
  const [activeRange, setActiveRange] = useState<string>('1d')
  const [activeIndicator, setActiveIndicator] = useState<string>('ema')
  const [emaSelection, setEmaSelection] = useState<Record<ChartEmaKey, boolean>>(btcDefaultEmaSelection)
  const [vis, setVis] = useState<Record<ChartVisKey, boolean>>(() => ({
    ...btcDefaultEmaSelection(),
    vwap: false,
    bollingerBands: false,
    fibonacci: false,
    volSma: true,
  }))

  const activeRangeRef = useRef(activeRange)
  useEffect(() => {
    activeRangeRef.current = activeRange
  }, [activeRange])

  const { candles, setCandles, loading, fetchError, restFallbackNote, source, fetchCandles, candleCacheRef } =
    useBtcCandles()

  const { wsConnected, connectKlineWs, disconnectKlineWs } = useBtcKlineWs({
    activeRangeRef,
    candleCacheRef,
    setCandles,
    onHole: fetchCandles,
  })

  const { btcPrice, feed } = useBtcPriceWs()

  const indicatorConfig = useMemo(
    () => buildIndicatorConfig(activeIndicator, emaSelection, vis),
    [activeIndicator, emaSelection, vis]
  )

  const handleVisToggle = useCallback((key: ChartVisKey) => {
    setVis((prev) => {
      const next = { ...prev, [key]: !prev[key] }
      return next
    })
    const emaMatch = /^ema(\d+)$/.exec(key)
    if (emaMatch) {
      setEmaSelection((prev) => ({ ...prev, [key]: !prev[key as ChartEmaKey] }))
    }
  }, [])

  // On both tabs: the Quant Lab computes over the same bars.
  useEffect(() => {
    fetchCandles(activeRange)
  }, [activeRange, fetchCandles])

  // Kraken's stream continues Kraken's bars only: Coinbase trades several times the volume.
  const streams = source !== 'Coinbase'
  useEffect(() => {
    if (!streams) return
    connectKlineWs(activeRange)
    return disconnectKlineWs
  }, [streams, activeRange, connectKlineWs, disconnectKlineWs])

  useEffect(() => {
    const id = setInterval(() => {
      fetchCandles(activeRangeRef.current)
    }, 75_000)
    return () => clearInterval(id)
  }, [fetchCandles])

  return (
    <div className="min-h-screen">
      <BtcHeader btcPrice={btcPrice} feed={feed} />

      <div className="max-w-7xl mx-auto px-4 py-8 space-y-6">
        <BtcTabBar
          activeTab={activeTab}
          onTabChange={setActiveTab}
          activeRange={activeRange}
          onRangeChange={setActiveRange}
        />

        {activeTab === 'chart' ? (
          // F2 (WS-F): wrap the main BTC chart in a boundary too, mirroring the
          // BtcQuantLab tab below + the stock/sector ChartErrorBoundary pattern.
          // Previously BtcChartPanel was unwrapped, so a render crash here blanked
          // the WHOLE /crypto/btc page (caught only by the root app/error.tsx)
          // instead of degrading to a chart-specific fallback.
          <CryptoChartBoundary title="BTC chart crashed">
            <BtcChartPanel
              candles={candles}
              loading={loading}
              fetchError={fetchError}
              restFallbackNote={restFallbackNote}
              wsConnected={wsConnected}
              activeRange={activeRange}
              indicatorConfig={indicatorConfig}
              activeIndicator={activeIndicator}
              onIndicatorPresetChange={setActiveIndicator}
              vis={vis}
              onVisToggle={handleVisToggle}
            />
          </CryptoChartBoundary>
        ) : (
          <CryptoChartBoundary title="BTC Quant Lab crashed">
            {fetchError && (
              <p role="status" className="rounded-xl border border-amber-500/35 bg-amber-950/25 px-4 py-3 text-sm text-amber-200">
                The price bars could not be renewed: {fetchError}
              </p>
            )}
            <BtcQuantLab candles={candles} interval={activeRange} />
          </CryptoChartBoundary>
        )}

        <div className="text-center text-[10px] text-slate-400 max-w-3xl mx-auto space-y-1">
          <p>
            Live price from Coinbase. Price bars from Kraken, or from Coinbase when Kraken fails; Kraken&apos;s stream keeps
            the last bar live, except for months and for bars from Coinbase. Funding, open interest and liquidations from Bybit and OKX.
          </p>
          <p>Prices are indicative.</p>
        </div>
      </div>
    </div>
  )
}
