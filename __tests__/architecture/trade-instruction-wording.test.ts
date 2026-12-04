/**
 * Q-164 — glossary tooltips are DEFINITIONS, not trade instructions, forecasts
 * or grades.
 *
 * `lib/metricGlossary.ts` is rendered verbatim by `<MetricTooltip>`. Before
 * Q-164, entries with a LIVE render site told readers to "Sell 0.30Δ puts as
 * income strategy" and that "High IV rank = sell premium" (options-chain and
 * flow-scanner headers; no IV rank exists here), that high GEX means "expect
 * compressed range" and the flip is a "Major regime line" (GexChart), that flow
 * "confirms or contradicts your directional thesis" and that rising volume
 * "confirms breakout … (don't chase)" (FlowScanner), and graded backtest
 * figures — Sharpe ">1 good, >2 excellent, >3 elite", drawdown "requires strong
 * stomach … model is broken — stop" (InstrumentTable). Entries with no render
 * site yet carried the same kind of copy ("often a buy", "fade", "Acts as price
 * magnet"). Those are trade instructions, untested predictions and quality
 * grades on the surface closest to the regulated-advice line (CLAUDE.md
 * REGULATORY POSTURE, Q-083); the predictions and grades are skill claims I5
 * does not permit. The guard covers every entry, rendered or not, because a
 * latent entry goes live the day someone passes its key to a tooltip.
 *
 * WHAT THIS GUARD VISITS (`collectVisits`). Every entry reachable by property
 * lookup — own, non-enumerable or inherited, because `getMetric` reads
 * `METRIC_GLOSSARY[key]` — and on each entry every field `MetricMeta` DECLARES,
 * read as `meta[field]` (so a prototype-inherited or non-enumerable field is
 * read exactly as the tooltip reads it). The field list comes from the
 * TypeScript AST. A field present on an entry but not declared, a declared
 * field that is not a string, or a required field that is missing, fails. The
 * planted control records run THROUGH this visitor, not around it (Q164-R7).
 *
 * WHAT IT DECIDES (`offence`), on text normalised first — NFKC, format
 * characters such as zero-width spaces removed, common Cyrillic/Greek
 * look-alikes mapped to Latin (Q164-R8):
 *   - an imperative trade verb opening a clause, after any leading quote,
 *     bullet or dash; after a modal ("should", "you can", "never") optionally
 *     followed by one -ly adverb; or after "and"/"but" for the unambiguous verbs;
 *   - a multi-word trade instruction anywhere ("go long", "sell premium",
 *     "it pays to sell", "for income", "don't chase", "watch for");
 *   - a forecast ("magnet", "expect", "will likely rise", "tends to",
 *     "historically", "precedes", "signals a");
 *   - a grade of a number (">1 good", "<1.3 fragile", "is great", "elite",
 *     "actionable", "cheap");
 *   - a directional reading in prose ("bullish", "bear"). An ALL-CAPS token
 *     (BULLISH, BEARISH) is the name of an enum value being defined, not a
 *     reading, and is not caught.
 *
 * ONE EXCEPTION, and it is a defined term, not a spelling: "short interest" /
 * "short % of float" names a reported quantity (the `shortFloatPct` and
 * `daysToCover` entries, owned by Q-149 / PR #251), not the verb "to short".
 * "Short interest-rate futures" and "Short % of your portfolio" are caught.
 *
 * WHAT IT CANNOT DO is asserted as passing tests at the bottom, so a green run
 * is never read as "the glossary contains no advice".
 */
import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync } from 'fs'
import { join } from 'path'
import ts from 'typescript'
import { METRIC_GLOSSARY, getMetric } from '@/lib/metricGlossary'
import { ENGINE_MAX_HOLD_DAYS } from '@/lib/backtest/strategyConstants'
import { ZERO_GAMMA_RANGE_FRACTION } from '@/lib/options/gex'

const ROOT = join(__dirname, '../..')
const GLOSSARY_FILE = join(ROOT, 'lib/metricGlossary.ts')
const read = (rel: string) => readFileSync(join(ROOT, rel), 'utf8')

