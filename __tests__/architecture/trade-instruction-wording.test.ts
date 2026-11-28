/**
 * Q-164 — glossary tooltips are DEFINITIONS, not trade instructions or forecasts.
 *
 * `lib/metricGlossary.ts` is rendered verbatim by `<MetricTooltip>`. Before
 * Q-164, entries with a LIVE render site told readers to "Sell 0.30Δ puts as
 * income strategy" and that "High IV rank = sell premium" (options-chain
 * headers: delta, iv; no IV rank exists here), that high GEX means "expect
 * compressed range" and the flip is a "Major regime line" (GexChart), and that
 * flow "confirms or contradicts your directional thesis" (FlowScanner).
 * Entries with NO render site yet carried the same kind of copy — a
 * liquidation cascade is "often a buy", "fade" crowded funding, max pain "Acts
 * as price magnet" — and the /backtest and quote-board packages plan to mount
 * more tooltips. Those are trade instructions and untested
 * predictions on the surface closest to the regulated-advice line (CLAUDE.md
 * REGULATORY POSTURE, Q-083), and the predictions are skill claims I5 does not
 * permit. The guard covers every entry, rendered or not, because a latent
 * entry goes live the day someone passes its key to a tooltip.
 *
 * WHAT THIS GUARD VISITS. The runtime values of every entry — the strings the
 * tooltip renders, after any concatenation — not the source text. Every field
 * of every entry, with the field list read from the `MetricMeta` interface by
 * the TypeScript AST, so a field added to the interface but not visited here
 * fails (see the reachability block).
 *
 * WHAT IT DECIDES. Two families:
 *   - an imperative trade verb opening a clause (`Sell 0.30Δ puts`,
 *     `= sell premium`, `(buy)`), or a multi-word trade instruction anywhere
 *     (`only go long above EMA200`);
 *   - predictive phrasing (`magnet`, `expect`, `often a buy`, `likely to`,
 *     `will move`, `gravitate`, `regime line`).
 *
 * ONE EXCEPTION, and it is a defined term, not a spelling: `short interest` /
 * `short %` is the name of a reported quantity (the `shortFloatPct` and
 * `daysToCover` entries, owned by Q-149 / PR #251), not the verb "to short".
 * Every other use of `short` opening a clause is caught, and the controls below
 * prove "Short the rally" still is.
 *
 * WHAT IT CANNOT DO is asserted as passing tests at the bottom, so a green run
 * is never read as "the glossary contains no advice".
 */
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import { join } from 'path'
import ts from 'typescript'
import { METRIC_GLOSSARY, getMetric } from '@/lib/metricGlossary'

const ROOT = join(__dirname, '../..')
const GLOSSARY_FILE = join(ROOT, 'lib/metricGlossary.ts')

// ─── The decider ────────────────────────────────────────────────────────────

/**
 * Where a clause begins: the start of the string, after sentence or list
 * punctuation, after an opening bracket, after `=` / `→` / `->` (the glossary's
 * "X = do Y" shorthand), after a spaced dash, or after a word that introduces
 * an instruction ("then sell", "you can size up", "consider selling").
 */
const CLAUSE_START = String.raw`(?:^|[.!?;:,(\[=→]\s*|->\s*|\s[—–-]\s+|—\s*|\b(?:then|so|you|should|can|could|consider|try)\s+)`

/**
 * Single words that are a trade instruction when they open a clause and an
 * ordinary word elsewhere ("who is buying or selling", "shares sold short").
 * Base form and gerund, because "Selling premium when IV is high works" is the
 * same instruction as "Sell premium".
 */
const CLAUSE_VERB = String.raw`(?:buy(?:ing)?|sell(?:ing)?|short(?:ing)?(?!\s+interest\b|\s*%)|siz(?:e|ing)(?:\s+up)?|enter(?:ing)?|exit(?:ing)?|add(?:ing)?\s+to)`
const IMPERATIVE = new RegExp(CLAUSE_START + String.raw`\b` + CLAUSE_VERB + String.raw`\b`, 'i')

