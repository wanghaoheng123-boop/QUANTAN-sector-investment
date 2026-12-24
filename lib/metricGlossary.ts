/**
 * Metric Glossary — central source for tooltip explanations.
 *
 * Every entry covers: what the metric is, its range or units, and how to read it.
 * Phase 12 Sprint 1 follow-up: addresses the "users have no idea what they're looking at" complaint.
 *
 * Q-164: an entry is a DEFINITION, plus — where useful — a calibration caveat
 * saying what the figure does not tell you. It is never a trade instruction
 * ("sell", "fade", "size up"), never a forecast the platform has not tested
 * ("acts as a magnet", "expect a compressed range"), and never a skill claim
 * (CLAUDE.md I5). Tooltips are the surface closest to the regulated-advice
 * line (Q-083). `__tests__/architecture/trade-instruction-wording.test.ts`
 * visits every field of every entry and fails on that vocabulary.
 *
 * Format used by MetricTooltip:
 *   { label, definition, range, howToUse, source }
 */

export interface MetricMeta {
  /** Short canonical name, e.g. "RSI(14)" */
  label: string
  /** One-line plain-English definition */
  definition: string
  /** Typical numeric range or scale */
  range: string
  /**
   * How to read the figure, and what it does not tell you. Rendered under a
   * "How to use:" heading, but it is reading guidance — never an instruction
   * to trade (Q-164).
   */
  howToUse: string
  /** Where the methodology is documented (Wilder 1978, etc.) */
  source?: string
}