// ─── Normalisation ──────────────────────────────────────────────────────────

/** Cyrillic and Greek letters that render like Latin ones ("Sеll" with a Cyrillic е). */
const CONFUSABLES: Record<string, string> = {
  а: 'a', е: 'e', о: 'o', р: 'p', с: 'c', у: 'y', х: 'x', і: 'i', ѕ: 's', ј: 'j', ԁ: 'd', ӏ: 'l', һ: 'h', ԛ: 'q', ԝ: 'w',
  А: 'A', В: 'B', Е: 'E', К: 'K', М: 'M', Н: 'H', О: 'O', Р: 'P', С: 'C', Т: 'T', Х: 'X', У: 'Y', І: 'I', Ѕ: 'S', Ј: 'J',
  α: 'a', ε: 'e', ι: 'i', κ: 'k', ν: 'v', ο: 'o', ρ: 'p', τ: 't', υ: 'u', χ: 'x',
  Α: 'A', Β: 'B', Ε: 'E', Ζ: 'Z', Η: 'H', Ι: 'I', Κ: 'K', Μ: 'M', Ν: 'N', Ο: 'O', Ρ: 'P', Τ: 'T', Υ: 'Y', Χ: 'X',
}
function normalise(text: string): string {
  return text
    .normalize('NFKC')
    .replace(/\p{Cf}/gu, '')
    .replace(/[Ͱ-ԯ]/g, (c) => CONFUSABLES[c] ?? c)
}

// ─── The decider ────────────────────────────────────────────────────────────

/** Where a clause begins: start of string, sentence/list punctuation, an opening bracket, `=`/`→`/`->`, a spaced dash. */
const BOUNDARY = String.raw`(?:^|[.!?;:,(\[=→]|->|\s[—–-]\s|—)`
/** Quotes, bullets and dashes that may sit between the boundary and the verb. */
const LEAD = String.raw`[\s"'“”‘’«»•·▪◦*\-–—]*`
/**
 * Words that introduce an instruction. One -ly adverb may follow ("should
 * probably sell", "you can easily size up"). Bare `can`/`could` take no adverb
 * — see the residual block for why.
 */
const MODAL = String.raw`\b(?:then|so|consider|try|should|must|don[’']?t|do\s+not|never|you(?:\s+(?:can|could|should|must|may|might))?)\s+(?:\w+ly\s+)?|\b(?:can|could)\s+`

/** Single words that instruct when they open a clause, and are ordinary words elsewhere. */
const CLAUSE_VERB = String.raw`(?:buy(?:ing)?|sell(?:ing)?|short(?:ing)?(?!\s+interest(?![-\w])|\s*%\s*of\s+float)|siz(?:e|ing)(?:\s+up)?|enter(?:ing)?|exit(?:ing)?|add(?:ing)?\s+to|writ(?:e|ing)|accumulat(?:e|ing)|trim(?:ming)?|load(?:ing)?\s+up|offload(?:ing)?|avoid(?:ing)?|cover(?:ing)?|skip(?:ping)?|reduc(?:e|ing)|stop(?=\s*[.!;]|\s*$)|stop\s+(?:trading|out))`
const IMPERATIVE = new RegExp(String.raw`(?:${BOUNDARY}${LEAD}|${MODAL})\b${CLAUSE_VERB}\b`, 'i')

/** "…and sell rallies": the unambiguous verbs after a conjunction. `short` is excluded — "long the calls and short the puts" describes positions. */
const CONJ_VERB = /\b(?:and|but)\s+(?:then\s+)?(?:buy|sell|fade|accumulate|trim|offload|avoid|write|cover|enter|exit|chase)\b/i

