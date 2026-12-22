import { runDcf, type DcfResult } from './dcf'
import { computeAdaptiveBands } from './priceBands'
import { annualizedVolFromCloses, measureAnnualizedVol } from './volatility'
import {
  sma,
  rsi,
  macd,
  bollinger,
  atr,
  maxDrawdown,
  dailyReturns,
  sharpeRatio,
  sortinoRatio,
  trendLabel,
  ma200Regime,
  type OhlcBar,
  type MA200Regime,
} from './technicals'
import { alignCloses, logReturns, correlation, excessReturn } from './relativeStrength'
import { bandPosition, computeResearchScore, type TrailingPeGap } from './researchScore'
import { classicPivots, priorSessionBar } from './pivots'
import { parseEarningsSnapshot } from './earningsParse'

type AnyRec = Record<string, unknown>

function num(x: unknown): number | null {
  if (typeof x === 'number' && Number.isFinite(x)) return x
  return null
}

/**
 * Q-175: yahoo-finance2 `financialData.debtToEquity` is total debt / total
 * equity x 100, a PERCENT. Production values for four large issuers
 * ranged from about 38 to 457 (backlog Q-175 `notes_2026_11_29`, measured by
 * the Q-162 red-team; records on PR #258). Read as ratios those are 38x-457x,
 * which no listed issuer carries. The quality
 * rubric (`lib/quant/researchScore.ts`, thresholds 0.5x and 2x) and the Debt/Eq
 * tile read a RATIO, so the value is converted here, once, at the payload
 * boundary, and nowhere else.
 */
export const YAHOO_DEBT_TO_EQUITY_PERCENT_SCALE = 100

/**
 * Yahoo's percent debt/equity as a ratio (84.5 -> 0.845); null when absent
 * or not a finite number. A NEGATIVE value (negative book equity) is passed
 * through unchanged in sign: it is not a leverage measurement, and consumers
 * must not read it as low leverage (`qualityScore`, the Summary tile).
 */
export function debtToEquityRatioFromYahoo(x: unknown): number | null {
  const v = num(x)
  return v == null ? null : v / YAHOO_DEBT_TO_EQUITY_PERCENT_SCALE
}

/**
 * Q-175 red-team R1: the percent convention is CHECKED against the balance
 * sheet when the inputs exist, so a vendor that ever sends a ratio is not
 * divided again and read as low leverage (an I2 fail-open).
 *
 * Implied D/E = total debt / (book value per share x shares outstanding). That
 * equity figure can differ from the vendor's own (share-count timing, preferred
 * stock, minority interest), but not by orders of magnitude, while a
 * percent-for-ratio confusion is exactly a factor of 100. The bound is the
 * geometric midpoint of 1 and 100: two readings within 10x of each other agree.
 */
export const DE_UNIT_AGREEMENT_MAX_FACTOR = 10

/** Why a reported debt/equity was not used (the tile and the score say so). */
export const DE_UNIT_CHECK_FAILED_REASON =
  'debt/equity unit check failed: the vendor figure does not agree with total debt / book equity'

export interface DebtToEquityReading {
  /** Debt/equity as a ratio, or null. Negative = negative book equity (not a leverage reading). */
  ratio: number | null
  /** Set when a reported figure was rejected; null when it was used or never reported. */
  reason: string | null
}

/**
 * Yahoo's debt/equity as a ratio, reconciled with total debt / book equity
 * when all three balance-sheet inputs exist; the documented percent convention,
 * unchecked, when they do not. A zero reading agrees only with zero debt, and
 * readings of opposite sign never agree.
 */
export function reconcileDebtToEquity(
  rawDebtToEquity: unknown,
  totalDebt: unknown,
  bookValuePerShare: unknown,
  sharesOutstanding: unknown,
): DebtToEquityReading {
  const ratio = debtToEquityRatioFromYahoo(rawDebtToEquity)
  if (ratio == null) return { ratio: null, reason: null }
  const debt = num(totalDebt)
  const bvps = num(bookValuePerShare)
  const shares = num(sharesOutstanding)
  if (debt == null || debt < 0 || bvps == null || bvps === 0 || shares == null || shares <= 0) {
    return { ratio, reason: null }
  }
  const implied = debt / (bvps * shares)
  const agree =
    ratio === 0 || implied === 0
      ? ratio === 0 && implied === 0
      : Math.sign(ratio) === Math.sign(implied) &&
        Math.abs(ratio) / Math.abs(implied) <= DE_UNIT_AGREEMENT_MAX_FACTOR &&
        Math.abs(implied) / Math.abs(ratio) <= DE_UNIT_AGREEMENT_MAX_FACTOR
  return agree ? { ratio, reason: null } : { ratio: null, reason: DE_UNIT_CHECK_FAILED_REASON }
}