export const METRIC_GLOSSARY: Record<string, MetricMeta> = {
  // -------- Momentum --------
  rsi: {
    label: 'RSI(14)',
    definition: 'Relative Strength Index — momentum oscillator measuring recent gains vs losses.',
    // Q-164 R2: "watch for pullback / bounce", "momentum continuation" were
    // forecasts. The 30/70 lines are Wilder's conventions, kept as names.
    range: '0–100. By convention, above 70 is called overbought and below 30 oversold.',
    howToUse: 'The 30 and 70 lines are conventions, not levels this platform has tested as signals. In a sustained trend the reading can stay beyond either line for long periods.',
    source: 'Wilder (1978)',
  },
  macd: {
    label: 'MACD',
    definition: 'Moving Average Convergence Divergence — difference between EMA12 and EMA26, with signal-line crossover.',
    range: 'Unbounded. Sign matters more than magnitude.',
    // Q-164 R2: was "= bullish trigger … Use with RSI to filter false signals".
    howToUse: 'The sign says whether the faster average is above the slower one; the histogram is the gap between MACD and its signal line. A crossover is a conventional chart reading this platform has not tested as a signal.',
    source: 'Appel (1979)',
  },
  stoch: {
    label: 'Stochastic %K',
    definition: 'Where today\'s close sits inside the recent high–low range.',
    range: '0–100. <20 oversold, >80 overbought.',
    // Q-164: was "Cross of %K through %D in oversold = buy signal" — a trade
    // instruction for a crossover this platform has never tested.
    howToUse: 'A %K cross through %D is a conventional chart reading, not a signal this platform has tested. In strong trends the oscillator can stay near either extreme for long periods.',
    source: 'Lane (1950s)',
  },

  // -------- Trend --------
  ema50: {
    label: 'EMA(50)',
    definition: 'Exponential moving average over 50 bars — medium-term trend.',
    range: 'Same units as price.',
    // Q-164 R2: was "= uptrend … is a major regime signal".
    howToUse: 'Price above or below its EMA50 describes where the close sits against its medium-term average. The EMA50/EMA200 crossing (golden or death cross) is a conventional label, not a signal this platform has tested.',
  },
  ema200: {
    label: 'EMA(200)',
    definition: 'Exponential moving average over 200 bars — long-term trend benchmark.',
    range: 'Same units as price.',
    // Q-164: "Most quant systems only go long above EMA200" was an unsourced
    // claim about other people's systems, phrased as a rule to follow.
    howToUse: 'Price above or below its EMA200 describes where the close sits against its own long-run average — recent history, weighted toward the latest bars. It is a description, not a forecast.',
  },
  pctVsEma200: {
    label: '% vs EMA200',
    definition: 'How far current price is above/below the 200-bar EMA.',
    // Q-164 R2: was "= strong bull … euphoria (mean-revert risk) … capitulation
    // (bounce setup)" — readings and setups with unsourced bands.
    range: 'Percentage; positive above the EMA, negative below. No band is calibrated here.',
    howToUse: 'A distance from the long-run average. It does not forecast a move back toward the average or further from it, and this platform has not tested it as a signal.',
  },

  // -------- Volatility --------
  atr: {
    label: 'ATR(14)',
    definition: 'Average True Range — average daily price movement over 14 bars (absolute, not %).',
    // Q-164 R2: was "Use to size stop-losses … (potential breakout setup)".
    range: 'Same units as price.',
    howToUse: 'A measure of recent range, not of direction. Rising ATR means recent ranges have widened; it does not forecast a breakout or its direction.',
    source: 'Wilder (1978)',
  },
  atrPct: {
    label: 'ATR %',
    definition: 'ATR expressed as percent of current price.',
    // Q-164 R2: was "Position-size inversely to ATR% … (smaller positions, wider
    // stops)" — sizing instructions, with unsourced bands.
    range: 'Percentage of price.',
    howToUse: 'Puts recent range on a common scale across instruments at different prices. It describes recent ranges, not future ones.',
  },
  parkinsonVol: {
    label: 'Parkinson Vol',
    definition: 'Volatility estimator using daily high–low range (more efficient than close-to-close).',
    // Q-164 R2: "10–25% normal, >40% stressed" was an unsourced band, and
    // "Used as macro risk gate" was not checked against any caller.
    range: 'Annualised percentage.',
    howToUse: 'Uses only each bar\'s high and low, so it misses overnight gaps that close-to-close volatility includes. It describes the window measured, not the future.',
    source: 'Parkinson (1980)',
  },

  // -------- Volume --------
  volPoc: {
    label: 'Volume POC',
    // Q-164: "Acts as magnet/support", "= bearish", "= accumulation" were
    // predictions and intent readings that volume-by-price cannot support.
    // R2: lib/quant/volumeProfile.ts spreads each bar's volume evenly over its
    // high–low range (50 bins, last 50 bars) — an estimate, not a tape count.
    definition: 'Point of Control — an estimate of the price level where the most volume traded in the window, made by spreading each bar\'s volume evenly across its high–low range.',
    range: 'Same units as price.',
    howToUse: 'A description of where trading concentrated in the window. Volume does not say who initiated a trade, and whether price reacts at this level has not been tested on this platform.',
  },
  obv: {
    label: 'OBV',
    definition: 'On-Balance Volume — running cumulative volume, signed by daily price direction.',
    range: 'Unbounded; trend matters.',
    // Q-164 R2: was "= warning … weak rally … potential bottom".
    howToUse: 'A running total, so its level depends on where the count starts; only its changes carry information. Divergence from price is a conventional chart reading this platform has not tested.',
    source: 'Granville (1963)',
  },

  // -------- Multi-Timeframe / Regime --------
  multiTfScore: {
    label: 'Multi-TF Score',
    definition: 'Composite trend alignment across daily / weekly / monthly timeframes.',
    // Q-164 R2: was "+0.6 or higher = high-conviction long … day-trade only".
    range: '−3 to +3: the sum of three timeframe scores of −1, 0 or +1; a timeframe without enough data scores 0. The signal\'s weighted score uses this sum divided by 3.',
    howToUse: 'Each timeframe\'s score combines price against its 21-period EMA, an RSI term whose direction depends on the volatility regime (by default oversold adds), and MACD direction, so +1 does not mean that timeframe is trending up. A description, not a forecast.',
  },
  // Q-105: this described a seven-state bull/bear/euphoria classifier the
  // platform does not have. Its only render site is the backtest trade log,
  // whose Regime column shows the 200-SMA deviation zones below.
  regime: {
    label: 'Regime Zone',
    definition: 'Where the close sits against its 200-day SMA: EXTREME_BULL (more than 20% above), EXTENDED_BULL (10–20% above), HEALTHY_BULL (0–10% above), FIRST_DIP (0–10% below), DEEP_DIP (10–20% below), BEAR_ALERT (20–30% below), CRASH_ZONE (more than 30% below).',
    range: '7 zones, plus INSUFFICIENT_DATA.',
    howToUse: 'The zones below the SMA are where the strategy looks for dips; whether it buys also depends on the slope and proximity tests in the Strategy Rules.',
  },
  goldenCross: {
    label: 'Golden Cross',
    // Q-164 R2: was "classic … bullish regime trigger … institutional buy regime".
    definition: 'EMA50 crossing above EMA200. The opposite crossing is called a death cross.',
    range: 'Boolean (active or not).',
    howToUse: 'A conventional name for the relative position of two moving averages, not a signal this platform has tested.',
  },

  // -------- Performance Metrics --------
  // Q-143 (2026-12-05) — rewritten with the construction. The old entry gave
  // an unsourced quality scale (">1 good, >2 excellent, >3 elite") and told
  // the reader to compare strategies on Sharpe alone; the only surface using
  // this key (InstrumentTable) now shows the figure beside buy-and-hold of the
  // same name, and a scale invites reading the number without it.
  sharpe: {
    label: 'Sharpe Ratio',
    definition:
      'Annualised mean of the return in excess of the risk-free rate on the capital actually invested, ' +
      'divided by its volatility. Idle cash earns 0% here and is neither charged nor credited the risk-free ' +
      'rate, so the figure does not change with position size. Where serial correlation would lower it, the ' +
      'lower (Lo 2002) figure is shown; where it would raise it, it is not.',
    range: 'Unbounded, and on its own uninformative: it is a noisy estimate over a few years of data.',
    howToUse:
      'Read it beside buy-and-hold of the same name on the same basis, and the difference with its standard ' +
      'error: within 3 standard errors the result is indistinguishable from holding the same name (the |t| > 3 ' +
      'bar of Harvey, Liu & Zhu 2016). ' +
      'It says nothing about how little capital was invested — read it with the average invested share.',
    source: 'Sharpe (1994); Lo (2002); Jobson & Korkie (1981), Memmel (2003)',
  },
  sortino: {
    label: 'Sortino Ratio',
    // Q110-Q4b (2026-09-06) — the denominator moved from n_d to N, so the
    // disclosure written a day earlier ("divides by the COUNT OF SHORTFALL
    // PERIODS … not directly comparable") is now itself wrong and is replaced.
    // The figure IS the standard target semideviation and comparable as such.
    //
    // Q110-Q4 (2026-09-05) — three user-visible claims struck, each unsupported.
    //
    // 1. "correct denominator: n_d" asserted a CORRECTNESS verdict that the
    //    algebra reverses: LPM2 is an expectation over the full distribution,
    //    so its sample analogue divides by N; n_d yields the conditional
    //    shortfall severity instead. This implementation uses n_d — that is a
    //    convention worth disclosing, and calling it "correct" was the platform
    //    telling users a contested choice was settled.
    // 2. "Higher than Sharpe by ~30-50% typically" — MEASURED across ten
    //    instruments on the price path, the ratio ranges 0.57 to 5.88.
    // 3. ">1.5 indicates good downside management" — an unsourced quality
    //    threshold, which CLAUDE.md's house style forbids and which a
    //    definitional change to the denominator alone could push a name across.
    definition:
      'Like Sharpe, but only shortfalls below the target return enter the denominator. ' +
      'Downside deviation is the square root of the second lower partial moment — an average ' +
      'over ALL periods, with above-target periods contributing zero — so it captures how ' +
      'OFTEN you fall short as well as how far.',
    range: 'Unbounded. Compare against this platform\'s own history rather than a fixed threshold.',
    howToUse:
      'Read it against this platform\'s own history, not against a published threshold. ' +
      'It is shown as — when the return series has no dispersion, which is what a strategy ' +
      'that never opened a position produces.',
    source: 'Target semideviation (Fishburn 1977; Bawa 1975), as used by Sortino & van der Meer (1991)',
  },
  profitFactor: {
    label: 'Profit Factor',
    definition: 'Gross profit (sum of winning trades) divided by gross loss.',
    // Q-164 R2: ">1.5 robust. >2 excellent", "<1.3 fragile", "(dangerous)" —
    // unsourced grades.
    range: '0 upward. Above 1 means gross profit exceeded gross loss over the window.',
    howToUse: 'Sensitive to a few large trades and to trading costs; read it with the trade count. A high win rate beside a low profit factor means small wins and large losses.',
  },
  maxDrawdown: {
    label: 'Max Drawdown',
    definition: 'Largest peak-to-trough equity decline.',
    // Q-164 R2 (LIVE: InstrumentTable): "requires strong stomach", "Pre-approve
    // max DD you can mentally tolerate … model is broken — stop" — a grade and
    // instructions to the reader.
    range: '−100% to 0%.',
    howToUse: 'The worst decline in one historical path. Future declines can be deeper: the window contains only the declines that happened in it, so this is not a limit on what is possible.',
  },
  // Q-164 / QV-2: "50% baseline" and "60% WR + 1:1 R/R is great" judged the
  // figure against the wrong null. What is on file (scripts/benchmark-results.json
  // alwaysBuyBaseline) is an always-long base rate above 50% at a 20-day hold;
  // it has not been measured at the engine's 60-bar hold, and it differs by
  // instrument and by year. No number is written here: it moves with every
  // data refresh.
  winRate: {
    label: 'Win Rate',
    definition: 'Share of closed trades whose profit, net of the modelled trading cost, was positive.',
    range: '0–100%. With few trades it can land almost anywhere in that range by chance.',
    howToUse: 'The comparison that matters is the base rate, not 50%: how often an always-long position held for the same period, over the same window and universe, would also have ended positive. On this platform\'s present-day survivor universe that base rate has measured above 50% at a 20-day hold; it has not been measured at the 60-bar hold these trades use, and it differs by instrument, so a win rate above 50% is not by itself evidence of anything. Win rate also says nothing about the size of wins against losses.',
  },

  // -------- Risk / Stops --------
  atrStop: {
    label: 'ATR Stop',
    // Q-164 R2: the definition described the retired engine stop as current.
    definition: 'A stop-loss placed a multiple of ATR below the entry price.',
    range: 'Depends on the multiple chosen.',
    // Q-164: was "Size position so that hitting the stop loses ≤1% of account.
    // Trail stop in profit…" — position-sizing instructions to the reader.
    howToUse: 'A stop distance expressed in units of recent volatility. The production backtest does not use an ATR stop: its exits are the time exit, the drawdown breaker and the end of the data.',
  },
  trailingStop: {
    label: 'Trailing Stop',
    // Q-164 R2: described the trailing stop retired in D2 as active
    // (lib/backtest/strategyConstants.ts header).
    definition: 'A stop-loss that rises with price and never falls.',
    range: 'Depends on the rule chosen.',
    howToUse: 'The production backtest does not use one: its exits are the time exit, the drawdown breaker and the end of the data.',
  },

  // -------- Returns & Sizing --------
  excessVsBuyHold: {
    // Keyed on the display concept, not the data field. The old copy read
    // "Positive alpha = strategy adds value beyond beta exposure", which was
    // doubly wrong: this figure carries NO beta adjustment, and on this
    // platform's own measurement the excess is not distinguishable from zero
    // (t ~ 0.17 against a bar of 3.0). See CLAUDE.md I5, Q-103.
    label: 'Excess vs Buy & Hold',
    definition:
      'Raw difference between the strategy return and a passive buy-and-hold of the same instruments over the same window. Not risk-adjusted and not beta-adjusted — it is a subtraction, not a measure of skill.',
    range: 'A TOTAL-window difference, not annualised — over a multi-year backtest it spans tens of percent, and is frequently indistinguishable from zero.',
    howToUse:
      'Treat a positive value as a description of one historical window, not as evidence of skill: a difference this noisy needs a significance test before it means anything, and on this universe the measured excess is not statistically distinguishable from zero. A negative value is likewise a description of one window.',
  },
  annualizedReturn: {
    label: 'Annualized Return (CAGR)',
    definition: 'Constant annual growth rate that produces the observed total return over the period.',
    // Q-164 R2 (LIVE: InstrumentTable): "SPY long-term avg ≈ 10%" and
    // "T-Bill ~4%" were hand-written rates with no source or date, and
    // "<Sharpe-adjusted is what really matters" was garbled.
    range: 'Annualised percentage; negative when the total return is negative.',
    howToUse: 'Annualising a short window magnifies its noise. Read it beside the same instruments\' buy-and-hold over the same window and beside the drawdown taken to earn it, not against a fixed figure.',
  },
  kellyFraction: {
    label: 'Kelly Fraction',
    definition: 'Optimal bet size as % of bankroll: f* = (bp − q)/b, where p = win prob, q = loss prob, b = win/loss ratio.',
    // Q-164 R2: "We use Half-Kelly (0.5×) for institutional safety" — the
    // production backtest sizes by a fixed fraction, not a Kelly computation
    // (lib/backtest/strategyConstants.ts, REGIME_PATH_POSITION_FRACTION).
    range: 'A fraction of capital; negative when the expected payoff is negative.',
    howToUse: 'Full Kelly maximises long-run log growth only when p and b are known exactly; half-Kelly gives about 75% of that growth rate with much lower variance. Estimated from a backtest, an error in p or b moves the fraction a lot. The production backtest uses a fixed fraction, not a Kelly computation.',
    source: 'Kelly (1956); Thorp (1962)',
  },
  riskReward: {
    label: 'Risk/Reward Ratio',
    definition: 'Distance to target divided by distance to stop. Both measured from current entry.',
    // Q-164: "≥1.5 is the institutional minimum", "bad bet", "can size up" —
    // an unsourced band and a sizing instruction.
    range: '0 upward.',
    howToUse: 'A ratio of two distances, not a probability: it says nothing about how often the target is reached before the stop, so on its own it cannot rank one setup above another.',
  },
  // Q-105: this said "<55% triggers HOLD" (the default is 50, and the production
  // backtest path reads no threshold at all), called the number a composite of
  // trend + momentum + vol regime + multi-TF (true only of the research-only
  // enhanced path), and told the reader to "act with full size" at 70%+ — advice
  // wording on the surface closest to the regulated line (Q-083).
  confidence: {
    label: 'Signal Confidence',
    definition: 'A 0–100 label attached to each signal. On the production regime path it is a fixed value per zone — 75 for a buyable mild dip, 90 when RSI is also below 35, 78–88 for deeper buyable dips. The research-only enhanced path adds a weighted confluence score.',
    range: '0–100. The production backtest applies no confidence threshold and does not size by it.',
    howToUse: 'Read it as the strength of the classifier\'s label, not as a probability that the trade will profit.',
  },

  // -------- Backtest summary & quote board (Q-164, WP-1 g) --------
  // Neutral definitions that the /backtest and quote-board packages will read.
  // Added here so those packages only consume the glossary; at the time of
  // writing, `exposure` is not yet computed by the engine.
  returnOverMaxDd: {
    label: 'Return / Max DD',
    // KeyMetricsStrip: portfolio annualizedReturn ÷ portfolio maxDrawdown.
    definition: 'The portfolio\'s annualised return divided by its maximum drawdown (as a positive number) over the same backtest window.',
    range: 'Unbounded; negative when the return is negative. Not defined when there was no drawdown.',
    howToUse: 'One drawdown sets the denominator, so a single bad episode moves it a lot, and it depends heavily on the window chosen. It is a ratio of two historical figures, not a significance test.',
    source: 'Young (1991), "Calmar Ratio: A Smoother Tool", Futures — the Calmar ratio uses a 36-month window; this figure uses the whole backtest window (the MAR form).',
  },
  exposure: {
    label: 'Exposure',
    definition: 'Average gross exposure: the share of capital held in open positions, averaged over every bar of the backtest window — 0% when always flat, 100% when always fully invested.',
    range: '0–100% for a long-only, unlevered backtest.',
    howToUse: 'A return earned while invested part of the time is not directly comparable with a buy-and-hold that is fully invested throughout; read the two together.',
  },
  instrumentsIncluded: {
    label: 'Instruments Included',
    definition: 'How many instruments\' results enter the aggregate figures, out of the instruments backtested.',
    range: 'A count.',
    howToUse: 'The universe is a present-day list of names that still trade, so names that were delisted or dropped during the window are absent, and aggregates over it are survivor-biased.',
  },
  high52w: {
    label: '52-Week High',
    definition: 'The highest price over the trailing 52 weeks, as the data vendor reports it.',
    range: 'Same units as price.',
    howToUse: 'A historical reference level, not a forecast. Whether it uses intraday highs or closing prices follows the vendor.',
  },
  low52w: {
    label: '52-Week Low',
    definition: 'The lowest price over the trailing 52 weeks, as the data vendor reports it.',
    range: 'Same units as price.',
    howToUse: 'A historical reference level, not a forecast. Whether it uses intraday lows or closing prices follows the vendor.',
  },
  pe: {
    label: 'P/E Ratio',
    definition: 'Share price divided by earnings per share. Trailing P/E uses the last reported twelve months of earnings; forward P/E uses analysts\' estimates of future earnings.',
    range: 'Positive multiple. Not meaningful when earnings are zero or negative.',
    howToUse: 'Compares price with one year of earnings. Typical levels differ across sectors and growth rates, so the number alone does not say whether a price is high or low.',
  },
  volume: {
    label: 'Volume',
    definition: 'The number of shares or contracts traded during the session or bar shown.',
    range: 'A count.',
    howToUse: 'Counts what traded, not who started it: every trade has a buyer and a seller. Whether the figure is consolidated across venues follows the data vendor.',
  },
  topHoldings: {
    label: 'Top Holdings',
    // Q-164 R2: its only surface (lib/sectors.ts) is a hand-typed ticker list —
    // no weights, no vendor, no as-of date.
    definition: 'Large constituents of the fund, listed for orientation; not weights and not a vendor holdings file.',
    range: 'A short list of tickers, in no stated order.',
    howToUse: 'Typed by hand and undated, so it can differ from what the fund holds today.',
  },
  returnOnCapital: {
    label: 'Return on Capital',
    // KeyMetricsStrip: portfolio totalReturn on the combined equity curve.
    definition: 'The change in the backtest\'s combined equity over the window, as a share of its starting capital. Capital not held in a position is idle and is credited 0% (no interest), so the figure reflects how much of the capital was invested as well as how the positions did.',
    range: 'Percentage of starting capital; negative when the capital shrank.',
    howToUse: 'Read it with the average invested share: capital that is mostly idle moves little whatever its positions did, so a fully invested buy-and-hold of the same names over the same window is not a like-for-like comparison.',
  },

  // -------- Indicators --------
  bollingerBands: {
    label: 'Bollinger Bands',
    definition: 'Price envelope at ±2 standard deviations from a 20-bar SMA. %B expresses price position inside the bands.',
    // Q-164 R2: was "volatility coil before move … momentum continuation …
    // mean-revert short".
    range: '%B: 0 at the lower band, 1 at the upper band; outside [0, 1] when price is beyond a band.',
    howToUse: 'Band width tracks recent volatility. Price outside a band is a conventional chart reading this platform has not tested as a signal.',
    source: 'Bollinger (1980s)',
  },
  vwap: {
    label: 'VWAP',
    definition: 'Volume-weighted average of each bar\'s typical price, (high + low + close) ÷ 3, accumulated from the first bar loaded on the chart. It does not reset each session.',
    range: 'Same units as price.',
    // Q-164 R2: was "= bullish intraday … bouncing off VWAP common".
    howToUse: 'Built from bars rather than trades, so it approximates the average price paid; on a daily chart covering many months the earliest bars dominate it. Price above or below it is a description, not a signal this platform has tested.',
  },
  fibonacci: {
    label: 'Fibonacci Retracement',
    definition: 'Horizontal levels at 23.6%, 38.2%, 50%, 61.8% retracement of a prior leg.',
    range: '0–100% of the move.',
    // Q-164 R2: was "common entry zones … often = trend break".
    howToUse: 'The ratios come from the Fibonacci sequence, not from market data. Whether price reacts at these levels has not been tested on this platform.',
  },
  volSma: {
    label: 'Volume SMA(20)',
    definition: '20-bar simple moving average of trading volume — baseline for "normal" volume.',
    range: 'Same units as volume.',
    // Q-164 R1: was "confirms breakout … (don't chase)", and it rendered on
    // FlowScanner's options-volume header, where a stock-volume SMA is the
    // wrong quantity (that header now reads `volume`).
    howToUse: 'A baseline for comparing one bar\'s volume with recent bars. It has not been tested as a confirmation of any price move on this platform.',
  },

  // -------- Regimes / Dip Signals --------
  // Q-105: this listed states the classifier does not emit (HEALTHY_BULL,
  // EXTENDED_BULL and NEUTRAL are zones or nothing) and said "EXIT =
  // OVERBOUGHT/EXTENDED_BULL" — the engine has no such exit.
  dipSignal: {
    label: 'Dip Signal State',
    definition: 'How the signal classifies a price against its 200-day SMA: STRONG_DIP (a dip that passes the slope and proximity tests — the only BUY case), WATCH_DIP (a mild dip that fails them, or any dip while the slope cannot yet be measured), FALLING_KNIFE (a deeper dip that fails them, labelled SELL), IN_TREND (at or up to 10% above the SMA), OVERBOUGHT (more than 10% above), INSUFFICIENT_DATA.',
    range: '6 states.',
    howToUse: 'Only STRONG_DIP opens a position in the backtest. No state closes one: exits are the time exit, the drawdown breaker and the end of the data.',
  },
  ma200Zone: {
    label: '200SMA Zone',
    definition: 'Position of price relative to 200SMA expressed as % deviation.',
    range: '-30% to +30% typical.',
    // Q-164 R2: was "Dip-buy zones … Overbought: +15%" — unsourced bands
    // presented as entry zones.
    howToUse: 'A distance from the 200-day average. The backtest\'s own zone boundaries are listed under Regime Zone; this percentage alone is not a signal.',
  },

  // -------- Options --------
  // Q-164 (DV-1, DV-3, DV-5). Every entry below was rewritten from trade
  // instructions ("Sell 0.30Δ puts", "High IV rank = sell premium") and untested
  // forecasts ("Acts as price magnet", "expect compressed range", "Major regime
  // line") into definitions of what lib/options/* computes. The panels read
  // Yahoo option chains, which carry no trade side. R3: the route
  // (app/api/options/[ticker]/route.ts) declares delayedMinutes 15 ("≈ 15-20
  // min") and is CDN-cached s-maxage=300 + stale-while-revalidate=600, so a
  // quote can be 15 minutes older still. Open interest is normally published
  // once a day for the previous session; Yahoo does not stamp it.
  gex: {
    label: 'GEX (Gamma Exposure)',
    // Formula and units: lib/options/gex.ts computeGex —
    // (callOI·Γcall − putOI·Γput) × 100 × spot² × 0.01. The old copy said
    // "$ billions" and asserted "net dealer gamma" as a fact rather than as the
    // output of a positioning assumption.
    definition: 'A modelled estimate, per strike, of how many dollars of delta option dealers would need to trade for a 1% move in the underlying: (call open interest × call gamma − put open interest × put gamma) × 100 shares × spot² × 1%. It ASSUMES customers are net sellers of calls and net buyers of puts, so dealers are long the calls and short the puts; if dealers hold the other side, the sign is reversed.',
    range: 'US dollars of delta per 1% move in the underlying — per strike, and as a total over the expiry. Positive or negative. Contracts without a usable implied volatility are left out, and the panel says how much of the exposure it covers, with the missing part estimated from the nearest strikes. Below 95% the panel shows no figures.',
    howToUse: 'Open interest does not say who holds which side, so the dealer-positioning assumption cannot be checked from this data. The panel covers one expiry, the one chosen above the options table: at first the front expiry (in the last hour before its close, the next one). Open interest is normally published once a day for the previous session, and the vendor does not say when its figure was last updated. This platform has not tested whether a positive or negative total is followed by a narrower or wider trading range.',
  },
  maxPain: {
    label: 'Max Pain',
    // What lib/options/sentiment.ts maxPain computes. The old definition ("the
    // strike at which the most options expire worthless") is a different
    // quantity: a count of contracts, not an OI-weighted payout.
    definition: 'The listed strike at which the total intrinsic value owed to option holders at expiry — open interest × 100 × in-the-money amount, summed over every call and put — would be smallest.',
    range: 'Same units as price. Not defined when the expiry has no open interest.',
    howToUse: 'A property of the open-interest distribution for the chosen expiry; open interest is normally published once a day for the previous session, and the vendor does not say when its figure was last updated. It is not a forecast: whether price ends near it at expiry has not been tested on this platform.',
  },
  gammaFlip: {
    label: 'Zero-Gamma Flip',
    // Q-165 (DV-3): what lib/options/gex.ts reports as zeroGammaLevel. The
    // previous entry described the strike at which a running total of
    // per-strike GEX changed sign — the quantity Q-165 removed. The ±15%
    // range is ZERO_GAMMA_RANGE_FRACTION; the calibration pin in
    // trade-instruction-wording.test.ts reads it from gex.ts.
    definition: 'The hypothetical underlying price, within ±15% of the current price and where at least 95% of the exposure is measured, at which modelled dealer gamma changes sign when every contract\'s gamma is recomputed at that price: (call open interest × call gamma − put open interest × put gamma) × 100 × price² × 1%, summed over the expiry, with each contract\'s implied volatility, time to expiry and open interest held fixed. Where there are several such prices, the one nearest the current price is shown. It is not the strike at which a running total of per-strike GEX changes sign.',
    range: 'Same units as price. Shown as "—" with the reason when modelled dealer gamma does not change sign within that range, or when the recomputed gammas do not reproduce the chain\'s own at the current price (the inputs are inconsistent). With less than 95% measured at the current price the panel shows neither the flip nor the total.',
    howToUse: 'Carries every assumption of GEX: customers are assumed to be net sellers of calls and net buyers of puts, open interest is normally published once a day for the previous session and the vendor does not say when its figure was last updated, and only the chosen expiry is included. Implied volatility and open interest do not stay fixed when the price moves, so this is a static calculation, not a forecast. This platform has not tested whether price behaves differently on either side of it.',
  },
  iv: {
    label: 'Implied Volatility (IV)',
    definition: 'The annualised volatility that, put into an option-pricing model, reproduces the option\'s quoted price in the time left until the close of its expiry day. It is based on the vendor\'s figures, which leave out interest and dividends, rescaled to that time. The call and the put of a strike share one. Where the vendor has a usable figure for both, it is their weighted mean, in which the contract that is out of the money counts more the further the strike is from the price; otherwise it is the figure of the contract that is out of the money.',
    range: 'Annualised percentage. Varies widely by underlying, strike and expiry. Shown as "—" when the out-of-the-money contract of the strike has no bid and ask to take it from, or when that contract\'s figure is below 0.1% or above 500%.',
    howToUse: 'The market\'s price of volatility, not a forecast this platform has validated. The platform computes no IV rank or percentile, so there is no history here to say whether a given IV is high or low for this name. Quotes are delayed by at least 15 minutes at the vendor, the response can come from a cache up to 15 minutes older, and the panel loads an expiry when you choose it and does not refresh it by itself, so the figures can be older still.',
  },
  delta: {
    label: 'Delta (Δ)',
    // lib/options/greeks.ts: Merton (1973) e^(−qT)·N(d1) for calls,
    // e^(−qT)·(N(d1) − 1) for puts. The old copy called delta "approximate
    // probability of finishing ITM": the risk-neutral ITM probability is N(d2)
    // for a call (N(−d2) for a put), and it is a pricing-measure quantity, not
    // a real-world forecast.
    // q: dividendYieldOf in lib/options/chain.ts.
    definition: 'Change in the option\'s model price for a $1 move in the underlying, holding volatility and time fixed. Computed here as Black-Scholes-Merton delta: e^(−qT)·N(d1) for calls, e^(−qT)·(N(d1) − 1) for puts, where q is the vendor\'s dividend yield, or 0 when it gives none.',
    range: 'Calls 0 to 1, puts −1 to 0. At the money, near ±0.5. Shown as "—" when the contract has no usable implied volatility.',
    howToUse: 'A sensitivity, not a probability. It is often quoted as the chance of finishing in the money, but under the same model that chance is N(d2) for a call and N(−d2) for a put, not delta — and both are risk-neutral quantities, not estimates of the real-world chance.',
    source: 'Black & Scholes (1973); Merton (1973)',
  },
  openInterest: {
    label: 'Open Interest (OI)',
    definition: 'Number of option contracts at a strike and expiry that have been opened and not yet closed, exercised or expired.',
    range: '0 to millions. Normally published once a day for the previous session; the vendor does not say when its figure was last updated.',
    howToUse: 'A count of open positions, not a direction: every open contract has a holder and a writer, and the count does not say which side started the trade. A change in open interest says positions were opened or closed, not why.',
  },
  volumeToOI: {
    label: 'Volume / Open Interest',
    // The screen in lib/options/flow.ts unusualFlow: volume ≥ 500 contracts
    // AND (OI = 0 OR volume/OI ≥ 3). The old copy said ">2× flagged" and
    // ">5× = high-conviction directional flow". The calibration pin in
    // trade-instruction-wording.test.ts reads both constants from flow.ts.
    // Q-165 (DV-4): OI 0 renders "new (OI 0)", no longer the 9_999 sentinel.
    // The flowSentiment entry that followed is removed with the label it
    // described (Q-165 DV-1): nothing on the platform classifies flow
    // direction, because the vendor data carries no trade side.
    definition: 'Today\'s traded volume on a contract divided by its open interest. Open interest is normally published once a day for the previous session; the vendor does not say when its figure was last updated.',
    range: '0 upward. The unusual-flow screen lists a contract when its volume is at least 3× its open interest and at least 500 contracts; when open interest is 0 the ratio is undefined and the contract is shown as "new (OI 0)".',
    howToUse: 'A screen, not a reading of intent. Quotes are delayed by at least 15 minutes at the vendor, the response can come from a cache up to 15 minutes older, and the panel loads an expiry when you choose it and does not refresh it by itself, so the figures can be older still. The data carries no trade side, so it cannot say whether contracts were bought or sold, or opened or closed. A high ratio says today\'s volume was large relative to prior open interest, and nothing about direction.',
  },

  // -------- Volume / Flow --------
  // Q-149: `offExchangePct` is gone — no data source here publishes off-exchange
  // volume. The two entries below carried unsourced bands (">40% = squeeze
  // candidate", ">5 = risk of squeeze"), the same kind the dark-pool panel's
  // signal banner was removed for; they now say what the figure is.
  shortFloatPct: {
    label: 'Short Interest % (as reported)',
    definition: "Shares sold short and not yet bought back, as the vendor's own percent, as of a settlement date. Its denominator is not always the float published beside it: for some dual-class and ADR names it tracks shares outstanding.",
    range: 'Varies widely by company; no band is calibrated here.',
    howToUse: 'A level, not a signal: it does not say who is buying or selling. Check the as-of date — the figure is reported twice a month and lags the market.',
  },
  daysToCover: {
    label: 'Days to Cover',
    definition: 'Short interest divided by an average daily volume, as the vendor reports it.',
    range: 'Depends on the volume window the vendor divides by.',
    howToUse: 'A level, not a signal. It is not computed from the 10-day volume shown beside it.',
  },

  // -------- Crypto-specific --------
  // Q-164 (DV-5, DV-7): "fade with caution", "often a buy … often a sell" and
  // "(sell) … (buy)" were trade instructions; "bullish positioning" was a
  // directional reading the BTC badge contradicted (it labels the same rate
  // BEARISH). The feed is Bybit (app/api/crypto/btc/metrics); its funding
  // interval is not fetched, so no interval is attributed to it here.
  fundingRate: {
    label: 'Perp Funding Rate',
    definition: 'A periodic payment between holders of long and short positions in a perpetual futures contract, which keeps the contract\'s price near its index. When the rate is positive, longs pay shorts; when it is negative, shorts pay longs.',
    range: 'A percentage per funding interval; 8 hours is common. A contract trading close to its index typically prints the funding formula\'s interest-rate component — commonly 0.01% per 8 hours — rather than zero.',
    howToUse: 'A payment between the two sides, not a reading of direction: a positive rate says longs are paying shorts now, not where price goes next, and no level of it has been tested as a signal on this platform. The figure comes from one exchange\'s feed (Bybit); formulas and intervals differ between exchanges.',
  },
  liquidations: {
    label: 'Liquidations',
    definition: 'Leveraged derivatives positions that the exchange closed because the margin posted fell below its maintenance requirement. A liquidated long is closed by a forced sale; a liquidated short by a forced purchase.',
    range: 'Value of the positions closed over the window shown.',
    howToUse: 'A record of forced closes that already happened. It does not say what price does next, and it covers only the exchange and contract the feed reads, not the whole market.',
  },
  realizedVol: {
    label: 'Realized Volatility',
    definition: 'Historical annualised standard deviation of daily returns.',
    range: 'Annualised percentage, on the same scale as IV.',
    howToUse: 'Backward-looking: it measures the window shown, while IV prices the option\'s remaining life, so the two cover different periods. The gap between them has not been tested as a signal on this platform.',
  },

  // -------- Macro Gates --------
  dxyGate: {
    label: 'DXY Gate',
    // Q-164 R2: was "skip new longs in affected sectors", and the definition
    // described a filter no code implements (the only mention is a note in
    // lib/optimize/sectorProfiles.ts proposing one).
    definition: 'A proposed Dollar Index filter that would suppress long signals on dollar-sensitive sectors while the DXY rises sharply. No such gate is implemented in the current signal code.',
    range: 'Boolean (pass/fail).',
    howToUse: 'Describes a proposed filter on the platform\'s own signals, not an action for the reader.',
  },
  yieldCurveGate: {
    label: 'Yield Curve Gate',
    // Q-164 R2: was "reduce equity allocation … a recession-onset signal
    // historically", and the definition described behaviour no code has: the
    // flag is declared in lib/backtest/signalTypes.ts and read by nothing.
    definition: 'A configuration flag for a yield-curve penalty on Financials signals. It is declared in the signal configuration, and no signal path reads it.',
    range: 'Boolean (pass/fail).',
    howToUse: 'Describes a filter on the platform\'s own signals, not an action for the reader.',
  },
}

export function getMetric(key: string): MetricMeta | null {
  return METRIC_GLOSSARY[key] ?? null
}