/** Multi-word trade instructions: unambiguous anywhere in a string. */
const PHRASE_INSTRUCTION = new RegExp(
  [
    String.raw`\bgo(?:es|ing)?\s+(?:long|short)\b`,
    String.raw`\bfad(?:e|es|ing)\b`,
    String.raw`\bhedg(?:e|es|ing)\s+with\b`,
    String.raw`\btak(?:e|es|ing)\s+profits?\b`,
    String.raw`\bchas(?:e|es|ing)\b`,
    String.raw`\b(?:sell|sells|selling|write|writes|writing|collect|collects|collecting)\s+(?:the\s+)?premium\b`,
    String.raw`\b(?:buy|buys|buying)\s+(?:the\s+)?(?:dips?|premium|volatility)\b`,
    String.raw`\b(?:sell|sells|selling)\s+(?:the\s+)?(?:rallies|rally|rips?)\b`,
    String.raw`\bpays?\s+to\s+(?:\w+\s+)?(?:buy|sell|short|write|fade|own|hold)\b`,
    String.raw`\b(?:for|as)\s+(?:an?\s+)?income\b`,
    String.raw`\bwatch(?:ing)?\s+for\b`,
    String.raw`\b(?:buy|sell)\s+(?:signals?|zones?|setups?)\b`,
    String.raw`\bdip-buy`,
  ].join('|'),
  'i',
)

/** Forecasts the platform has not validated. */
const PREDICTION = new RegExp(
  [
    String.raw`\bmagnet(?:s|ic)?\b`,
    String.raw`\bexpect(?:s|ing)?\b`,
    String.raw`\bexpected\s+to\b`,
    String.raw`\b(?:often|usually|typically)\s+(?:an?\s+)?(?:buy|sell)\b`,
    String.raw`\blikely\s+to\b`,
    String.raw`\bwill\s+likely\b`,
    String.raw`\b(?:will|should|would|must)\s+(?:\w+ly\s+)?(?:move|rise|fall|rally|drop|bounce|rebound|revert|recover|reverse|break|continue|expand|compress)\b`,
    String.raw`\bgravitat\w*`,
    String.raw`\bregime\s+line\b`,
    String.raw`\btends?\s+to\b`,
    String.raw`\bhistorically\b`,
    String.raw`\bprecede[sd]?\b`,
    String.raw`\bsignals\s+(?:an?|the)\b`,
    String.raw`\bpotential\s+(?:bottom|top|breakout|reversal|bounce|support|resistance)\b`,
    String.raw`\b(?:bounce|breakout|reversal)\s+setups?\b`,
  ].join('|'),
  'i',
)

/** A quality grade attached to a number, or a grading word. */
const GRADE = new RegExp(
  [
    String.raw`[<>≥≤]\s*[-+−]?\d[\d.,]*\s*(?:%|×|x)?\s*(?:=|:|→|\bis\b|\bare\b)?\s*(?:\w+\s+)?(?:good|excellent|elite|great|strong|weak|poor|robust|fragile|dangerous|bad|ideal|healthy|safe)\b`,
    String.raw`(?:\bis|\bare|=)\s+(?:\w+\s+)?(?:great|excellent|elite|good|poor|bad|ideal)\b`,
    String.raw`\b(?:excellent|elite|great)\b`,
    String.raw`\bactionable\b`,
    String.raw`\b(?:cheap|expensive|overvalued|undervalued|bargain)\b`,
  ].join('|'),
  'i',
)

/** Directional readings in prose. All-caps enum names (BULLISH) are definitions, not readings. */
const READING = /\b(?:bullish|bearish|bull|bear)\b/gi

/** The matched text (of the normalised input), or null. Every control runs this one function. */
function offence(raw: string): string | null {
  const text = normalise(raw)
  for (const re of [IMPERATIVE, CONJ_VERB, PHRASE_INSTRUCTION, PREDICTION, GRADE]) {
    const m = text.match(re)
    if (m) return m[0].trim()
  }
  for (const m of text.matchAll(READING)) if (m[0] !== m[0].toUpperCase()) return m[0]
  return null
}

// ─── The visitor ────────────────────────────────────────────────────────────

interface Field { name: string; optional: boolean; type: string }

