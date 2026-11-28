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
    range: '0–100. <30 oversold, >70 overbought, 50 neutral.',
    howToUse: 'RSI > 70 → watch for pullback. RSI < 30 → watch for bounce. Persistent >70 in strong trend = momentum continuation, not reversal.',
    source: 'Wilder (1978)',
  },
  macd: {
    label: 'MACD',
    definition: 'Moving Average Convergence Divergence — difference between EMA12 and EMA26, with signal-line crossover.',
    range: 'Unbounded. Sign matters more than magnitude.',
    howToUse: 'MACD crossing signal upward = bullish trigger. Histogram expanding = trend strengthening. Use with RSI to filter false signals.',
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
    howToUse: 'Price above EMA50 = uptrend, below = downtrend. EMA50 crossing EMA200 (golden/death cross) is a major regime signal.',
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
    range: 'Typically -30% to +30%. Outside ±20% is extreme.',
    howToUse: '+10–20% = strong bull. <-10% = strong bear. >+20% with high RSI = euphoria (mean-revert risk). <-20% with low RSI = capitulation (bounce setup).',
  },

  // -------- Volatility --------
  atr: {
    label: 'ATR(14)',
    definition: 'Average True Range — average daily price movement over 14 bars (absolute, not %).',
    range: 'Same units as price. ETFs ~1–3%, single stocks 2–8% of price.',
    howToUse: 'Use to size stop-losses (1.5×ATR is a common stop). Rising ATR = volatility expansion (caution). Falling ATR = consolidation (potential breakout setup).',
    source: 'Wilder (1978)',
  },
  atrPct: {
    label: 'ATR %',
    definition: 'ATR expressed as percent of current price.',
    range: '0.5%–8% typical. >5% is high vol regime.',
    howToUse: 'Position-size inversely to ATR%. <1.5% = quiet (use tighter stops). >5% = volatile (smaller positions, wider stops).',
  },
  parkinsonVol: {
    label: 'Parkinson Vol',
    definition: 'Volatility estimator using daily high–low range (more efficient than close-to-close).',
    range: 'Annualised %. 10–25% normal, >40% stressed.',
    howToUse: 'Spike in Parkinson without similar spike in close-to-close vol = intraday-only stress. Used as macro risk gate.',
    source: 'Parkinson (1980)',
  },

  // -------- Volume --------
  volPoc: {
    label: 'Volume POC',
    // Q-164: "Acts as magnet/support", "= bearish", "= accumulation" were
    // predictions and intent readings that volume-by-price cannot support.
    definition: 'Point of Control — the price level at which the most volume traded during the window.',
    range: 'Same units as price.',
    howToUse: 'A description of where trading concentrated in the window. Volume does not say who initiated a trade, and whether price reacts at this level has not been tested on this platform.',
  },
  obv: {
    label: 'OBV',
    definition: 'On-Balance Volume — running cumulative volume, signed by daily price direction.',
    range: 'Unbounded; trend matters.',
    howToUse: 'OBV diverging from price = warning. Price up + OBV flat = weak rally. Price down + OBV flat = potential bottom.',
    source: 'Granville (1963)',
  },

  // -------- Multi-Timeframe / Regime --------
  multiTfScore: {
    label: 'Multi-TF Score',
    definition: 'Composite trend alignment across daily / weekly / monthly timeframes.',
    range: '-1 to +1. +1 = all timeframes bullish.',
    howToUse: '+0.6 or higher = high-conviction long. Below 0 with daily long signal = day-trade only, no swing position.',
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
    definition: 'EMA50 crossing above EMA200 — classic long-term bullish regime trigger.',
    range: 'Boolean (active or not).',
    howToUse: 'Active = institutional buy regime. Death cross (EMA50 < EMA200) = institutional risk-off regime.',
  },

  // -------- Performance Metrics --------
  sharpe: {
    label: 'Sharpe Ratio',
    definition: 'Annualised excess return divided by total volatility.',
    range: 'Negative–4. >1 good, >2 excellent, >3 elite.',
    howToUse: 'Compare strategies on Sharpe, not raw return. Penalises both losses AND upside volatility.',
    source: 'Sharpe (1966)',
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
    range: '>1 profitable. >1.5 robust. >2 excellent.',
    howToUse: '<1.3 fragile to slippage/regime change. Combine with win rate — high WR + low PF = small wins / big losses (dangerous).',
  },
  maxDrawdown: {
    label: 'Max Drawdown',
    definition: 'Largest peak-to-trough equity decline.',
    range: '-100% to 0%. <-20% requires strong stomach.',
    howToUse: 'Pre-approve max DD you can mentally tolerate. If realised DD > 1.5× backtest DD, model is broken — stop.',
  },
  // Q-164 / QV-2: "50% baseline" and "60% WR + 1:1 R/R is great" judged the
  // figure against the wrong null. On a present-day survivor universe in a
  // rising window, an always-long hold over the same horizon ends positive far
  // more than half the time, so a no-skill win rate sits well above 50%.
  // No number is written here: the base rate moves with every data refresh.
  winRate: {
    label: 'Win Rate',
    definition: 'Share of closed trades whose profit, net of the modelled trading cost, was positive.',
    range: '0–100%. With few trades it can land almost anywhere in that range by chance.',
    howToUse: 'The comparison that matters is the base rate, not 50%: how often an always-long position held for the same period, over the same window and universe, would also have ended positive. On this platform\'s present-day survivor universe that base rate is well above 50%, so a win rate above 50% is not by itself evidence of anything. Win rate also says nothing about the size of wins against losses.',
  },

  // -------- Risk / Stops --------
  atrStop: {
    label: 'ATR Stop',
    definition: 'Stop-loss anchored at entry price minus 1.5×ATR (instrument-aware floor: 1.5% ETF, 3% single stock).',
    range: '1.5–15% from entry.',
    // Q-164: was "Size position so that hitting the stop loses ≤1% of account.
    // Trail stop in profit…" — position-sizing instructions to the reader.
    howToUse: 'A stop distance expressed in units of recent volatility. The production backtest does not use an ATR stop: its exits are the time exit, the drawdown breaker and the end of the data.',
  },
  trailingStop: {
    label: 'Trailing Stop',
    definition: 'Stop that ratchets up as price rises but never falls — locks in profits.',
    range: 'Tracks 1.5×ATR below recent high.',
    howToUse: 'Activates after entry is +1×ATR in profit. Lets winners run while protecting gains.',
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
      'Treat a positive value as a description of one historical window, not as evidence of skill: a difference this noisy needs a significance test before it means anything, and on this universe the measured excess is not statistically distinguishable from zero. A persistently negative value is the more actionable signal.',
  },
  annualizedReturn: {
    label: 'Annualized Return (CAGR)',
    definition: 'Constant annual growth rate that produces the observed total return over the period.',
    range: 'Negative–30%+. SPY long-term avg ≈ 10%.',
    howToUse: 'Compare to risk-free rate (T-Bill ~4%) and benchmark. <Sharpe-adjusted is what really matters.',
  },
  kellyFraction: {
    label: 'Kelly Fraction',
    definition: 'Optimal bet size as % of bankroll: f* = (bp − q)/b, where p = win prob, q = loss prob, b = win/loss ratio.',
    range: '0–100%. We use Half-Kelly (0.5×) for institutional safety.',
    howToUse: 'Full Kelly maximises log-growth but produces large drawdowns. Half-Kelly = lower variance, ~75% of Kelly\'s growth rate.',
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
    definition: 'How many instruments\' results enter the aggregate figures, out of the instruments requested.',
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
    definition: 'A fund\'s largest positions by portfolio weight, as last disclosed by the fund and reported by the data vendor.',
    range: 'Percent of fund assets.',
    howToUse: 'Funds disclose holdings with a lag, so the list describes the fund as of its last report, not today.',
  },

  // -------- Indicators --------
  bollingerBands: {
    label: 'Bollinger Bands',
    definition: 'Price envelope at ±2 standard deviations from a 20-bar SMA. %B expresses price position inside the bands.',
    range: '%B: 0 (lower band) to 1 (upper band). Outside [0,1] = breakout.',
    howToUse: 'Squeeze (narrow bands) = volatility coil before move. %B > 1 in uptrend = momentum continuation; in range = mean-revert short.',
    source: 'Bollinger (1980s)',
  },
  vwap: {
    label: 'VWAP',
    definition: 'Volume-Weighted Average Price — running average of price weighted by volume. Resets each session.',
    range: 'Same units as price.',
    howToUse: 'Price above VWAP = bullish intraday; below = bearish. Institutions use VWAP as execution benchmark — bouncing off VWAP common at session midday.',
  },
  fibonacci: {
    label: 'Fibonacci Retracement',
    definition: 'Horizontal levels at 23.6%, 38.2%, 50%, 61.8% retracement of a prior leg.',
    range: '0–100% of the move.',
    howToUse: '38.2–61.8% pullbacks in uptrends are common entry zones. Failure to hold 61.8% often = trend break.',
  },
  volSma: {
    label: 'Volume SMA(20)',
    definition: '20-bar simple moving average of trading volume — baseline for "normal" volume.',
    range: 'Same units as volume.',
    howToUse: 'Volume > 1.5× SMA20 confirms breakout. Volume < 0.7× SMA20 = lacklustre move (don\'t chase).',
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
    howToUse: 'Dip-buy zones: -3% to -10% in rising trend. Overbought: +15% above SMA. Use slope (rising/falling SMA200) for context.',
  },

  // -------- Options --------
  // Q-164 (DV-1, DV-3, DV-5). Every entry below was rewritten from trade
  // instructions ("Sell 0.30Δ puts", "High IV rank = sell premium") and untested
  // forecasts ("Acts as price magnet", "expect compressed range", "Major regime
  // line") into definitions of what lib/options/* computes. The panels read
  // Yahoo option chains, which are 15-minute delayed, carry no trade side, and
  // whose open interest is as of the prior close.
  gex: {
    label: 'GEX (Gamma Exposure)',
    // Formula and units: lib/options/gex.ts computeGex —
    // (callOI·Γcall − putOI·Γput) × 100 × spot² × 0.01. The old copy said
    // "$ billions" and asserted "net dealer gamma" as a fact rather than as the
    // output of a positioning assumption.
    definition: 'A modelled estimate, per strike, of how many dollars of delta option dealers would need to trade for a 1% move in the underlying: (call open interest × call gamma − put open interest × put gamma) × 100 shares × spot² × 1%. It ASSUMES dealers are long the calls and short the puts that customers hold open; if dealers hold the other side, the sign is reversed.',
    range: 'US dollars of delta per 1% move in the underlying — per strike, and as a total over every strike of the expiry. Positive or negative.',
    howToUse: 'Open interest does not say who holds which side, so the dealer-positioning assumption cannot be checked from this data. The panel covers the front expiry only, using open interest as of the prior close. This platform has not tested whether a positive or negative total is followed by a narrower or wider trading range.',
  },
  maxPain: {
    label: 'Max Pain',
    // What lib/options/sentiment.ts maxPain computes. The old definition ("the
    // strike at which the most options expire worthless") is a different
    // quantity: a count of contracts, not an OI-weighted payout.
    definition: 'The listed strike at which the total intrinsic value owed to option holders at expiry — open interest × 100 × in-the-money amount, summed over every call and put — would be smallest.',
    range: 'Same units as price. Not defined when the expiry has no open interest.',
    howToUse: 'A property of the open-interest distribution for the front expiry, using open interest as of the prior close. It is not a forecast: whether price ends near it at expiry has not been tested on this platform.',
  },
  gammaFlip: {
    label: 'Gamma Flip Level',
    // What lib/options/gex.ts reports as flipPoint. It is NOT the zero-gamma
    // level (Q-165 replaces the computation); this entry describes the
    // computation that ships.
    definition: 'The price, interpolated between two strikes, at which the running total of per-strike GEX — added up from the lowest strike upward — first changes sign. It is not the zero-gamma level (the spot price at which total dealer gamma, recomputed at that price, would be zero), and the two can be far apart.',
    range: 'Same units as price. There may be none, or several; the panel shows the first.',
    howToUse: 'Carries every assumption of GEX: dealer positioning, prior-close open interest, front expiry only. Its location depends on far out-of-the-money strikes as well as those near spot. This platform has not tested whether price behaves differently on either side of it.',
  },
  iv: {
    label: 'Implied Volatility (IV)',
    definition: 'The annualised volatility that, put into an option-pricing model, reproduces the option\'s quoted price. Each strike and expiry has its own.',
    range: 'Annualised percentage. Varies widely by underlying, strike and expiry.',
    howToUse: 'The market\'s price of volatility, not a forecast this platform has validated. The platform computes no IV rank or percentile, so there is no history here to say whether a given IV is high or low for this name. Quotes are 15-minute delayed.',
  },
  delta: {
    label: 'Delta (Δ)',
    // lib/options/greeks.ts: Merton (1973) e^(−qT)·N(d1) for calls,
    // e^(−qT)·(N(d1) − 1) for puts. The old copy called delta "approximate
    // probability of finishing ITM": the risk-neutral ITM probability is N(d2)
    // for a call (N(−d2) for a put), and it is a pricing-measure quantity, not
    // a real-world forecast.
    definition: 'Change in the option\'s model price for a $1 move in the underlying, holding volatility and time fixed. Computed here as Black-Scholes-Merton delta: e^(−qT)·N(d1) for calls, e^(−qT)·(N(d1) − 1) for puts.',
    range: 'Calls 0 to 1, puts −1 to 0. At the money, near ±0.5.',
    howToUse: 'A sensitivity, not a probability. It is often quoted as the chance of finishing in the money, but under the same model that chance is N(d2) for a call and N(−d2) for a put, not delta — and both are risk-neutral quantities, not estimates of the real-world chance.',
    source: 'Black & Scholes (1973); Merton (1973)',
  },
  openInterest: {
    label: 'Open Interest (OI)',
    definition: 'Number of option contracts at a strike and expiry that have been opened and not yet closed, exercised or expired.',
    range: '0 to millions. Reported once a day, as of the prior close.',
    howToUse: 'A count of open positions, not a direction: every open contract has a holder and a writer, and the count does not say which side started the trade. A change in open interest says positions were opened or closed, not why.',
  },
  volumeToOI: {
    label: 'Volume / Open Interest',
    // The screen in lib/options/flow.ts unusualFlow: volume ≥ 500 contracts
    // AND (OI = 0 OR volume/OI ≥ 3). The old copy said ">2× flagged" and
    // ">5× = high-conviction directional flow". The calibration pin in
    // trade-instruction-wording.test.ts reads both constants from flow.ts.
    definition: 'Today\'s traded volume on a contract divided by its open interest as of the prior close.',
    range: '0 upward. The unusual-flow screen lists a contract when its volume is at least 3× its open interest and at least 500 contracts; when open interest is 0 the ratio is shown as a capped placeholder.',
    howToUse: 'A screen, not a reading of intent. The data is 15-minute delayed and carries no trade side, so it cannot say whether contracts were bought or sold, or opened or closed. A high ratio says today\'s volume was large relative to prior open interest, and nothing about direction.',
  },
  flowSentiment: {
    label: 'Flow Sentiment',
    // What lib/options/flow.ts does: per contract, lastPrice ≥ 98% of the ask
    // counts as bought, anything else as sold; the aggregate is the
    // volume-weighted share. DV-1: the rule is not supportable on delayed,
    // unsigned data. The label still renders until Q-165 removes it.
    definition: 'The output of a mechanical rule over the contracts on the unusual-flow screen. A contract whose last price is at or above 98% of its ask is counted as bought, anything else as sold; a bought call or sold put is labelled BULLISH, a bought put or sold call BEARISH, and NEUTRAL when there is no valid two-sided quote. The overall label is BULLISH when contracts labelled BULLISH carry more than 60% of the volume labelled BULLISH or BEARISH, BEARISH below 40%, otherwise NEUTRAL.',
    range: 'BULLISH / BEARISH / NEUTRAL',
    howToUse: 'Not a measurement of market direction or of anyone\'s intent. The quote is 15-minute delayed, the whole day\'s volume is classified from a single last price, and the data carries no trade side and no opening/closing flag. The rule has not been validated on this data.',
  },

  // -------- Volume / Flow --------
  offExchangePct: {
    label: 'Off-Exchange %',
    definition: 'Percent of daily volume traded on dark pools / off-exchange ATSs.',
    range: '20–60% typical for large-caps.',
    howToUse: 'Rising off-ex % near key levels = institutional positioning. Sustained >50% = quiet accumulation/distribution.',
  },
  shortFloatPct: {
    label: 'Short % of Float',
    definition: 'Shares sold short as % of free-trading shares (float).',
    range: '0–50%+. >20% = high; >40% = squeeze candidate.',
    howToUse: 'High short% + positive catalyst = squeeze risk for shorts. Use with days-to-cover for context.',
  },
  daysToCover: {
    label: 'Days to Cover',
    definition: 'Short interest divided by avg daily volume — number of trading days needed for shorts to exit.',
    range: '0.5–10+ days.',
    howToUse: '>5 = risk of squeeze on positive catalyst. <2 = shorts can easily exit.',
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
    definition: 'Dollar Index filter — blocks long signals on dollar-sensitive sectors when DXY trending up sharply.',
    range: 'Boolean (pass/fail).',
    howToUse: 'Active for emerging markets, commodities, gold. When DXY rising and gate fails, skip new longs in affected sectors.',
  },
  yieldCurveGate: {
    label: 'Yield Curve Gate',
    definition: 'Blocks new longs when 2Y/10Y inversion is deep and persistent (recession leading indicator).',
    range: 'Boolean (pass/fail).',
    howToUse: 'When deeply inverted (>50bps) for >3 months, reduce equity allocation. Curve un-inverting is a recession-onset signal historically.',
  },
}

export function getMetric(key: string): MetricMeta | null {
  return METRIC_GLOSSARY[key] ?? null
}