/** The three `quote()` fields the payload reads, from ONE answer so they cannot disagree about its age. */
export interface QuoteEarningsRow {
  trailingPE?: unknown
  epsTrailingTwelveMonths?: unknown
  quoteType?: unknown
}

export interface TrailingPeReading {
  /** A positive reported multiple, or null. Never zero, never negative. */
  value: number | null
  /** Why `value` is null; null when there is one. */
  gap: 'negative earnings' | 'quote unavailable' | 'not reported' | null
}

/**
 * Q-177: the trailing P/E, from the `quote()` row. It was read from
 * `defaultKeyStatistics`, where yahoo-finance2 3.13.2 does not declare it and
 * Yahoo does not send it, so it was always null.
 *
 * For the one loss-maker checked, Yahoo sent no P/E and did send a trailing EPS
 * (its sign was not recorded; if it were not negative this reads "not reported").
 * The EPS is read for its SIGN alone: dividing the price by it would mix currencies
 * for a depositary receipt, whose EPS may be in the reporting currency.
 */
export function readTrailingPe(row: QuoteEarningsRow | null | undefined): TrailingPeReading {
  if (row == null) return { value: null, gap: 'quote unavailable' }
  const pe = num(row.trailingPE)
  const eps = num(row.epsTrailingTwelveMonths)
  if (eps != null ? eps < 0 : pe != null && pe < 0) return { value: null, gap: 'negative earnings' }
  return pe != null && pe > 0 ? { value: pe, gap: null } : { value: null, gap: 'not reported' }
}

/** Yahoo's `quoteType` for a single operating company. */
const SINGLE_COMPANY_QUOTE_TYPE = 'EQUITY'

/**
 * Q-176 / Q-146: why forward EPS × P/E is not a valuation anchor. There is no
 * input for which it is one, so this always returns a reason:
 *   - × forward P/E: that ratio is price / forward EPS, so the product is the price.
 *   - × trailing P/E: price × (forward EPS / trailing EPS). It moves one for one
 *     with the price, so its gap to the price is only the expected EPS growth.
 *   - no positive P/E: this used to assume 18, a number from no source.
 * An anchor here would need a multiple that does not come from this company's
 * own price (peers, or its own history), and the platform holds neither.
 */
export function forwardEarningsAnchorRefusal(
  forwardEps: number | null,
  forwardPe: number | null,
  trailingPe: number | null,
): string {
  const lead = 'Not used in the composite:'
  if (forwardEps == null) return `${lead} Yahoo reported no forward EPS.`
  if (forwardEps <= 0) return `${lead} the forward EPS estimate is not positive.`
  if (forwardPe != null && forwardPe > 0) {
    return `${lead} forward P/E is the price divided by forward EPS, so forward EPS × forward P/E is the current price again, not separate evidence of value.`
  }
  if (trailingPe != null && trailingPe > 0) {
    return `${lead} forward EPS × trailing P/E is the current price scaled by expected EPS growth, so it moves with the price and is not separate evidence of value.`
  }
  return `${lead} no positive P/E is available, and none is assumed.`
}

/**
 * Q-146: the fewest anchors a composite fair value may have. The two that exist
 * (DCF base, analyst mean target) are not computed from the price. With one, the
 * "composite" would be that one anchor under another name, for example the
 * analyst target alone for a company whose cash flow is negative.
 */
export const MIN_BAND_ANCHORS = 2

/** Yahoo `endDate`-style cells: `{ fmt, raw }`. */
function yahooDateCell(x: unknown): string | number | null {
  if (!x || typeof x !== 'object') return null
  const o = x as AnyRec
  const fmt = o.fmt
  const raw = o.raw
  if (typeof fmt === 'string' || typeof fmt === 'number') return fmt
  if (typeof raw === 'string' || typeof raw === 'number') return raw
  return null
}

function extractStatementRows(moduleObj: unknown, fallbacks: string[]): AnyRec[] {
  if (!moduleObj || typeof moduleObj !== 'object') return []
  const o = moduleObj as AnyRec
  for (const k of fallbacks) {
    const v = o[k]
    if (Array.isArray(v)) return v as AnyRec[]
  }
  return []
}

/** Which field the DCF's starting cash flow came from (accountant S11). */
export type Fcf0Source = 'financialData.freeCashflow' | 'statement.freeCashflow' | 'statement.ocfLessCapex'

/**
 * The DCF's starting cash flow, and where it came from. Positive only: a DCF
 * grows a cash flow forward, and growing a negative one is not a valuation
 * (accountant S4 — the OCF − capex fallback used to return a negative value,
 * which then produced a silent null with no reason).
 */
