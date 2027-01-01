// @vitest-environment jsdom
/**
 * Q-165 red-team R3 — the copy this package wrote ON the options panel is
 * checked by the same wording decider as the glossary (Q-164).
 *
 * The glossary guard visits `lib/metricGlossary.ts` only. FlowScanner's screen
 * note, GexChart's assumption paragraph and null reasons, and MaxPainGauge's
 * definition were never visited: adding "gravitate" or "Sell puts below it."
 * to any of them left every test green. This renders each component on
 * fixtures that reach every authored string, collects what a reader (or a
 * screen reader) gets — every text node plus aria-labels — and runs
 * `offence()` over each node and over the whole.
 *
 * Reach is asserted, not assumed: each surface must contain a named fragment
 * of the copy it authors, so a fixture that stops rendering a branch fails
 * here instead of silently shrinking what is checked.
 */
import { beforeEach, describe, it, expect } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ReactElement } from 'react'
import FlowScanner from '@/components/options/FlowScanner'
import GexChart from '@/components/options/GexChart'
import MaxPainGauge from '@/components/options/MaxPainGauge'
import { computeGex } from '@/lib/options/gex'
import { unusualFlow } from '@/lib/options/flow'
import type { CallOrPut } from '@/lib/options/chain'
import { offence } from '../../architecture/wordingRules'
import { OI_C, OI_CALLS_ONLY, PRICING, SPOT, chain } from '../../options/gexScenarios'

const mk = (sym: string, vol: number, oi: number | undefined): CallOrPut => ({
  contractSymbol: sym, strike: 100, lastPrice: 1.05, change: 0, volume: vol, openInterest: oi, bid: 1, ask: 1.1,
  contractSize: 'REGULAR', expiration: new Date(Date.UTC(2026, 10, 20)), idle: false, lastTradeDate: new Date(Date.UTC(2026, 10, 13)),
  impliedVolatility: 0.3, roughVolatility: false, inTheMoney: false,
})

function gex(oi: Parameters<typeof chain>[0], pricing = PRICING) {
  const { calls, puts } = chain(oi)
  return computeGex(calls, puts, SPOT, pricing)
}

/** Every text node and aria-label a reader or screen reader receives. */
function visibleText(el: ReactElement): string[] {
  const div = document.createElement('div')
  div.innerHTML = renderToStaticMarkup(el)
  const out: string[] = []
  const walker = document.createTreeWalker(div, NodeFilter.SHOW_TEXT)
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const t = (n.textContent ?? '').trim()
    if (t) out.push(t)
  }
  for (const e of div.querySelectorAll('[aria-label]')) out.push(e.getAttribute('aria-label')!)
  out.push((div.textContent ?? '').replace(/\s+/g, ' ').trim())
  return out
}

const SURFACES: [string, () => ReactElement, string[]][] = [
  ['FlowScanner', () => <FlowScanner key="f" items={unusualFlow([mk('C1', 3000, 100), mk('C0', 3000, 0), mk('CM', 900, undefined)], [])} delayedMinutes={15} />,
    ['volume at least 3× open interest', 'carries no trade side', 'could not be applied', 'new (OI 0)', 'OI n/a']],
  ['FlowScanner (empty)', () => <FlowScanner key="fe" items={[]} delayedMinutes={15} />, ['No unusual flow']],
  ['FlowScanner (delay unknown)', () => <FlowScanner key="fn" items={unusualFlow([mk('C1', 3000, 100)], [])} delayedMinutes={null} />,
    ['delay is not stated']],
  ['GexChart (level)', () => <GexChart key="g1" gex={gex(OI_C)} spot={SPOT} />,
    ['expiry chosen above only', 'dealers are long calls and short puts', 'zero-gamma flip is the spot', 'modelled dealer long gamma']],
  ['GexChart (no crossing)', () => <GexChart key="g2" gex={gex(OI_CALLS_ONLY)} spot={SPOT} />, ['no crossing within ±15%']],
  ['GexChart (inconsistent)', () => <GexChart key="g3" gex={gex(OI_C, { ...PRICING, dividendYield: 0.05 })} spot={SPOT} />,
    ['not computed: pricing inputs']],
  ['MaxPainGauge (above)', () => <MaxPainGauge key="m1" maxPain={105} spot={100} />,
    ['minimises the total open-interest-weighted payout', 'not where the price will go', 'above spot']],
  ['MaxPainGauge (below)', () => <MaxPainGauge key="m2" maxPain={95} spot={100} />, ['below spot']],
  ['MaxPainGauge (unavailable)', () => <MaxPainGauge key="m3" maxPain={null} spot={100} />, ['unavailable']],
]

describe.each(SURFACES)('%s — on-panel copy passes the Q-164 wording decider', (_name, el, reach) => {
  let texts: string[]
  beforeEach(() => { texts = visibleText(el()) })

  it('reaches the copy it is meant to check', () => {
    const all = texts.join(' \n ')
    for (const fragment of reach) expect(all, fragment).toContain(fragment)
  })

  it('no instruction, forecast, grade or lower-case direction reading', () => {
    expect(texts.map((t) => [t, offence(t)]).filter(([, o]) => o !== null)).toEqual([])
  })
})

describe('panel copy guard — planted controls are caught on this text form', () => {
  const texts = visibleText(<MaxPainGauge maxPain={105} spot={100} />)
  const last = texts.length - 2 // the last text node before the joined whole

  it.each([
    ['a forecast', ' Stocks gravitate toward it near expiration.'],
    ['an instruction', ' Sell puts below it.'],
    ['a lower-case reading', ' Above spot is bullish.'],
  ])('%s appended to a rendered node is caught', (_k, planted) => {
    const nodes = texts.map((t, i) => (i === last ? t + planted : t))
    expect(nodes.some((t) => offence(t) !== null)).toBe(true)
  })
})