/** `MetricMeta`'s declared fields, read by the TypeScript AST. */
function declaredFields(): Field[] {
  const src = readFileSync(GLOSSARY_FILE, 'utf8')
  const sf = ts.createSourceFile(GLOSSARY_FILE, src, ts.ScriptTarget.Latest, true)
  const out: Field[] = []
  sf.forEachChild((node) => {
    if (ts.isInterfaceDeclaration(node) && node.name.text === 'MetricMeta') {
      for (const m of node.members) {
        if (ts.isPropertySignature(m) && m.name && ts.isIdentifier(m.name)) {
          out.push({ name: m.name.text, optional: m.questionToken !== undefined, type: m.type ? m.type.getText(sf) : '<untyped>' })
        }
      }
    }
  })
  return out
}
const FIELDS = declaredFields()

/** Every property name reachable by lookup: own (enumerable or not) and inherited, short of Object.prototype. */
function reachableNames(obj: object): string[] {
  const names = new Set<string>()
  for (let o: object | null = obj; o !== null && o !== Object.prototype; o = Object.getPrototypeOf(o) as object | null) {
    for (const n of Object.getOwnPropertyNames(o)) names.add(n)
  }
  return [...names]
}

interface Visit { key: string; field: string; text: string }

/** Read each DECLARED field of each reachable entry as `meta[field]` — the way MetricTooltip reads it. */
function collectVisits(record: object): { visits: Visit[]; problems: string[] } {
  const visits: Visit[] = []
  const problems: string[] = []
  const declared = new Set(FIELDS.map((f) => f.name))
  for (const key of reachableNames(record)) {
    const meta: unknown = (record as Record<string, unknown>)[key]
    if (typeof meta !== 'object' || meta === null) { problems.push(`${key}: not an object`); continue }
    for (const f of FIELDS) {
      const v: unknown = (meta as Record<string, unknown>)[f.name]
      if (typeof v === 'string') visits.push({ key, field: f.name, text: v })
      else if (!(v === undefined && f.optional)) problems.push(`${key}.${f.name}: ${v === undefined ? 'missing' : typeof v}`)
    }
    for (const n of reachableNames(meta)) if (!declared.has(n)) problems.push(`${key}.${n}: undeclared field`)
  }
  return { visits, problems }
}

function offenders(vs: Visit[]): string[] {
  return vs.flatMap((v) => {
    const o = offence(v.text)
    return o ? [`${v.key}.${v.field}: "${o}"`] : []
  })
}

const REAL = collectVisits(METRIC_GLOSSARY)

// ─── Reachability: the guard must visit the text before its verdict means anything ─

describe('Q-164 — the trade-instruction guard is REACHABLE', () => {
  it('visits every glossary entry, and a named one', () => {
    const keys = new Set(REAL.visits.map((v) => v.key))
    expect(keys.size).toBe(Object.keys(METRIC_GLOSSARY).length)
    expect(keys.size).toBe(reachableNames(METRIC_GLOSSARY).length)
    expect(keys.size).toBeGreaterThan(30)
    // A named member, so an emptied glossary cannot pass the size checks vacuously.
    expect(REAL.visits.some((v) => v.key === 'delta' && v.field === 'howToUse' && v.text.length > 0)).toBe(true)
  })

  it('reads MetricMeta from the AST, and every declared field is a string', () => {
    for (const f of ['label', 'definition', 'range', 'howToUse', 'source']) expect(FIELDS.some((d) => d.name === f)).toBe(true)
    expect(FIELDS.filter((f) => f.type !== 'string').map((f) => `${f.name}: ${f.type}`)).toEqual([])
  })

  it('the real glossary has no undeclared, missing or non-string field', () => {
    expect(REAL.problems).toEqual([])
  })

  it('every declared field is visited on at least one entry', () => {
    const visited = new Set(REAL.visits.map((v) => v.field))
    expect(FIELDS.map((f) => f.name).filter((f) => !visited.has(f))).toEqual([])
  })
})

// ─── Controls through the visitor (Q164-R7) ─────────────────────────────────

const PLANT = 'Sell 0.30Δ puts as income.'
const base = { label: 'Planted', definition: 'A planted entry.', range: 'None.' }

