import { formatPercent } from '@/lib/format'

type WithVolatility = { impliedVolatility: number | null; roughVolatility: boolean }

/** "24.3%"; "~24.3%" when its quotes do not pin it down (volatilityByStrike in lib/options/chain.ts); "—" without one. */
export const formatVolatility = ({ impliedVolatility, roughVolatility }: WithVolatility) =>
  (roughVolatility ? '~' : '') + formatPercent(impliedVolatility, 1)

/** What the ~ means, when one of these contracts carries it. */
export function RoughVolatilityNote({ contracts }: { contracts: WithVolatility[] }) {
  const rough = contracts.filter((c) => c.roughVolatility).length
  if (rough === 0) return null
  const withIv = contracts.filter((c) => c.impliedVolatility !== null).length
  return (
    <p className="text-xs text-gray-400">
      ~ before an IV ({rough} of {withIv} here): the quotes are so far apart that they also fit a figure a tenth lower.
    </p>
  )
}
