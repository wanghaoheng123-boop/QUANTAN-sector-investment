import { join } from 'path'
import Link from 'next/link'
import { TailRiskBanner } from '@/components/risk/TailRiskBanner'
import { OosValidationCard } from '@/components/portfolio/OosValidationCard'
import { loadPortfolioResults } from '@/lib/backtest/portfolioResults'

export const metadata = { title: 'Portfolio' }

export default function PortfolioPage() {
  const result = loadPortfolioResults(join(process.cwd(), 'scripts/portfolio-backtest-results.json'))

  return (
    <div className="max-w-5xl mx-auto px-4 py-8 space-y-6">
      <div className="flex items-center justify-between gap-4">
        <h1 className="text-2xl font-semibold text-slate-100">Portfolio dashboard</h1>
        <Link href="/risk/scenarios" className="text-sm text-cyan-400 hover:underline">
          Stress scenarios →
        </Link>
      </div>
      <TailRiskBanner />
      <OosValidationCard result={result} />
      <Link href="/portfolio/factor-attribution" className="text-sm text-cyan-400 hover:underline">
        Factor attribution →
      </Link>
    </div>
  )
}
