'use client'

import { useEffect, useRef } from 'react'
import type { BacktestResult } from '@/lib/backtest/engine'
import { formatSignedCurrency, formatSignedPercent } from '@/lib/format'

interface Props {
  instruments: BacktestResult[]
  initialCapital: number
}

const COLORS = ['#3b82f6', '#10b981', '#f59e0b', '#ec4899', '#8b5cf6', '#06b6d4', '#f97316', '#84cc16']

/** Labels closer than this, in pixels, would run into each other. */
const LABEL_GAP = 12

/** The days a curve covers, in milliseconds. Its marks lie evenly in between: one per trading day. */
const spanOf = ({ equityFrom, lastBarDate }: BacktestResult): [number, number] => [Date.parse(equityFrom ?? ''), Date.parse(lastBarDate ?? '')]

export default function EquityCurveChart({ instruments, initialCapital }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const containerRef = useRef<HTMLDivElement>(null)
  const resizeRef = useRef<ResizeObserver | null>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    const container = containerRef.current
    if (!canvas || !container || instruments.length === 0) return

    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const draw = () => {
      const dpr = window.devicePixelRatio || 1
      const rect = canvas.getBoundingClientRect()
      if (rect.width === 0 || rect.height === 0) return
      canvas.width = rect.width * dpr
      canvas.height = rect.height * dpr
      ctx.scale(dpr, dpr)

      const W = rect.width
      const H = rect.height
      const PAD = { top: 20, right: 16, bottom: 24, left: 60 }
      const innerW = W - PAD.left - PAD.right
      const innerH = H - PAD.top - PAD.bottom

      ctx.clearRect(0, 0, W, H)

      // Background
      ctx.fillStyle = '#0a0a12'
      ctx.fillRect(0, 0, W, H)

      // Find global min/max for normalization
      let globalMax = -Infinity
      let globalMin = Infinity
      for (const inst of instruments) {
        const curve = inst.equityCurve
        if (!curve || curve.length === 0) continue
        for (const v of curve) {
          if (v > globalMax) globalMax = v
          if (v < globalMin) globalMin = v
        }
      }
      // Add 5% padding
      const range = globalMax - globalMin || 1
      globalMin = globalMin - range * 0.05
      globalMax = globalMax + range * 0.05

      // Each curve stands at its own days. When one has no first day, all are drawn over the full width.
      const spans = instruments.map(spanOf)
      const dated = spans.every(([from, to]) => to > from)
      const first = Math.min(...spans.map(([from]) => from))
      const last = Math.max(...spans.map(([, to]) => to))
      const xAt = (time: number) => PAD.left + ((time - first) / (last - first)) * innerW
      const toX = (i: number, len: number, [from, to]: [number, number]) => {
        const share = i / (len - 1)
        return dated ? xAt(from + share * (to - from)) : PAD.left + share * innerW
      }
      const toY = (v: number) => PAD.top + ((globalMax - v) / (globalMax - globalMin)) * innerH

      // Grid lines
      ctx.strokeStyle = '#1e1e2e'
      ctx.lineWidth = 1
      const gridCount = 5
      const step = (globalMax - globalMin) / gridCount
      // One decimal below $2,000 a step: a line at 100.4K beside the starting 100K.
      const amount = (v: number) => (step >= 1000 ? `$${(v / 1000).toFixed(step < 2000 ? 1 : 0)}K` : formatSignedCurrency(v).replace('+', ''))
      const zeroY = toY(initialCapital)
      for (let g = 0; g <= gridCount; g++) {
        const v = globalMin + g * step
        const y = toY(v)
        ctx.beginPath()
        ctx.moveTo(PAD.left, y)
        ctx.lineTo(PAD.left + innerW, y)
        ctx.stroke()
        if (Math.abs(y - zeroY) < LABEL_GAP) continue // the starting capital has its own label
        ctx.fillStyle = '#94a3b8'
        ctx.font = '10px monospace'
        ctx.textAlign = 'right'
        ctx.fillText(amount(v), PAD.left - 4, y + 3)
      }

      if (dated) {
        ctx.fillStyle = '#94a3b8'
        ctx.font = '10px monospace'
        ctx.textAlign = 'center'
        for (let year = new Date(first).getUTCFullYear() + 1; Date.UTC(year, 0) < last; year++) {
          ctx.fillText(String(year), xAt(Date.UTC(year, 0)), H - 8)
        }
      }

      // Zero line (initial capital)
      ctx.strokeStyle = '#334155'
      ctx.lineWidth = 1
      ctx.setLineDash([4, 4])
      ctx.beginPath()
      ctx.moveTo(PAD.left, zeroY)
      ctx.lineTo(PAD.left + innerW, zeroY)
      ctx.stroke()
      ctx.setLineDash([])
      ctx.fillStyle = '#94a3b8'
      ctx.font = '10px monospace'
      ctx.textAlign = 'right'
      ctx.fillText(amount(initialCapital), PAD.left - 4, zeroY + 3)

      // Draw each instrument curve
      for (let idx = 0; idx < instruments.length; idx++) {
        const inst = instruments[idx]
        const curve = inst.equityCurve
        if (!curve || curve.length === 0) continue
        const color = COLORS[idx % COLORS.length]
        const isPositive = inst.totalReturn >= 0
        ctx.strokeStyle = color + (isPositive ? 'cc' : '66')
        ctx.lineWidth = idx === 0 ? 2 : 1
        ctx.beginPath()
        for (let i = 0; i < curve.length; i++) {
          const x = toX(i, curve.length, spans[idx])
          const y = toY(curve[i])
          if (i === 0) ctx.moveTo(x, y)
          else ctx.lineTo(x, y)
        }
        ctx.stroke()
      }
    }

    draw()

    // Respond to container resize
    resizeRef.current = new ResizeObserver(() => { draw() })
    resizeRef.current.observe(container)

    return () => {
      resizeRef.current?.disconnect()
      resizeRef.current = null
    }
  }, [instruments, initialCapital])

  // F6.2 (Phase 13 S2): chart text alternative summarising aggregate equity
  // performance for screen-reader users (WCAG 1.1.1).
  const totalReturn = instruments.length > 0
    ? instruments.reduce((s, r) => s + r.totalReturn, 0) / instruments.length
    : 0
  const winningInstruments = instruments.filter((r) => r.totalReturn > 0).length
  const ariaLabel = instruments.length === 0
    ? 'Equity curve chart — no data'
    : `Equity curve chart — ${instruments.length} instruments, ` +
      `${winningInstruments} positive total return, ` +
      `mean total return ${formatSignedPercent(totalReturn, 1)}.`

  return (
    <>
      <div
        ref={containerRef}
        role="img"
        aria-label={ariaLabel}
        className="w-full rounded-lg"
        style={{ height: 280 }}
      >
        <canvas
          ref={canvasRef}
          className="w-full h-full rounded-lg"
          aria-hidden="true"
        />
      </div>
      <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-400">
        {instruments.map((inst, idx) => (
          <li key={inst.ticker} className="inline-flex items-center gap-1.5 whitespace-nowrap">
            <span className="h-0.5 w-3" style={{ backgroundColor: COLORS[idx % COLORS.length] }} aria-hidden="true" />
            {inst.ticker} {formatSignedPercent(inst.totalReturn, 1)}
          </li>
        ))}
      </ul>
    </>
  )
}
