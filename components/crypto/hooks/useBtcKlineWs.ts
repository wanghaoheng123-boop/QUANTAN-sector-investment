'use client'

import { useState, useCallback, useRef, useEffect, type Dispatch, type MutableRefObject, type SetStateAction } from 'react'
import type { BtcCandle } from '@/lib/crypto'
import { krakenStreamMinutes } from '@/lib/btcBars'
import { normalizeBtcCandles } from '@/lib/normalizeBtcCandles'

/** Kraken WS v2 OHLC — public, no Binance (see docs.kraken.com/api/docs/websocket-v2/ohlc) */
const KRAKEN_WS_V2 = 'wss://ws.kraken.com/v2'

export interface UseBtcKlineWsOptions {
  activeRangeRef: MutableRefObject<string>
  candleCacheRef: MutableRefObject<Map<string, BtcCandle[]>>
  setCandles: Dispatch<SetStateAction<BtcCandle[]>>
}

export function useBtcKlineWs({ activeRangeRef, candleCacheRef, setCandles }: UseBtcKlineWsOptions) {
  const [wsConnected, setWsConnected] = useState(false)

  const klineWsRef = useRef<WebSocket | null>(null)
  const klineGenRef = useRef(0)
  const klineReconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const wsConnectedRef = useRef(false)

  useEffect(() => {
    wsConnectedRef.current = wsConnected
  }, [wsConnected])

  const disconnectKlineWs = useCallback(() => {
    klineGenRef.current += 1
    if (klineReconnectTimerRef.current) {
      clearTimeout(klineReconnectTimerRef.current)
      klineReconnectTimerRef.current = null
    }
    klineWsRef.current?.close()
    klineWsRef.current = null
    setWsConnected(false)
  }, [])

  const connectKlineWs = useCallback(
    (interval: string) => {
      if (klineReconnectTimerRef.current) {
        clearTimeout(klineReconnectTimerRef.current)
        klineReconnectTimerRef.current = null
      }

      klineGenRef.current += 1
      const gen = klineGenRef.current

      klineWsRef.current?.close()
      klineWsRef.current = null

      const intervalMin = krakenStreamMinutes(interval)
      if (intervalMin == null) {
        setWsConnected(false)
        return
      }

      const ws = new WebSocket(KRAKEN_WS_V2)
      klineWsRef.current = ws

      /** Bars the page already has are replaced; the stream repeats the last ones when it opens. */
      const applyCandles = (rows: BtcCandle[]) => {
        const next = normalizeBtcCandles([...(candleCacheRef.current.get(interval) ?? []), ...rows])
        candleCacheRef.current.set(interval, next)
        setCandles(next)
      }

      ws.onopen = () => {
        ws.send(
          JSON.stringify({
            method: 'subscribe',
            params: {
              channel: 'ohlc',
              symbol: ['BTC/USD'],
              interval: intervalMin,
              snapshot: true,
            },
          })
        )
        setWsConnected(true)
      }

      ws.onmessage = (event) => {
        if (gen !== klineGenRef.current) return
        try {
          const msg = JSON.parse(event.data) as {
            channel?: string
            data?: Array<{
              interval_begin?: string
              open?: number
              high?: number
              low?: number
              close?: number
              volume?: number
            }>
          }
          if (msg.channel !== 'ohlc' || !Array.isArray(msg.data) || msg.data.length === 0) return
          applyCandles(
            msg.data.map((row) => ({
              time: Math.floor(Date.parse(row.interval_begin ?? '') / 1000),
              open: Number(row.open),
              high: Number(row.high),
              low: Number(row.low),
              close: Number(row.close),
              volume: Number(row.volume ?? 0),
            })),
          )
        } catch (err) {
          if (wsConnectedRef.current) {
            console.warn('[btc/kline-ws] frame parse failed', err)
          }
        }
      }

      ws.onerror = (event) => {
        console.warn('[btc/kline-ws] WebSocket error', event.type)
        setWsConnected(false)
      }
      ws.onclose = () => {
        setWsConnected(false)
        if (gen !== klineGenRef.current) return
        klineReconnectTimerRef.current = setTimeout(() => {
          klineReconnectTimerRef.current = null
          if (activeRangeRef.current !== interval) return
          connectKlineWs(activeRangeRef.current)
        }, 3000)
      }
    },
    [activeRangeRef, candleCacheRef, setCandles]
  )

  const clearKlineReconnectTimer = useCallback(() => {
    if (klineReconnectTimerRef.current) {
      clearTimeout(klineReconnectTimerRef.current)
      klineReconnectTimerRef.current = null
    }
  }, [])

  useEffect(() => {
    return () => {
      klineGenRef.current += 1
      if (klineReconnectTimerRef.current) clearTimeout(klineReconnectTimerRef.current)
      klineWsRef.current?.close()
      klineWsRef.current = null
    }
  }, [])

  return { wsConnected, connectKlineWs, disconnectKlineWs, clearKlineReconnectTimer }
}