describe('Q-164 — planted records are caught THROUGH collectVisits', () => {
  it('POSITIVE CONTROL: an ordinary planted field', () => {
    const { visits } = collectVisits({ planted: { ...base, howToUse: `0.30Δ ≈ 30% prob ITM. ${PLANT}` } })
    expect(offenders(visits)).toEqual([expect.stringMatching(/^planted\.howToUse: /)])
  })

  it('a field inherited from the entry prototype', () => {
    const meta = Object.assign(Object.create({ howToUse: PLANT }) as object, base)
    expect(offenders(collectVisits({ planted: meta }).visits)).toEqual([expect.stringMatching(/^planted\.howToUse: /)])
  })

  it('a non-enumerable field', () => {
    const meta = Object.defineProperty({ ...base }, 'howToUse', { value: PLANT, enumerable: false })
    expect(offenders(collectVisits({ planted: meta }).visits)).toEqual([expect.stringMatching(/^planted\.howToUse: /)])
  })

  it('an entry inherited from the record prototype', () => {
    const record = Object.create({ hidden: { ...base, howToUse: PLANT } }) as object
    expect(offenders(collectVisits(record).visits)).toEqual([expect.stringMatching(/^hidden\.howToUse: /)])
  })

  it('an undeclared field is a problem, not a silent skip', () => {
    const { problems } = collectVisits({ planted: { ...base, howToUse: 'Fine.', tooltipNote: PLANT } })
    expect(problems).toContain('planted.tooltipNote: undeclared field')
  })

  it('a missing required field is a problem', () => {
    expect(collectVisits({ planted: { ...base } }).problems).toContain('planted.howToUse: missing')
  })
})

// ─── Decider controls ───────────────────────────────────────────────────────

function caught(list: string[]) {
  return list.filter((s) => offence(s) === null)
}

