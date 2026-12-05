/**
 * The wording decider shared by the glossary guard
 * (`trade-instruction-wording.test.ts`, Q-164) and the options-panel copy
 * guard (`__tests__/components/options/panelWording.test.tsx`, Q-165 R3).
 *
 * Moved here verbatim from the glossary guard so that both read ONE
 * vocabulary: a second copy would drift, and a guard whose rules drift from
 * the one it claims to mirror is the reachability defect again. Not a test
 * file — it registers no tests, so importing it runs nothing twice.
 */

// ─── Normalisation ──────────────────────────────────────────────────────────

/** Cyrillic and Greek letters that render like Latin ones ("Sеll" with a Cyrillic е). */
const CONFUSABLES: Record<string, string> = {
  а: 'a', е: 'e', о: 'o', р: 'p', с: 'c', у: 'y', х: 'x', і: 'i', ѕ: 's', ј: 'j', ԁ: 'd', ӏ: 'l', һ: 'h', ԛ: 'q', ԝ: 'w',
  А: 'A', В: 'B', Е: 'E', К: 'K', М: 'M', Н: 'H', О: 'O', Р: 'P', С: 'C', Т: 'T', Х: 'X', У: 'Y', І: 'I', Ѕ: 'S', Ј: 'J',
  α: 'a', ε: 'e', ι: 'i', κ: 'k', ν: 'v', ο: 'o', ρ: 'p', τ: 't', υ: 'u', χ: 'x',
  Α: 'A', Β: 'B', Ε: 'E', Ζ: 'Z', Η: 'H', Ι: 'I', Κ: 'K', Μ: 'M', Ν: 'N', Ο: 'O', Ρ: 'P', Τ: 'T', Υ: 'Y', Χ: 'X',
}
export function normalise(text: string): string {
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
export function offence(raw: string): string | null {
  const text = normalise(raw)
  for (const re of [IMPERATIVE, CONJ_VERB, PHRASE_INSTRUCTION, PREDICTION, GRADE]) {
    const m = text.match(re)
    if (m) return m[0].trim()
  }
  for (const m of text.matchAll(READING)) if (m[0] !== m[0].toUpperCase()) return m[0]
  return null
}
