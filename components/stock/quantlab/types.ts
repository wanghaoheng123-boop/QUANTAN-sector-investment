import type { AnnualTables } from '@/lib/data/yahooStatements'
/** One DCF scenario as the Valuation tab reads it. */
export interface DcfScenario {
  valuePerShare: number
  /** Present value of the terminal value; with enterpriseValue gives its share. */
  pvTerminal?: number
  /** Value of the discounted stream (equity value under FCFE). */
  enterpriseValue?: number
}

export type QuantLabPayload = {
  symbol: string
  /** Yahoo has prices and no company figures: a future, a currency pair, a money market fund. */
  noFundamentals?: boolean
  fetchedAt: string
  narrative: {
    name: string
    sector?: string
    industry?: string
    summary: string
    employees?: number | null
    website?: string
  }
  market: Record<string, number | null | undefined>
  health: Record<string, number | null | undefined>
  /** Q-175 red-team R1: why health.debtToEquity is null although a figure was reported. */
  debtToEquityUnavailableReason?: string | null
  balances: AnnualTables['balances']
  incomes: AnnualTables['incomes']
  /** null: unknown. Not always the currency of the company's other figures. */
  statementsCurrency?: AnnualTables['statementsCurrency']
  /** Why a table, a revenue or the currency is missing. */
  statementsNote?: AnnualTables['statementsNote']
  dcf: {
    /** Q-086: Yahoo's free cash flow, treated as cash to equity, at a cost of equity. */
    model?: 'FCFE'
    /** Why an FCF DCF does not apply to this company (a refusal; no bands are drawn). */
    notApplicable?: string | null
    /** Why no scenario was computed, for any reason. */
    unavailable?: string | null
    /** When the bear/base/bull labels do not strictly describe the inputs used. */
    scenarioNote?: string | null
    inputs: Record<string, unknown> & {
      scenarioRates?: { bear: number; base: number; bull: number; bearTerminalGrowth: number }
      gBase?: number
      terminalGrowth?: number
      fcf0Source?: 'financialData.freeCashflow' | 'statement.freeCashflow' | 'statement.ocfLessCapex' | null
    }
    scenarios: {
      bear: DcfScenario | null
      base: DcfScenario | null
      bull: DcfScenario | null
    }
    /** What the settings alone decide: the value as a multiple of the cash flow, and the change for one point of the rate. */
    effect?: { multiple: number; onePointMore: number; onePointLess: number | null } | null
  }
  anchors: Record<string, number | null>
  /** Q-162: `annualized` is null below the minimum sample; then there is no band, and `unavailableReason` says why. */
  volatility: { annualized: number | null; sampleDays: number; unavailableReason: string | null }
  bands: {
    fairValueMid: number | null
    buyZoneHigh: number | null
    sellZoneLow: number | null
    methodology: string
  } | null
  price: number | null
  /** The unit of every price here, as Yahoo spells it (GBp is pence). Null when unknown. */
  currency?: string | null
  /** The currency of the statements; often not the currency of the price. */
  reportingCurrency?: string | null
  signal: { label: string; detail: string } | null
  technicals?: {
    sma20: number | null
    sma50: number | null
    sma200: number | null
    rsi14: number | null
    macd: { line: number | null; signal: number | null; histogram: number | null }
    bollinger: { mid: number | null; upper: number | null; lower: number | null; pctB: number | null }
    atr14: number | null
    atrStopLong: number | null
    atrStopShort: number | null
    trendLabel: string
    maxDrawdownPct: number | null
    sharpe: number | null
    sharpeStandardError: number | null
    sortino: number | null
    ratiosUnavailable: string | null
    returnDays: number
    vol20dAnnualized?: number | null
    vol60dAnnualized?: number | null
    volRegime20over60?: number | null
  }
  relative?: {
    correlationVsSpy: number | null
    /** Why there is no correlation, when the reason is the market's hours. */
    correlationUnavailable: string | null
    excessReturn20dVsSpy: number | null
    excessReturn60dVsSpy: number | null
    /** Set when the price is not in US dollars. */
    currencyNote?: string | null
    alignedSessions: number
  }
  researchScore?: {
    /** Q-162: null when the pillars with a score carry less than `minObservedWeight`. Never imputed. */
    total: number | null
    /** Why `total` is null, naming every pillar without a score; null when there is a total. */
    totalUnavailableReason: string | null
    observedPillars: number
    /** Declared weight (0–1) carried by the pillars with a score; the total is rescaled over it. */
    observedWeight: number
    minObservedWeight: number
    weights: string
    pillars: {
      name: string
      /** Null when the pillar's inputs are absent or not meaningful (a negative P/E). */
      score: number | null
      weight: number
      state: 'observed' | 'missing' | 'not_meaningful'
      detail: string
    }[]
    rubricLines?: string[]
    benchmarkNote?: string
  }
  dataLineage?: {
    sources: string[]
    refresh: string
    statementNote: string
  }
  earnings?: {
    nextEarningsDate: string | null
    nextEarningsIsEstimate?: boolean
    lastQuarterEnd: string | null
    lastEPSActual: number | null
    lastEPSEstimate: number | null
    epsCurrency: string | null
    lastSurprisePct: number | null
  }
  pivots?: { pivot: number; r1: number; s1: number; r2: number; s2: number; r3: number; s3: number; session: string } | null
  pivotsUnavailable?: string | null
  /** Why a figure in `market` is missing although Yahoo sent one. */
  marketGaps?: string[]
  ma200Regime?: {
    zone: string
    deviationPct: number | null
    slopePositive: boolean | null
    slopePct: number | null
    label: string
    color: string
    riskLevel: 'low' | 'medium' | 'high' | 'extreme'
    interpretation: string
    dipSignal: 'STRONG_DIP' | 'WATCH_DIP' | 'FALLING_KNIFE' | 'OVERBOUGHT' | 'IN_TREND' | 'INSUFFICIENT_DATA'
    dipSignalExplained: string
  } | null
  range52w?: { high: number | null; low: number | null; position: number | null }
  fibRetracement?: { fib382: number; fib500: number; fib618: number } | null
  priceSources?: {
    display: number | null
    yahoo: number | null
    bloomberg: number | null
  }
}

export type LlmBackendHealth =
  | { checked: false; status: 'unknown'; message: string }
  | {
      checked: true
      /** `check_failed`: our own status route answered non-2xx; the backend's state is unknown (Q-140). */
      status: 'ready' | 'config_error' | 'unreachable' | 'check_failed'
      message: string
      source?: string
      base?: string
    }

export type QuantLabSubTab = 'summary' | 'technicals' | 'financials' | 'valuation' | 'frameworks' | 'llm'