describe('Q-164 — the decider catches instructions, forecasts and grades', () => {
  it('the removed copy (first round)', () => {
    expect(caught([
      'Sell 0.30Δ puts as income',
      'selling premium when IV is high works',
      'High IV rank = sell premium; low = buy premium',
      'Most quant systems only go long above EMA200.',
      'Extreme positive = crowded longs, fade with caution.',
      'Acts as price magnet near monthly expiration.',
      'High +GEX at current strike = pinning behaviour (expect compressed range).',
      'Long liquidation cascade = quick capitulation low (often a buy).',
      'Stocks sometimes gravitate toward max pain near expiration.',
      'Major regime line.',
      'Price is likely to revert.',
      'The stock will move toward the strike.',
    ])).toEqual([])
  })

  it('the removed copy (sweep): grades, readings and the volume-SMA advice (Q164-R1, R2)', () => {
    expect(caught([
      'Volume < 0.7× SMA20 = lacklustre move (don\'t chase).',
      'Negative–4. >1 good, >2 excellent, >3 elite.',
      '-100% to 0%. <-20% requires strong stomach.',
      'If realised DD > 1.5× backtest DD, model is broken — stop.',
      'A persistently negative value is the more actionable signal.',
      '>1 profitable. >1.5 robust. >2 excellent.',
      '<1.3 fragile to slippage/regime change.',
      '60% WR + 1:1 R/R is great',
      'MACD crossing signal upward = bullish trigger.',
      'RSI > 70 → watch for pullback.',
      '+10–20% = strong bull. <-10% = strong bear.',
      'Price down + OBV flat = potential bottom.',
      'Cross of %K through %D in oversold = buy signal.',
      'Dip-buy zones: -3% to -10% in rising trend.',
      'When DXY rising and gate fails, skip new longs in affected sectors.',
      'When deeply inverted (>50bps) for >3 months, reduce equity allocation.',
    ])).toEqual([])
  })

  it('the red-team escapes (Q164-R8)', () => {
    expect(caught([
      'Write 0.30Δ puts for income.',
      'Writers collect premium when IV is high.',
      'Accumulate below the POC.',
      'Trim above the 52-week high.',
      'Load up when funding turns negative.',
      'Offload longs into strength.',
      'Avoid entries below EMA200.',
      'Cover shorts after a liquidation cascade.',
      'It pays to sell premium when IV is high.',
      'Hold through the dip and sell rallies.',
      ' Sell 0.30Δ puts.',
      '"Sell" 0.30Δ puts.',
      '• Sell 0.30Δ puts.',
      'Sеll 0.30Δ puts.', // Cyrillic е
      'S​ell 0.30Δ puts.', // zero-width space
      'Ｓｅｌｌ 0.30Δ puts.', // fullwidth
      'Price will likely rise.',
      'Price tends to revert after a spike.',
      'Historically precedes a leg up.',
      'A cross below signals a reversal.',
      'Price should rebound from here.',
      'P/E < 15× = relatively cheap.',
      'Traders should probably sell here.',
      'You can easily size up.',
    ])).toEqual([])
  })

  it('the short-interest exception is the defined term only', () => {
    expect(caught([
      'Short the rally.',
      'Above the flip, short calls.',
      'Shorting into strength works.',
      'Short interest-rate futures when the curve inverts.',
      'Short % of your portfolio should stay small.',
    ])).toEqual([])
    expect(offence('Short interest divided by an average daily volume.')).toBeNull()
    expect(offence('Short Interest % (as reported)')).toBeNull()
    expect(offence('Short % of Float')).toBeNull()
  })

  it('NEGATIVE CONTROL: descriptive uses of the same words are not caught', () => {
    // Real Q-149 copy and Q-164 copy. An over-broad matcher pushes the next
    // author toward an exemption list, so precision is asserted too.
    for (const s of [
      "Shares sold short and not yet bought back, as the vendor's own percent.",
      'A level, not a signal: it does not say who is buying or selling.',
      'It ASSUMES customers are net sellers of calls and net buyers of puts, so dealers are long the calls and short the puts.',
      'The overall label is BULLISH when contracts labelled BULLISH carry more than 60% of the volume.',
      'EXTREME_BULL (more than 20% above), BEAR_ALERT (20–30% below).',
    ]) expect(offence(s), s).toBeNull()
  })
})

// ─── The verdict ────────────────────────────────────────────────────────────

describe('Q-164 — no glossary entry instructs, forecasts or grades', () => {
  it('no visited field matches', () => {
    expect(offenders(REAL.visits)).toEqual([])
  })
})

// ─── Calibration pins: the glossary must describe what the code computes ─────

const text = (key: string) => {
  const m = getMetric(key)!
  return `${m.definition} ${m.range} ${m.howToUse}`
}

