import { safeFixed } from '@/lib/format'
import type { PutCallOiNullReason, PutCallVolumeNullReason } from '@/lib/options/sentiment'

const WHY: Record<PutCallVolumeNullReason | PutCallOiNullReason, string> = {
  no_call_volume: 'no call traded in the latest session',
  no_volume: 'nothing traded in the latest session',
  volume_unknown: 'volume not known',
  no_call_oi: 'no open calls',
  no_open_interest: 'no open interest',
}

/** One put/call ratio, or why there is none. `reason` comes from JSON: a word without a text here is left out. */
export default function PutCallRatio({ label, value, reason }: { label: string; value: number | null; reason: string | null | undefined }) {
  const why = value === null ? WHY[reason as keyof typeof WHY] : undefined
  return (
    <div>
      <span className="text-gray-400">{label}: </span>
      <span className="text-gray-300 font-mono">{safeFixed(value, 2)}</span>
      {why && <span className="text-gray-400"> ({why})</span>}
    </div>
  )
}