/** Multi-word trade instructions: unambiguous anywhere in a string. */
const PHRASE_INSTRUCTION = /\b(?:go(?:es|ing)?\s+(?:long|short)|fad(?:e|es|ing)\b|hedg(?:e|es|ing)\s+with|tak(?:e|es|ing)\s+profits?)\b/i

/** Forecasts the platform has not validated. */
const PREDICTION = new RegExp(
  [
    String.raw`\bmagnet(?:s|ic)?\b`,
    String.raw`\bexpect(?:s|ing)?\b`,
    String.raw`\bexpected\s+to\b`,
    String.raw`\b(?:often|usually|typically)\s+(?:an?\s+)?(?:buy|sell)\b`,
    String.raw`\blikely\s+to\b`,
    String.raw`\bwill\s+(?:move|rise|fall|rally|drop|bounce|revert|break|continue|expand|compress)\b`,
    String.raw`\bgravitat\w*`,
    String.raw`\bregime\s+line\b`,
  ].join('|'),
  'i',
)

/** The matched text, or null. Exported shape is a function so every control runs the same code. */
function offence(text: string): string | null {
  const m = text.match(IMPERATIVE) ?? text.match(PHRASE_INSTRUCTION) ?? text.match(PREDICTION)
  return m ? m[0].trim() : null
}

// ─── The visitor ────────────────────────────────────────────────────────────

/** `MetricMeta`'s declared fields and their type text, read by the TypeScript AST. */
function declaredFields(): Map<string, string> {
  const src = readFileSync(GLOSSARY_FILE, 'utf8')
  const sf = ts.createSourceFile(GLOSSARY_FILE, src, ts.ScriptTarget.Latest, true)
  const out = new Map<string, string>()
  sf.forEachChild((node) => {
    if (ts.isInterfaceDeclaration(node) && node.name.text === 'MetricMeta') {
      for (const m of node.members) {
        if (ts.isPropertySignature(m) && m.name && ts.isIdentifier(m.name)) {
          out.set(m.name.text, m.type ? m.type.getText(sf) : '<untyped>')
        }
      }
    }
  })
  return out
}

interface Visit { key: string; field: string; text: string }

/** Every own field of every entry. Non-string values are collected separately and fail. */
const visits: Visit[] = []
const nonStrings: string[] = []
for (const [key, meta] of Object.entries(METRIC_GLOSSARY)) {
  for (const [field, value] of Object.entries(meta)) {
    if (typeof value === 'string') visits.push({ key, field, text: value })
    else if (value !== undefined) nonStrings.push(`${key}.${field}`)
  }
}

function offenders(vs: Visit[]): string[] {
  return vs.flatMap((v) => {
    const o = offence(v.text)
    return o ? [`${v.key}.${v.field}: "${o}"`] : []
  })
}

// ─── Reachability: the guard must visit the text before its verdict means anything ─

describe('Q-164 — the trade-instruction guard is REACHABLE', () => {
  it('visits every glossary entry, and a named one', () => {
    const keys = new Set(visits.map((v) => v.key))
    expect(keys.size).toBe(Object.keys(METRIC_GLOSSARY).length)
    expect(keys.size).toBeGreaterThan(30)
    // A named member, so an emptied glossary cannot pass the size check vacuously.
    expect(keys.has('delta')).toBe(true)
    expect(visits.some((v) => v.key === 'delta' && v.field === 'howToUse' && v.text.length > 0)).toBe(true)
  })

  it('reads MetricMeta from the AST, and every declared field is a string', () => {
    const fields = declaredFields()
    // Named members — an AST walk that found nothing would otherwise pass below.
    for (const f of ['label', 'definition', 'range', 'howToUse', 'source']) expect(fields.has(f)).toBe(true)
    // The visitor scans strings. A non-string field (`notes: string[]`) would be
    // rendered by some future tooltip and skipped here, so it is a failure now.
    const nonStringTypes = [...fields].filter(([, t]) => t !== 'string').map(([f, t]) => `${f}: ${t}`)
    expect(nonStringTypes).toEqual([])
  })

  it('the fields it visited are exactly the fields MetricMeta declares', () => {
    const declared = [...declaredFields().keys()].sort()
    const visited = [...new Set(visits.map((v) => v.field))].sort()
    expect(visited).toEqual(declared)
    expect(nonStrings).toEqual([])
  })
})