function pickFcf0(cashflowModule: unknown, financialData: AnyRec | null): { value: number; source: Fcf0Source } | null {
  const fc = num(financialData?.freeCashflow)
  if (fc && fc > 0) return { value: fc, source: 'financialData.freeCashflow' }
  const cashflowHistory = extractStatementRows(cashflowModule, [
    'cashflowStatements',
    'cashflowStatementHistory',
  ])
  if (cashflowHistory.length === 0) return null
  const latest = cashflowHistory[0] as AnyRec
  const fcf = num(latest?.freeCashflow)
  if (fcf && fcf > 0) return { value: fcf, source: 'statement.freeCashflow' }
  const ocf = num(latest?.totalCashFromOperatingActivities)
  const capexRaw = num(latest?.capitalExpenditures)
  if (ocf != null && capexRaw != null) {
    const v = ocf - Math.abs(capexRaw)
    return v > 0 ? { value: v, source: 'statement.ocfLessCapex' } : null
  }
  return null
}

function lastAnnualBalanceSheets(rows: AnyRec[], max = 5): AnyRec[] {
  return rows.slice(0, max)
}

function firstString(a: unknown, b: unknown, key: string): string | null {
  for (const o of [a, b]) {
    if (o && typeof o === 'object') {
      const v = (o as AnyRec)[key]
      if (typeof v === 'string' && v.trim() !== '') return v.trim()
    }
  }
  return null
}

/** Yahoo's display strings use hyphens; tolerate dash variants and spacing. */
const normLabel = (s: string) => s.replace(/[‒-―]/g, '-').replace(/\s+/g, ' ').trim().toLowerCase()

/**
 * Industries inside Financial Services where operating cash flow IS separable
 * from financing, so an FCF DCF can apply. Everything else in the sector is
 * refused — an allowlist, because a denylist has to know every lender label
 * (accountant B3: REIT - Mortgage and Financial Conglomerates were admitted,
 * Insurance Brokers wrongly refused).
 */
export const DCF_ADMITTED_FINANCIAL_INDUSTRIES = ['Insurance Brokers', 'Financial Data & Stock Exchanges']

/** Lender and balance-sheet labels refused wherever they appear, whatever the sector says. */
const BALANCE_SHEET_INDUSTRY = /^(?:banks\b|insurance\b(?! brokers)|capital markets|mortgage finance|financial conglomerates|reit - mortgage)/

/** A shell or blank-check company has no operating business for an FCF DCF to value. */
const SHELL_INDUSTRY = /^shell companies\b/

/** Labels Yahoo uses for a MIX of separable and balance-sheet businesses, which no field splits. */
const MIXED_INDUSTRY = /^(?:credit services|asset management)\b/

const BALANCE_SHEET_REASON =
  'the balance sheet is the product (deposits, reserves, borrowings), so cash flow cannot be separated from financing.'

/**
 * Whether an FCF-based DCF applies, as the reason it does not (null = applies).
 *
 * Fails CLOSED (accountant B2): an unknown classification refuses rather than
 * proceeds — the refusal-gate rule in CLAUDE.md. Damodaran (2012) ch. 21:
 * for financial-service firms, debt is raw material, not capital, so cash flow
 * to the firm cannot be defined.
 */
export function dcfApplicability(c: { sector: string | null; industry: string | null }): string | null {
  const sector = c.sector ? normLabel(c.sector) : null
  const industry = c.industry ? normLabel(c.industry) : null
  if (sector === null && industry === null) {
    return "The company's sector and industry are unavailable, so whether an FCF DCF applies cannot be checked."
  }
  if (industry !== null && BALANCE_SHEET_INDUSTRY.test(industry)) {
    return `An FCF DCF does not apply to ${c.industry}: ${BALANCE_SHEET_REASON}`
  }
  if (industry !== null && SHELL_INDUSTRY.test(industry)) {
    return `An FCF DCF does not apply to ${c.industry}: a shell or blank-check company has no operating business whose cash flow could be valued.`
  }
  if (industry !== null && MIXED_INDUSTRY.test(industry)) {
    return `An FCF DCF is not applied to ${c.industry}: this label can cover lenders or leveraged investment vehicles as well as fee businesses, and no field separates them.`
  }
  if (sector === 'financial services') {
    const admitted = industry !== null && DCF_ADMITTED_FINANCIAL_INDUSTRIES.some((a) => normLabel(a) === industry)
    if (!admitted) {
      // Accountant re-gate N3a: the balance-sheet reason is true of banks and
      // insurers, not of every label this default catches, so it is not used here.
      return `An FCF DCF is not applied to ${c.industry ?? 'this Financial Services company (industry unavailable)'}: inside Financial Services only ${DCF_ADMITTED_FINANCIAL_INDUSTRIES.join(' and ')} are admitted, because elsewhere in the sector cash flow usually cannot be separated from financing.`
    }
  }
  // Accountant re-gate N1: a Real Estate company with no industry could be a
  // mortgage REIT, which is refused above, so it is refused here too.
  if (sector === 'real estate' && industry === null) {
    return 'An FCF DCF is not applied: this Real Estate company has no industry label, so a mortgage REIT (a leveraged lender) cannot be ruled out.'
  }
  return null
}

