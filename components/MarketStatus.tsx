'use client'

import { useState, useEffect } from 'react'
import { usMarketPhase, type UsMarketPhase } from '@/lib/api/marketHours'

const STYLE: Record<UsMarketPhase, { color: string; bgColor: string; borderColor: string }> = {
  CLOSED: { color: 'text-slate-400', bgColor: 'bg-slate-800/50', borderColor: 'border-slate-700' },
  PRE: { color: 'text-amber-400', bgColor: 'bg-amber-500/10', borderColor: 'border-amber-500/30' },
  RTH: { color: 'text-emerald-400', bgColor: 'bg-emerald-500/10', borderColor: 'border-emerald-500/30' },
  AH: { color: 'text-blue-400', bgColor: 'bg-blue-500/10', borderColor: 'border-blue-500/30' },
}

function getMarketStatus() {
  const label = usMarketPhase()
  return { label, ...STYLE[label] }
}

export default function MarketStatus() {
  const [status, setStatus] = useState<ReturnType<typeof getMarketStatus> | null>(null)

  useEffect(() => {
    setStatus(getMarketStatus())
    const interval = setInterval(() => setStatus(getMarketStatus()), 60000)
    return () => clearInterval(interval)
  }, [])

  if (!status) return null

  return (
    <div
      role="status"
      aria-label={`US market status: ${status.label === 'RTH' ? 'Regular Trading Hours' : status.label === 'PRE' ? 'Pre-Market' : status.label === 'AH' ? 'After-Hours' : 'Closed'}`}
      className={`flex items-center gap-1.5 px-2 py-1 rounded-md border text-xs font-mono font-medium ${status.bgColor} ${status.borderColor} ${status.color}`}
      title="US market hours (Eastern Time): Pre-market 4:00 AM - 9:30 AM, Regular 9:30 AM - 4:00 PM, After-hours 4:00 PM - 8:00 PM. On half days regular hours end at 1:00 PM and after-hours at 5:00 PM. Overnight trading is not shown."
    >
      <span className={`w-1.5 h-1.5 rounded-full ${
        status.label === 'CLOSED' ? 'bg-slate-500' :
        status.label === 'PRE' ? 'bg-amber-400 animate-pulse' :
        status.label === 'RTH' ? 'bg-emerald-400 animate-pulse' :
        'bg-blue-400'
      }`} />
      US {status.label}
    </div>
  )
}