// ─── Controls: the decider must catch what it exists to catch ───────────────

describe('Q-164 — the decider catches the removed copy and its paraphrases', () => {
  it('POSITIVE CONTROL: the planted instruction is caught', () => {
    // If the matcher were empty or broken, this is the test that goes red.
    expect(offence('Sell 0.30Δ puts as income')).not.toBeNull()
    expect(offenders([{ key: 'planted', field: 'howToUse', text: '0.30Δ ≈ 30% prob ITM. Sell 0.30Δ puts as income.' }]))
      .toEqual(['planted.howToUse: ". Sell"'])
  })

  it('PARAPHRASE CONTROL: a gerund at the start of the string is caught', () => {
    expect(offence('selling premium when IV is high works')).not.toBeNull()
  })

  it('catches an instruction behind the "X = do Y" shorthand', () => {
    expect(offence('High IV rank = sell premium; low = buy premium')).not.toBeNull()
  })

  it('catches a multi-word instruction in the middle of a sentence', () => {
    expect(offence('Most quant systems only go long above EMA200.')).not.toBeNull()
    expect(offence('Extreme positive = crowded longs, fade with caution.')).not.toBeNull()
  })

  it('catches the removed predictions', () => {
    for (const s of [
      'Acts as price magnet near monthly expiration.',
      'High +GEX at current strike = pinning behaviour (expect compressed range).',
      'Long liquidation cascade = quick capitulation low (often a buy).',
      'Stocks sometimes gravitate toward max pain near expiration.',
      'Major regime line.',
      'Price is likely to revert.',
      'The stock will move toward the strike.',
    ]) expect(offence(s), s).not.toBeNull()
  })

  it('the short-interest exception is the defined term only: "Short the rally" is still caught', () => {
    expect(offence('Short the rally.')).not.toBeNull()
    expect(offence('Above the flip, short calls.')).not.toBeNull()
    expect(offence('Shorting into strength works.')).not.toBeNull()
    expect(offence('Short interest divided by an average daily volume.')).toBeNull()
    expect(offence('Short Interest % (as reported)')).toBeNull()
    expect(offence('Short % of Float')).toBeNull()
  })

  it('NEGATIVE CONTROL: the same words used descriptively are not caught', () => {
    // Real Q-149 copy. An over-broad matcher is what pushes the next author
    // toward an exemption list, so its precision is asserted too.
    expect(offence("Shares sold short and not yet bought back, as the vendor's own percent.")).toBeNull()
    expect(offence('A level, not a signal: it does not say who is buying or selling.')).toBeNull()
  })
})

// ─── The verdict ────────────────────────────────────────────────────────────

describe('Q-164 — no glossary entry gives a trade instruction or an untested forecast', () => {
  it('no visited field matches', () => {
    expect(offenders(visits)).toEqual([])
  })
})

// ─── Calibration pins: the glossary must describe what the code computes ─────