/**
 * Scenario discount-rate offsets: the bear case adds 1.5pp, the bull case
 * removes 1pp. PROVENANCE: inherited unchanged from the pre-Q-086 implementation,
 * kept so the default scenarios do not move. They are sensitivity offsets, not
 * estimates of any company's risk premium, and no paper is claimed for them.
 * What changed (accountant S1): the bull rate was floored at an absolute 6%,
 * which pinned the bull value for every input from 4% to 7% and put the bull
 * rate ABOVE base at 4-5%. It is now never above base and never closer to
 * terminal growth than MIN_RATE_SPREAD.
 */
export const BEAR_RATE_DELTA = 0.015
export const BULL_RATE_DELTA = 0.01
/** Bear-case terminal growth cap. PROVENANCE: inherited unchanged from the pre-Q-086 code. */
export const BEAR_TERMINAL_GROWTH_CAP = 0.02
/**
 * The smallest discount-rate-minus-growth spread a scenario may use.
 *
 * The Gordon terminal value is FCF × (1+g) / (r − g), so its multiple of
 * next year's cash flow is 1 / (r − g) and diverges as the spread closes
 * (Damodaran, A. (2012). Investment Valuation, 3rd ed., ch. 12, the stable-
 * growth model). A 2pp spread caps that multiple at 50×. The 2pp is this
 * platform's choice of cap, not a sourced estimate; the accountant gate
 * measured 105,000/sh at a 0.01pp spread (S2).
 */
export const MIN_RATE_SPREAD = 0.02
/** Floating-point tolerance for the spread comparison; far below any slider step (0.5pp). */
const SPREAD_EPSILON = 1e-9

export function scenarioRates(q: { wacc: number; terminalGrowth: number }) {
  const base = q.wacc
  const bearTerminalGrowth = Math.min(q.terminalGrowth, BEAR_TERMINAL_GROWTH_CAP)
  const bull = Math.min(base, Math.max(base - BULL_RATE_DELTA, q.terminalGrowth + MIN_RATE_SPREAD))
  return { bear: base + BEAR_RATE_DELTA, base, bull, bearTerminalGrowth }
}

/** When the inputs do not make bear <= base <= bull, say so instead of labelling them as if they did. */
export function scenarioOrderNote(
  q: { gBear: number; gBase: number; gBull: number },
  rates: { base: number; bull: number },
): string | null {
  const notes: string[] = []
  if (!(q.gBear <= q.gBase && q.gBase <= q.gBull)) notes.push('the growth inputs are not ordered bear ≤ base ≤ bull')
  if (rates.bull >= rates.base) notes.push('the bull discount rate cannot go below the base rate without closing on terminal growth, so it equals the base rate')
  return notes.length ? `Scenario labels are approximate: ${notes.join('; ')}.` : null
}

export interface FundamentalsQuery {
  wacc: number
  terminalGrowth: number
  gBear: number
  gBase: number
  gBull: number
}