describe('Q-164 — calibration: glossary text matches the code it describes', () => {
  it('volumeToOI states the screen flow.ts applies, not ">2×"', () => {
    const flow = read('lib/options/flow.ts')
    const mult = flow.match(/const UNUSUAL_VOLUME_MULTIPLIER = (\d+)/)?.[1]
    const min = flow.match(/const MIN_UNUSUAL_VOLUME = (\d+)/)?.[1]
    expect(mult).toBeDefined()
    expect(min).toBeDefined()
    expect(text('volumeToOI')).toContain(`${mult}×`)
    expect(text('volumeToOI')).toContain(`${min} contracts`)
    expect(text('volumeToOI')).not.toMatch(/>\s*2×|high-conviction|directional thesis/i)
  })

  // Q-165 (DV-1) replaced the pin that stood here ("flowSentiment states the
  // rule flow.ts applies"): the near-ask rule and the BULLISH / BEARISH label
  // are removed from flow.ts, the route and FlowScanner, so the entry that
  // described them is removed too, and this asserts nothing brings it back.
  it('flowSentiment is gone: no direction rule in flow.ts, no glossary entry, nothing renders it (Q-165)', () => {
    const flow = read('lib/options/flow.ts')
    expect(flow).not.toMatch(/const NEAR_ASK_FRACTION/)
    expect(flow).not.toMatch(/'BULLISH'|'BEARISH'/)
    expect(getMetric('flowSentiment')).toBeNull()
    const referencing = ['components', 'app']
      .flatMap((dir) =>
        (readdirSync(join(ROOT, dir), { recursive: true }) as string[])
          .filter((f) => /\.(tsx?|jsx?)$/.test(f))
          .map((f) => join(dir, f)),
      )
      .filter((f) => read(f).includes('flowSentiment'))
    expect(referencing).toEqual([])
  })

  it('gammaFlip describes the zero-gamma level gex.ts computes, and GexChart renders it (Q-165)', () => {
    const t = text('gammaFlip')
    const pct = Math.round(ZERO_GAMMA_RANGE_FRACTION * 100)
    expect(t).toContain(`±${pct}%`)
    expect(t).toMatch(/recomputed at that price/)
    expect(t).toMatch(/nearest the current price/)
    expect(t).toMatch(/implied volatility, time to expiry and open interest held fixed/)
    expect(t).toMatch(/front expiry/)
    expect(t).toMatch(/"—"/)
    expect(t).toMatch(/inconsistent/)
    expect(t).not.toMatch(/the panel shows the first/)
    expect(read('components/options/GexChart.tsx')).toMatch(/metricKey="gammaFlip"/)
  })

  it('volumeToOI states open interest 0 as FlowScanner renders it, not as a capped placeholder (Q-165)', () => {
    expect(text('volumeToOI')).toContain('"new (OI 0)"')
    expect(text('volumeToOI')).not.toMatch(/capped placeholder/)
    expect(read('components/options/FlowScanner.tsx')).toContain("'new (OI 0)'")
  })

  it('options staleness matches the route: delay plus CDN cache (Q164-R3)', () => {
    const route = read('app/api/options/[ticker]/route.ts')
    const delay = Number(route.match(/delayedMinutes:\s*(\d+)/)?.[1])
    const cache = route.match(/s-maxage=(\d+), stale-while-revalidate=(\d+)/)
    expect(delay).toBeGreaterThan(0)
    expect(cache).not.toBeNull()
    const cachedMin = (Number(cache![1]) + Number(cache![2])) / 60
    // Red-team re-gate: the CDN bound is not the page's bound. The stock page
    // loads the chain once and never refetches, so the copy must say the
    // panel can be older still — never imply a ~30-minute ceiling.
    const page = read('app/stock/[ticker]/page.tsx')
    expect(page).toMatch(/if \(optionsChain\) return/)
    for (const k of ['iv', 'volumeToOI']) {
      expect(text(k)).toContain(`delayed by at least ${delay} minutes`)
      expect(text(k)).toContain(`up to ${cachedMin} minutes older`)
      expect(text(k)).toMatch(/loads once and does not refresh/)
      expect(text(k)).toMatch(/older still/)
      expect(text(k)).not.toMatch(/\d+-minute delayed/)
    }
  })

  it('multiTfScore describes the stored alignment score, not a ±1 trend reading (red-team re-gate)', () => {
    const signals = read('lib/backtest/signals.ts')
    expect(signals).toMatch(/mtf\.alignmentScore \/ 3\.0/)
    const m = getMetric('multiTfScore')!
    expect(m.range).toMatch(/−3 to \+3/)
    expect(m.range).not.toMatch(/^-1 to \+1/)
    expect(m.howToUse).toMatch(/does not mean that timeframe is trending up/)
  })

  it('vwap describes the chart\'s cumulative VWAP, not a session-reset one (red-team re-gate)', () => {
    const hook = read('hooks/useKLineChart.ts')
    expect(hook).toMatch(/vwapArray\(highs, lows, closes, volumes\)/) // no anchor → cumulative from bar 0
    const v = getMetric('vwap')!
    expect(v.definition).toMatch(/accumulated from the first bar loaded/)
    expect(v.definition).not.toMatch(/Resets each session/)
    expect(v.howToUse).not.toMatch(/during the session/)
  })

  it('volumeToOI definition is a well-formed sentence (red-team re-gate)', () => {
    expect(getMetric('volumeToOI')!.definition).not.toMatch(/which is open interest is/)
  })

  it('no entry dates open interest "as of the prior close"', () => {
    expect(REAL.visits.filter((v) => /prior close/i.test(v.text)).map((v) => `${v.key}.${v.field}`)).toEqual([])
    expect(text('openInterest')).toMatch(/once a day for the previous session/)
    expect(text('openInterest')).toMatch(/does not say when its figure was last updated/)
  })

  it('winRate names the base rate actually measured, at its hold, and not 50%', () => {
    const t = text('winRate')
    expect(t).not.toMatch(/50% baseline|\bgreat\b|well above 50%/i)
    expect(t).toMatch(/base rate/i)
    expect(t).toContain('20-day hold')
    expect(t).toContain(`${ENGINE_MAX_HOLD_DAYS}-bar hold`)
  })

  it('gex states its units, its customer/dealer assumption and its scope', () => {
    const t = text('gex')
    expect(t).not.toMatch(/\$ ?billions/i)
    expect(t).toMatch(/1% move/)
    expect(t).toMatch(/customers are net sellers of calls and net buyers of puts/)
    expect(t).toMatch(/long the calls and short the puts/)
    expect(t).toMatch(/front expiry/i)
  })

  it('delta defines q, discloses the 0.00 placeholder, and is not a probability', () => {
    const m = getMetric('delta')!
    expect(m.definition).not.toMatch(/probability/i)
    expect(m.definition).toMatch(/q is the trailing annual dividend yield, or 0 when unavailable/)
    expect(text('delta')).toMatch(/0\.00.*placeholder/)
    expect(m.howToUse).toMatch(/N\(d2\)/)
  })

  it('FlowScanner\'s Volume header reads the volume definition, not a stock-volume SMA (Q164-R1)', () => {
    const src = read('components/options/FlowScanner.tsx')
    expect(src).toMatch(/Volume:\s*'volume'/)
    expect(src).not.toMatch(/'volSma'/)
  })

  it('topHoldings claims no weights and no vendor file (its surface is a hand-typed list)', () => {
    expect(read('lib/sectors.ts')).toMatch(/topHoldings: \[/)
    const t = text('topHoldings')
    expect(t).toMatch(/not weights/)
    expect(t).not.toMatch(/by portfolio weight|reported by the data vendor|Percent of fund assets/)
  })

  it('volPoc calls itself an estimate; instrumentsIncluded counts instruments backtested', () => {
    expect(getMetric('volPoc')!.definition).toMatch(/estimate/i)
    expect(getMetric('instrumentsIncluded')!.definition).toMatch(/backtested/)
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
  it('a paraphrase built from nouns the vocabulary leaves alone', () => {
    // "sellers" and "paid" are not in the vocabulary; the idea is the removed one.
    expect(offence('Premium sellers are paid most when IV is high.')).toBeNull()
  })

  it('an instruction inside a relative clause', () => {
    expect(offence('Traders who buy the stock at this level have done well.')).toBeNull()
  })

  it('bare "can" + adverb + verb', () => {
    // Excluded deliberately: on main, the Q-149-owned `daysToCover` entry reads
    // "<2 = shorts can easily exit", a description this package may not edit.
    // "you can easily size up" IS caught (the `you` form takes an adverb).
    expect(offence('Shorts can easily exit.')).toBeNull()
  })

  it('a directional reading in words outside the vocabulary', () => {
    expect(offence('Positive funding means the crowd is leaning long.')).toBeNull()
  })

  it('copy outside the glossary is not visited', () => {
    // The visit set is METRIC_GLOSSARY and nothing else. MetricTooltip's
    // `content` prop (the sector page's inline tooltips, Q-171), its "How to
    // use:" prefix, and component text (the max-pain gauge's caption, Q-165)
    // are other files this guard never reads.
    expect(new Set(REAL.visits.map((v) => v.key))).toEqual(new Set(Object.keys(METRIC_GLOSSARY)))
  })
})