describe('Q-164 — calibration: glossary text matches the code it describes', () => {
  it('volumeToOI states the screen the code applies (flow.ts constants), not ">2×"', () => {
    const flow = readFileSync(join(ROOT, 'lib/options/flow.ts'), 'utf8')
    const mult = flow.match(/const UNUSUAL_VOLUME_MULTIPLIER = (\d+)/)?.[1]
    const min = flow.match(/const MIN_UNUSUAL_VOLUME = (\d+)/)?.[1]
    expect(mult).toBeDefined()
    expect(min).toBeDefined()
    const m = getMetric('volumeToOI')!
    const text = `${m.definition} ${m.range} ${m.howToUse}`
    expect(text).toContain(`${mult}×`)
    expect(text).toContain(`${min} contracts`)
    expect(text).not.toMatch(/>\s*2×|high-conviction|directional thesis/i)
  })

  it('flowSentiment states the rule flow.ts applies, so a changed rule fails here', () => {
    // The entry describes a rule Q-165 is expected to replace. Without this pin
    // it would go on describing a deleted rule, silently.
    const flow = readFileSync(join(ROOT, 'lib/options/flow.ts'), 'utf8')
    const nearAsk = flow.match(/const NEAR_ASK_FRACTION = (0\.\d+)/)?.[1]
    expect(nearAsk).toBeDefined()
    expect(flow).toMatch(/bullishPct > 0\.6\) return 'BULLISH'/)
    expect(flow).toMatch(/bullishPct < 0\.4\) return 'BEARISH'/)
    const m = getMetric('flowSentiment')!
    expect(m.definition).toContain(`${Math.round(Number(nearAsk) * 100)}% of its ask`)
    expect(m.definition).toMatch(/more than 60%/)
    expect(m.definition).toMatch(/below 40%/)
  })

  it('winRate is not judged against 50% and is not called "great" (QV-2)', () => {
    const m = getMetric('winRate')!
    const text = `${m.definition} ${m.range} ${m.howToUse}`
    expect(text).not.toMatch(/50% baseline|\bgreat\b/i)
    expect(text).toMatch(/base rate/i)
  })

  it('gex states its units, its dealer assumption and its scope', () => {
    const m = getMetric('gex')!
    const text = `${m.definition} ${m.range} ${m.howToUse}`
    expect(text).not.toMatch(/\$ ?billions/i)
    expect(text).toMatch(/1% move/)
    expect(text).toMatch(/long (?:the )?calls and short (?:the )?puts/i)
    expect(text).toMatch(/front expiry/i)
    expect(text).toMatch(/prior close/i)
  })

  it('delta is not presented as a probability of finishing in the money', () => {
    const m = getMetric('delta')!
    expect(m.definition).not.toMatch(/probability/i)
    expect(m.howToUse).toMatch(/N\(d2\)/)
  })
})

// ─── WP-1 (g): definitions the /backtest and quote-board packages will read ──

describe('Q-164 — new neutral definitions exist for the keys later packages need', () => {
  const NEW_KEYS = ['returnOverMaxDd', 'exposure', 'instrumentsIncluded', 'high52w', 'low52w', 'pe', 'volume', 'topHoldings']
  it.each(NEW_KEYS)('getMetric(%s) returns a definition', (key) => {
    const m = getMetric(key)
    expect(m).not.toBeNull()
    expect(m!.label.length).toBeGreaterThan(0)
    expect(m!.definition.length).toBeGreaterThan(20)
  })
})

// ─── What this guard CANNOT do — asserted, so a green run is not read as a proof ─

describe('Q-164 — residuals: what the guard does not catch', () => {
  it('a paraphrase without the listed vocabulary passes', () => {
    // "sellers" is a noun the decider deliberately ignores; the idea is the
    // removed one. A reviewer, not this regex, is the control for new copy.
    expect(offence('Premium sellers are paid most when IV is high.')).toBeNull()
  })

  it('an instruction that does not open a clause passes', () => {
    expect(offence('Traders who sell 0.30Δ puts collect the premium.')).toBeNull()
  })

  it('a directional READING passes: "bullish" and "watch for" are not in the vocabulary', () => {
    // Directional readings remain in entries this package did not rewrite
    // (rsi, macd, vwap, goldenCross, …). They are listed in the Q-164 report.
    expect(offence('MACD crossing signal upward = bullish trigger.')).toBeNull()
    expect(offence('RSI > 70 → watch for pullback.')).toBeNull()
  })

  it('copy outside the glossary is not visited', () => {
    // The visit set is METRIC_GLOSSARY and nothing else. MetricTooltip's
    // `content` prop, its "How to use:" prefix, and component text (e.g. the
    // max-pain gauge's caption, Q-165) are other files this guard never reads.
    expect(new Set(visits.map((v) => v.key))).toEqual(new Set(Object.keys(METRIC_GLOSSARY)))
  })
})
