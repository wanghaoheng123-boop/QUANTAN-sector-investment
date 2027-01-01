import { describe, it, expect } from 'vitest'
import { evaluateTailRisk } from '@/lib/portfolio/tailRiskAlerts'

describe('component infrastructure smoke (Q-027)', () => {
  it('tail risk alerts', () => {
    const alerts = evaluateTailRisk({
      realizedSkew: -0.6,
      realizedVol: 0.22,
      volMean: 0.18,
      portfolioVegaUsd: -600_000,
    })
    expect(alerts.length).toBeGreaterThan(0)
  })
})