export function buildFundamentalsPayload(
  symbol: string,
  quoteSummary: AnyRec,
  closes: number[],
  dates: string[],
  ohlc: OhlcBar[],
  spyCloses: number[],
  spyDates: string[],
  currentPrice: number | null,
  q: FundamentalsQuery,
  /**
   * The currency the price is quoted in, from the route's `quote()` row. The
   * route does not request the `price` quoteSummary module, so without this the
   * currency refusal below could never fire in production.
   */
  quoteCurrencyIn?: string | null,
  /** The route's `quote()` row (Q-177); null when that call failed. */
  quoteRow?: QuoteEarningsRow | null,
) {
  // Narrative text only. Classification (sector, industry) is read field by
  // field below, because the DCF refusal depends on it.
  const profile = (quoteSummary.summaryProfile || quoteSummary.assetProfile) as AnyRec | null
  const financialData = quoteSummary.financialData as AnyRec | null
  const keyStats = quoteSummary.defaultKeyStatistics as AnyRec | null
  const incomeHist = extractStatementRows(quoteSummary.incomeStatementHistory, [
    'incomeStatementHistory',
    'incomeStatements',
  ])
  const balanceHist = extractStatementRows(quoteSummary.balanceSheetHistory, [
    'balanceSheetHistory',
    'balanceSheets',
  ])
  const cashModule = quoteSummary.cashflowStatementHistory

  // `ordinarySharesNumber` was a second fallback here; it is not a
  // DefaultKeyStatistics field in yahoo-finance2 3.13.2, so it never fired.
  const shares = num(keyStats?.sharesOutstanding)
  const fcf0Pick = pickFcf0(cashModule, financialData)
  const fcf0 = fcf0Pick?.value ?? null

  // Q-086 (2026-10-17) — this is an FCFE model, and says so.
  //
  // `fcf0` is Yahoo's `financialData.freeCashflow`. Its exact definition is
  // NOT verified by this platform (yahoo-finance2 types it with no doc; the
  // accountant gate, reviews/q086-accountant-2026-10-17.md, Q1): it is TREATED
  // as cash available to equity holders with zero net borrowing, which is an
  // assumption, not an identity. The code used to discount it at a "WACC" and
  // subtract net debt built from `balanceSheetHistory` — the FCFF bridge. That
  // bridge was inert on the four tickers measured (AAPL/JPM/NEE/XOM,
  // 2026-10-16), whose balance-sheet rows carry only `endDate`, so net debt was
  // 0 there; tickers that still return the fields would have had debt
  // subtracted, and no longer do.
  //
  // Citation: Damodaran, A. (2012). Investment Valuation (3rd ed.), ch. 14 —
  // FCFE discounted at the cost of equity yields equity value directly.
  const classification = {
    // Field by field (accountant B2): `summaryProfile || assetProfile` took the
    // first truthy object, so `summaryProfile: {}` hid a populated assetProfile.
    sector: firstString(quoteSummary.summaryProfile, quoteSummary.assetProfile, 'sector'),
    industry: firstString(quoteSummary.summaryProfile, quoteSummary.assetProfile, 'industry'),
  }
  const reportingCurrency = typeof financialData?.financialCurrency === 'string' ? financialData.financialCurrency : null
  const quoteCurrency =
    typeof quoteCurrencyIn === 'string' && quoteCurrencyIn !== ''
      ? quoteCurrencyIn
      : typeof quoteSummary.price === 'object' && quoteSummary.price !== null && typeof (quoteSummary.price as AnyRec).currency === 'string'
        ? ((quoteSummary.price as AnyRec).currency as string)
        : null
  const dcfNotApplicable =
    dcfApplicability(classification) ??
    // Accountant S7: a per-share value in the reporting currency compared with
    // a price in the quote currency is not a valuation (a foreign ADR).
    (reportingCurrency && quoteCurrency && reportingCurrency !== quoteCurrency
      ? `The cash flow is reported in ${reportingCurrency} and the price is quoted in ${quoteCurrency}, and this model does not convert currencies or ADR share ratios.`
      : null) ??
    // Re-gate N2: a known reporting currency against an UNKNOWN quote currency
    // cannot be checked, so it refuses (the unknown-must-refuse rule of B2).
    (reportingCurrency && !quoteCurrency
      ? `The cash flow is reported in ${reportingCurrency} and the price's currency is unavailable, so whether they match cannot be checked.`
      : null)

  const fcfReason =
    fcf0 == null ? 'Yahoo supplied no positive free cash flow for this company, and a DCF needs one to grow.' : null
  const sharesReason = shares == null || shares <= 0 ? 'Yahoo supplied no shares outstanding, so a per-share value cannot be computed.' : null
  const spreadReason =
    // Compared with a tolerance (re-gate N5): 0.06 - 0.04 is 0.0199999… in
    // floating point, so an exact 2pp spread was refused on half the slider grid.
    q.wacc - q.terminalGrowth < MIN_RATE_SPREAD - SPREAD_EPSILON
      ? `The discount rate is within ${(MIN_RATE_SPREAD * 100).toFixed(0)} points of terminal growth, where the terminal value swamps everything and diverges; widen the gap.`
      : null
  /** Why there is no DCF at all, when there is none (accountant S4: every null carries a reason). */
  const dcfUnavailable = dcfNotApplicable ?? sharesReason ?? fcfReason ?? spreadReason

  const rates = scenarioRates(q)
  const canDcf = dcfUnavailable === null && shares != null && fcf0 != null
  const dcfBear = canDcf
    ? runDcf({ fcf0: fcf0 as number, shares: shares as number, wacc: rates.bear, terminalGrowth: rates.bearTerminalGrowth, explicitGrowth: q.gBear })
    : null
  const dcfBase = canDcf
    ? runDcf({ fcf0: fcf0 as number, shares: shares as number, wacc: rates.base, terminalGrowth: q.terminalGrowth, explicitGrowth: q.gBase })
    : null
  const dcfBull = canDcf
    ? runDcf({ fcf0: fcf0 as number, shares: shares as number, wacc: rates.bull, terminalGrowth: q.terminalGrowth, explicitGrowth: q.gBull })
    : null
  /** Accountant S1: the bear/base/bull labels must describe the inputs actually used. */
  const scenarioNote = scenarioOrderNote(q, rates)

  const forwardEps = num(keyStats?.forwardEps)
  const trailingPeReading = readTrailingPe(quoteRow)
  const trailingPe = trailingPeReading.value
  const forwardPe = num(keyStats?.forwardPE)
  const targetMean = num(financialData?.targetMeanPrice)
  // Q-177: a fund's trailing P/E is shown, not scored. Scoring it would put a
  // fund on exactly the 60% weight floor and switch on a total that
  // `MIN_OBSERVED_WEIGHT_PCT` documents as refused by design. Unknown types too.
  const scoreTrailingPe = trailingPe == null || quoteRow?.quoteType === SINGLE_COMPANY_QUOTE_TYPE
  const trailingPeGap: TrailingPeGap | null = scoreTrailingPe ? trailingPeReading.gap : 'not a single company'

  // Q-176: two anchors, neither computed from the price.
  const anchors: (number | null)[] = [dcfBase?.valuePerShare ?? null, targetMean]

  // Q-162 / DV-10b: null — never a default — unless the measured volatility is
  // finite and positive (too few closes, an overflowing return, or a flat
  // series are each refused, with the reason). The route maps a failed chart
  // fetch to closes = [] while quote() can still supply the price, so this is
  // the live failure path, not an edge.
  const volMeasure = measureAnnualizedVol(closes)
  const vol = volMeasure.annualized
  /** Why there is no volatility (and so no band), when there is none (accountant S4: every null carries a reason). */
  const volUnavailable = volMeasure.unavailableReason
  const price = currentPrice && currentPrice > 0 ? currentPrice : num(financialData?.currentPrice)
  // Accountant B5: a refused DCF must not reappear as buy/sell zones drawn
  // from what remains, which since Q-176 is the analyst target alone.
  // Q-162: nor is a band drawn without a measured volatility — the band's
  // width IS the volatility, so a band on an imputed one is a made-up band.
  // When volatility exists the band is computed exactly as before.
  const bands =
    price && price > 0 && dcfNotApplicable === null && vol != null
      ? computeAdaptiveBands({
          currentPrice: price,
          anchors,
          anchorLabels: ['DCF base', 'analyst mean target'],
          minAnchors: MIN_BAND_ANCHORS,
          annualizedVol: vol,
        })
      : null

  const balances = lastAnnualBalanceSheets(balanceHist, 5).map((b) => ({
    endDate: yahooDateCell(b.endDate),
    totalAssets: num(b.totalAssets),
    totalLiab: num(b.totalLiab),
    equity: num(b.totalStockholderEquity),
    cash: num(b.cash),
    longTermDebt: num(b.longTermDebt),
    currentAssets: num(b.totalCurrentAssets),
    currentLiab: num(b.totalCurrentLiab),
  }))

  const incomes = incomeHist
    .slice(0, 5)
    .map((r) => ({
        endDate: yahooDateCell(r.endDate),
        revenue: num(r.totalRevenue),
        netIncome: num(r.netIncome),
        grossProfit: num(r.grossProfit),
      }))

  const deReading = reconcileDebtToEquity(
    financialData?.debtToEquity,
    financialData?.totalDebt,
    keyStats?.bookValue,
    keyStats?.sharesOutstanding,
  )
  const health = {
    // Q-175: a ratio from here on (Yahoo sends percent), checked against the
    // balance sheet when the inputs exist (red-team R1).
    debtToEquity: deReading.ratio,
    currentRatio: num(financialData?.currentRatio),
    quickRatio: num(financialData?.quickRatio),
    returnOnEquity: num(financialData?.returnOnEquity) ?? num(keyStats?.returnOnEquity),
    profitMargin: num(financialData?.profitMargins),
    operatingMargin: num(financialData?.operatingMargins),
    ebitdaMargin: num(financialData?.ebitdaMargins),
    revenueGrowth: num(financialData?.revenueGrowth),
    earningsGrowth: num(financialData?.earningsGrowth),
  }

  const narrative = {
    name: (profile?.longName || profile?.shortName || symbol) as string,
    sector: classification.sector ?? undefined,
    industry: classification.industry ?? undefined,
    summary: (profile?.longBusinessSummary || '') as string,
    employees: num(profile?.fullTimeEmployees),
    website: profile?.website as string | undefined,
  }

  const market = {
    trailingPE: trailingPe,
    forwardPE: forwardPe,
    peg: num(keyStats?.pegRatio),
    priceToBook: num(keyStats?.priceToBook),
    beta: num(keyStats?.beta),
    enterpriseValue: num(keyStats?.enterpriseValue),
    bookValue: num(keyStats?.bookValue),
    targetMeanPrice: targetMean,
    targetHigh: num(financialData?.targetHighPrice),
    targetLow: num(financialData?.targetLowPrice),
    recommendationMean: num(financialData?.recommendationMean),
    numberOfAnalystOpinions: num(financialData?.numberOfAnalystOpinions),
  }

  const dcfPack: { bear: DcfResult | null; base: DcfResult | null; bull: DcfResult | null } = {
    bear: dcfBear,
    base: dcfBase,
    bull: dcfBull,
  }

  const signal = price && bands?.fairValueMid
    ? describeSignal(price, bands.buyZoneHigh, bands.sellZoneLow, bands.fairValueMid)
    : null

  const sma20 = sma(closes, 20)
  const sma50 = sma(closes, 50)
  const sma200 = sma(closes, 200)
  const rsi14 = rsi(closes, 14)
  const macdVal = macd(closes)
  const bb = bollinger(closes, 20, 2)
  const atr14 = ohlc.length >= 15 ? atr(ohlc, 14) : null
  const dd = maxDrawdown(closes)
  const dr = dailyReturns(closes)
  const sharpe = sharpeRatio(dr)
  const sortino = sortinoRatio(dr)
  const lastClose = closes.length ? closes[closes.length - 1] : null
  const atrStopLong =
    atr14 != null && lastClose != null ? lastClose - 2 * atr14 : null
  const atrStopShort =
    atr14 != null && lastClose != null ? lastClose + 2 * atr14 : null

  let trendScore: number | null = null
  if (price != null && sma50 != null && sma200 != null) {
    if (price > sma50 && sma50 > sma200) trendScore = 1
    else if (price < sma50 && sma50 < sma200) trendScore = -1
    else trendScore = 0
  }

  const aligned = alignCloses(dates, closes, spyDates, spyCloses)
  const lrA = logReturns(aligned.a)
  const lrB = logReturns(aligned.b)
  const nRet = Math.min(lrA.length, lrB.length)
  const corrSpy =
    nRet >= 30 ? correlation(lrA.slice(-126), lrB.slice(-126)) : null
  const excess20 =
    aligned.a.length > 25 ? excessReturn(aligned.a, aligned.b, 20) : null
  const excess60 =
    aligned.a.length > 65 ? excessReturn(aligned.a, aligned.b, 60) : null

  const bPos =
    price != null && bands?.fairValueMid != null
      ? bandPosition(price, bands.buyZoneHigh, bands.sellZoneLow, bands.fairValueMid)
      : null

  const researchScore = computeResearchScore({
    trailingPE: scoreTrailingPe ? trailingPe : null,
    trailingPEGap: trailingPeGap,
    forwardPE: forwardPe,
    debtToEquity: health.debtToEquity,
    debtToEquityUnavailableReason: deReading.reason,
    returnOnEquity: health.returnOnEquity,
    profitMargin: health.profitMargin,
    rsi14,
    trendScore,
    pctB: bb.pctB,
    excessVsSpy60d: excess60,
    bandPosition: bPos,
  })

  // Floor-trader pivots: derive from the most-recent COMPLETED session's HLC.
  // priorSessionBar inspects dates to distinguish "last bar is today's intraday"
  // (use length-2) from "last bar IS yesterday/the prior complete session"
  // (use length-1). Previous code always took length-2 and silently returned
  // 2-day-old data on weekends, holidays, and pre-market hits.
  let pivots: ReturnType<typeof classicPivots> | null = null
  const prior = priorSessionBar(ohlc, dates)
  if (prior) {
    pivots = classicPivots(prior.high, prior.low, prior.close)
  }

  const earnings = parseEarningsSnapshot(quoteSummary as Record<string, unknown>)

  const slice52 = closes.length >= 60 ? closes.slice(-Math.min(252, closes.length)) : closes
  const high52w = slice52.length ? Math.max(...slice52) : null
  const low52w = slice52.length ? Math.min(...slice52) : null
  // Phase 13 S2 audit (cross-cutting Pattern 1 — comment-vs-code drift):
  // posIn52w previously used `lastClose` (yesterday's daily-bar close) but
  // should use `price` (the LIVE intraday value) so the 52w-range position
  // reflects current market state, not yesterday's close. Fall back to
  // `lastClose` only when `price` is unavailable.
  const pricePoint = price != null && price > 0 ? price : lastClose
  const posIn52w =
    high52w != null && low52w != null && pricePoint != null && high52w > low52w
      ? (pricePoint - low52w) / (high52w - low52w)
      : null

  const vol20d = closes.length >= 22 ? annualizedVolFromCloses(closes.slice(-22)) : null
  const vol60d = closes.length >= 62 ? annualizedVolFromCloses(closes.slice(-62)) : null
  const volRegime20over60 =
    vol20d != null && vol60d != null && vol60d > 0 ? vol20d / vol60d : null

  /** 200-day MA deviation regime — buy-the-dip / falling-knife classifier */
  const ma200RegimeVal: MA200Regime | null =
    price != null && closes.length >= 220 ? ma200Regime(price, closes, rsi14) : null

  let fib: { fib382: number; fib500: number; fib618: number } | null = null
  if (high52w != null && low52w != null && high52w > low52w) {
    const r = high52w - low52w
    fib = {
      fib382: high52w - 0.382 * r,
      fib500: high52w - 0.5 * r,
      fib618: high52w - 0.618 * r,
    }
  }

  return {
    symbol,
    fetchedAt: new Date().toISOString(),
    narrative,
    market,
    health,
    // Q-175 red-team R1: why health.debtToEquity is null when a figure was reported.
    debtToEquityUnavailableReason: deReading.reason,
    /** Q-177: why market.trailingPE is null; null when there is one. */
    trailingPEUnavailableReason: trailingPeReading.gap,
    balances,
    incomes,
    dcf: {
      /** Q-086: Yahoo's free cash flow, treated as cash to equity, at a cost of equity — no debt bridge. */
      model: 'FCFE' as const,
      /** Why an FCF DCF does not apply to this company (a refusal; no bands are drawn). */
      notApplicable: dcfNotApplicable,
      /** Why no scenario was computed, for ANY reason — the refusal above, or a missing input. */
      unavailable: dcfUnavailable,
      /** When the bear/base/bull labels do not strictly describe the inputs used. */
      scenarioNote,
      inputs: {
        fcf0,
        fcf0Source: fcf0Pick?.source ?? null,
        shares,
        ...q,
        /** `wacc` is the legacy name of this input; it is used as a cost of equity (accountant S10). */
        discountRate: q.wacc,
        scenarioRates: rates,
      },
      scenarios: dcfPack,
    },
    anchors: {
      dcfBase: dcfBase?.valuePerShare ?? null,
      analystTarget: targetMean,
      /** Q-176: always null, and kept so a reader of this field sees a refusal; the reason is `forwardEarningsAnchorRefusal`. */
      forwardEarningsHeuristic: null,
    },
    forwardEarningsAnchorRefusal: forwardEarningsAnchorRefusal(forwardEps, forwardPe, trailingPe),
    volatility: {
      /** Q-162: null unless finite and positive — then `bands` is null and `unavailableReason` says why. */
      annualized: vol,
      sampleDays: closes.length,
      unavailableReason: volUnavailable,
    },
    bands,
    price,
    signal,
    technicals: {
      sma20,
      sma50,
      sma200,
      rsi14,
      macd: macdVal,
      bollinger: bb,
      atr14,
      atrStopLong,
      atrStopShort,
      trendLabel: trendLabel(sma50, sma200, (price ?? lastClose) || 0),
      maxDrawdownPct: dd?.maxDdPct ?? null,
      sharpe,
      sortino,
      vol20dAnnualized: vol20d,
      vol60dAnnualized: vol60d,
      volRegime20over60,
    },
    relative: {
      correlationVsSpy: corrSpy,
      excessReturn20dVsSpy: excess20,
      excessReturn60dVsSpy: excess60,
      alignedSessions: aligned.a.length,
    },
    researchScore,
    earnings,
    pivots,
    ma200Regime: ma200RegimeVal,
    range52w: {
      high: high52w,
      low: low52w,
      position: posIn52w,
    },
    fibRetracement: fib,
    dataLineage: {
      sources: [
        'Yahoo Finance quoteSummary: profile, financialData, defaultKeyStatistics, statements (balance, income, cash flow), calendarEvents, earningsHistory, recommendations.',
        'Yahoo Finance quote: price, currency, trailing P/E, quote type, and the sign of trailing EPS.',
        'Yahoo Finance daily chart (~800 sessions) for volatility, technicals, 52-week range, and SPY alignment for relative strength.',
      ],
      refresh:
        'Each GET to /api/fundamentals recomputes from Yahoo at request time (edge cache may reuse up to ~2 minutes). Quant Lab “Refresh” triggers a new request with your valuation sliders.',
      statementNote:
        'Statement dates and mapped fields follow Yahoo’s aggregation; verify filing time and restatements in primary issuer filings (e.g. SEC EDGAR).',
    },
  }
}

function describeSignal(
  price: number,
  buyHigh: number | null,
  sellLow: number | null,
  fair: number | null
): { label: string; detail: string } | null {
  if (buyHigh == null || sellLow == null || fair == null) return null
  if (price <= buyHigh) {
    return {
      label: 'Below buy-zone upper bound',
      detail: `Price is at or below the mechanical buy-zone ceiling (${buyHigh.toFixed(2)}) vs composite fair value ~${fair.toFixed(2)}.`,
    }
  }
  if (price >= sellLow) {
    return {
      label: 'Above sell-zone lower bound',
      detail: `Price is at or above the mechanical sell-zone floor (${sellLow.toFixed(2)}).`,
    }
  }
  return {
    label: 'Inside neutral band',
    detail: `Between buy-zone and sell-zone vs fair value ~${fair.toFixed(2)} — model is not aggressive either way.`,
  }
}
