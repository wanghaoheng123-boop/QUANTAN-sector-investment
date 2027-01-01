/**
 * Stands in for every vendor while `pageWidth.mjs` looks at the pages. It is loaded into the
 * app's own process (`node --import`) and answers instead of the network, so the result does
 * not depend on the day: no request leaves the machine, and each figure is about as long as
 * it can get. All figures are invented, and they do not fit together.
 *
 * Each kind of answer has a figure of its own (`FIGURES`): the check knows by it which answer
 * a view shows.
 */

const NAME = 'Invented International Holdings Incorporated'
const PUBLISHER = 'Invented Business Journal and Market Report'

/** As the pages write them, without commas. */
export const FIGURES = {
  quote: ['765432.1', '76.54%'],
  /** The last close, or the highest price of the year. */
  bars: ['654321.9', '655221.9'],
  news: [PUBLISHER],
  options: ['765000'],
  shortInterest: ['876.54M'],
  company: ['8.76T'],
  statements: ['987.65B'],
  funding: ['0.7654%'],
  openInterest: ['98.76B'],
  longShort: ['18.76'],
  liquidations: ['196.31M'],
  coin: ['198765.43'],
}

const seconds = (ms = Date.now()) => Math.floor(ms / 1000)
const DAY = 86_400
const step = { '1m': 60, '2m': 120, '5m': 300, '15m': 900, '30m': 1800, '60m': 3600, '1h': 3600, '1d': DAY, '1wk': 7 * DAY, '1mo': 30 * DAY }

const quote = (symbol) => ({
  symbol, shortName: NAME, longName: NAME, quoteType: symbol.endsWith('-USD') ? 'CRYPTOCURRENCY' : symbol.startsWith('^') ? 'INDEX' : 'EQUITY',
  language: 'en-US', region: 'US', currency: 'USD', financialCurrency: 'USD', market: 'us_market', marketState: 'REGULAR',
  exchange: 'NMS', fullExchangeName: 'NasdaqGS', exchangeTimezoneName: 'America/New_York', exchangeTimezoneShortName: 'EST', gmtOffSetMilliseconds: -18_000_000,
  esgPopulated: false, tradeable: false, cryptoTradeable: false, triggerable: true, customPriceAlertConfidence: 'HIGH', priceHint: 2,
  sourceInterval: 15, exchangeDataDelayedBy: 0, hasPrePostMarketData: true, firstTradeDateMilliseconds: 345_479_400_000,
  regularMarketPrice: 765_432.1, regularMarketChange: -76_543.21, regularMarketChangePercent: -76.543, regularMarketTime: seconds(),
  regularMarketOpen: 765_432.1, regularMarketPreviousClose: 841_975.31, regularMarketDayHigh: 787_654.32, regularMarketDayLow: 754_321.09,
  regularMarketVolume: 765_432_100, averageDailyVolume3Month: 765_432_100, averageDailyVolume10Day: 765_432_100,
  bid: 765_432.1, ask: 765_432.1, marketCap: 7_654_321_000_000, sharesOutstanding: 76_543_210_000,
  fiftyTwoWeekHigh: 876_543.21, fiftyTwoWeekLow: 456_789.12, fiftyDayAverage: 765_432.1, twoHundredDayAverage: 765_432.1,
  trailingPE: 187.65, forwardPE: 176.54, epsTrailingTwelveMonths: 18_765.43, epsForward: 19_876.54, trailingAnnualDividendYield: 0.0765, bookValue: 187_654.32, priceToBook: 187.65,
})

/** A bar for each step of the asked time, on a gentle wave: a flat line has no RSI. */
function bars(from, to, every) {
  const times = Array.from({ length: Math.min(Math.floor((to - from) / every), 6_000) }, (_, i) => from + (i + 1) * every)
  const wave = (i) => 654_321.9 - (times.length - 1 - i) % 40 * 1_000
  return { times, close: times.map((_, i) => wave(i)) }
}

function chart(symbol, asked) {
  const interval = asked.get('interval') ?? '1d'
  const now = seconds()
  const { times, close } = bars(Number(asked.get('period1') ?? now - 365 * DAY), Math.min(Number(asked.get('period2') ?? now), now), step[interval])
  const period = { timezone: 'EST', gmtoffset: -18_000, start: now - 3 * 3600, end: now + 3 * 3600 }
  return { chart: { error: null, result: [{
    meta: {
      symbol, longName: NAME, shortName: NAME, currency: 'USD', exchangeName: 'NMS', fullExchangeName: 'NasdaqGS', instrumentType: 'EQUITY', firstTradeDate: 345_479_400,
      regularMarketTime: now, hasPrePostMarketData: true, gmtoffset: -18_000, timezone: 'EST', exchangeTimezoneName: 'America/New_York', priceHint: 2,
      regularMarketPrice: 654_321.9, chartPreviousClose: 654_321.9, previousClose: 654_321.9, fiftyTwoWeekHigh: 876_543.21, fiftyTwoWeekLow: 456_789.12,
      regularMarketDayHigh: 787_654.32, regularMarketDayLow: 654_321.9, regularMarketVolume: 765_432_100,
      currentTradingPeriod: { pre: period, regular: period, post: period }, dataGranularity: interval, range: '', validRanges: ['1d', '1y', 'max'],
    },
    timestamp: times,
    indicators: {
      quote: [{ close, open: close.map((c) => c - 500), high: close.map((c) => c + 900), low: close.map((c) => c - 900), volume: close.map(() => 765_432_100) }],
      ...(interval === '1d' && { adjclose: [{ adjclose: close }] }),
    },
  }] } }
}

const search = (asked) => ({
  explains: [], count: 0, nav: [], lists: [], researchReports: [], totalTime: 1,
  timeTakenForQuotes: 1, timeTakenForNews: 1, timeTakenForAlgowatchlist: 1, timeTakenForPredefinedScreener: 1, timeTakenForCrunchbase: 1, timeTakenForNav: 1, timeTakenForResearchReports: 1, timeTakenForScreenerField: 1, timeTakenForCulturalAssets: 1, timeTakenForSearchLists: 1,
  quotes: [{ symbol: asked.get('q') ?? 'AAPL', shortname: NAME, longname: NAME, quoteType: 'EQUITY', typeDisp: 'Equity', exchange: 'NMS', exchDisp: 'NASDAQ', index: 'quotes', score: 1, isYahooFinance: true }],
  news: Array.from({ length: Number(asked.get('newsCount') ?? 8) }, (_, i) => ({
    uuid: `invented-${asked.get('q')}-${i}`, type: 'STORY', publisher: PUBLISHER, link: `https://example.com/${encodeURIComponent(asked.get('q') ?? '')}/${i}`, providerPublishTime: seconds() - i * 3600, relatedTickers: ['AAPL', 'MSFT', 'NVDA'],
    title: `Invented headline ${i + 1} about ${asked.get('q')}: shareholders of an international conglomerate reconsider telecommunications infrastructure`,
  })),
})

function options(symbol, asked) {
  const ends = Array.from({ length: 12 }, (_, i) => Math.floor(seconds() / DAY + 7 * (i + 1)) * DAY)
  const expiration = Number(asked.get('date')) || ends[0]
  const strikes = Array.from({ length: 41 }, (_, i) => 565_000 + i * 10_000)
  const inside = (kind, strike) => Math.max(0, kind === 'C' ? 765_432 - strike : strike - 765_432) // So that calls and puts fit together.
  const row = (kind) => (strike) => ({
    contractSymbol: `${symbol}${kind}${strike}`, strike, currency: 'USD', contractSize: 'REGULAR', expiration, lastTradeDate: seconds() - 600, impliedVolatility: 1.8765,
    lastPrice: 87_654.32, change: -7_654.32, percentChange: -76.54, volume: 765_432, openInterest: kind === 'C' ? 876_543 : 98_765, bid: inside(kind, strike) + 87_654.32, ask: inside(kind, strike) + 87_765.43, inTheMoney: strike < 765_432 === (kind === 'C'),
  })
  return { optionChain: { error: null, result: [{ underlyingSymbol: symbol, expirationDates: ends, strikes, hasMiniOptions: false, quote: quote(symbol),
    options: [{ expirationDate: expiration, hasMiniOptions: false, calls: strikes.map(row('C')), puts: strikes.map(row('P')) }] }] } }
}

/** Figures of a company in full: Yahoo leaves out what it does not have. */
function company() {
  const at = (days) => ({ raw: seconds() - days * DAY, fmt: '2026-01-01' })
  const money = { raw: 987_654_321_000, fmt: '987.65B', longFmt: '987,654,321,000' }
  const profile = { sector: 'Communication Services', industry: 'Telecommunications Infrastructure Services', country: 'United States', city: 'Invented City', fullTimeEmployees: 765_432, companyOfficers: [], longBusinessSummary: `${NAME} operates telecommunications infrastructure. `.repeat(8), maxAge: 1 }
  return {
    assetProfile: profile,
    summaryProfile: profile,
    financialData: {
      maxAge: 1, currentPrice: 765_432.1, targetHighPrice: 987_654.32, targetLowPrice: 456_789.12, targetMeanPrice: 876_543.21, targetMedianPrice: 876_543.21, recommendationMean: 2.5, recommendationKey: 'hold', numberOfAnalystOpinions: 48,
      totalCash: 987_654_321_000, totalCashPerShare: 12.9, ebitda: 987_654_321_000, totalDebt: 987_654_321_000, quickRatio: 1.87, currentRatio: 1.87, totalRevenue: 987_654_321_000, debtToEquity: 187.65, revenuePerShare: 12.9,
      returnOnAssets: 0.2765, returnOnEquity: 1.8765, grossProfits: 987_654_321_000, freeCashflow: 987_654_321_000, operatingCashflow: 987_654_321_000, earningsGrowth: 0.7654, revenueGrowth: 0.7654, grossMargins: 0.7654, ebitdaMargins: 0.7654, operatingMargins: 0.7654, profitMargins: 0.7654, financialCurrency: 'USD',
    },
    defaultKeyStatistics: {
      maxAge: 1, priceHint: 2, enterpriseValue: 8_760_000_000_000, forwardPE: 176.54, trailingEps: 18_765.43, forwardEps: 19_876.54, pegRatio: 18.76, beta: 1.8765, bookValue: 187_654.32, priceToBook: 187.65, profitMargins: 0.7654,
      floatShares: 76_543_210_000, sharesOutstanding: 76_543_210_000, impliedSharesOutstanding: 76_543_210_000, sharesShort: 876_543_210, sharesShortPriorMonth: 765_432_100, sharesShortPreviousMonthDate: seconds() - 45 * DAY, dateShortInterest: seconds() - 14 * DAY,
      shortRatio: 187.65, shortPercentOfFloat: 0.7654, sharesPercentSharesOut: 0.7654, heldPercentInsiders: 0.7654, heldPercentInstitutions: 0.7654, enterpriseToRevenue: 187.65, enterpriseToEbitda: 187.65, netIncomeToCommon: 987_654_321_000, category: null, fundFamily: null, legalType: null, lastSplitFactor: null,
    },
    incomeStatementHistory: { maxAge: 1, incomeStatementHistory: [0, 365, 730, 1095].map((d) => ({ maxAge: 1, endDate: at(d + 90), totalRevenue: money, netIncome: money })) },
    cashflowStatementHistory: { maxAge: 1, cashflowStatements: [0, 365, 730, 1095].map((d) => ({ maxAge: 1, endDate: at(d + 90), netIncome: money })) },
    recommendationTrend: { maxAge: 1, trend: ['0m', '-1m', '-2m', '-3m'].map((period) => ({ period, strongBuy: 18, buy: 28, hold: 18, sell: 12, strongSell: 11 })) },
    upgradeDowngradeHistory: { maxAge: 1, history: Array.from({ length: 12 }, (_, i) => ({ epochGradeDate: seconds() - i * 9 * DAY, firm: `Invented Securities International ${i}`, toGrade: 'Sector Outperform', fromGrade: 'Sector Underperform', action: 'up', priceTargetAction: 'Raises', currentPriceTarget: 987_654.32, priorPriceTarget: 876_543.21 })) },
    calendarEvents: { maxAge: 1, earnings: { earningsDate: [seconds() + 20 * DAY], earningsCallDate: [], isEarningsDateEstimate: true, earningsAverage: 18_765.43, earningsLow: 17_654.32, earningsHigh: 19_876.54, revenueAverage: 987_654_321_000, revenueLow: 987_654_321_000, revenueHigh: 987_654_321_000 } },
    earningsHistory: { maxAge: 1, history: [-1, -2, -3, -4].map((q) => ({ maxAge: 1, epsActual: { raw: 18_765.43 }, epsEstimate: { raw: 17_654.32 }, epsDifference: { raw: 1_111.11 }, surprisePercent: { raw: 0.7654 }, quarter: at(-q * 91), currency: 'USD', period: `${q}q` })) },
  }
}

function statements(asked) {
  const ends = [3, 2, 1, 0].map((y) => `${new Date().getFullYear() - 1 - y}-12-31`)
  return { timeseries: { error: null, result: (asked.get('type') ?? '').split(',').map((type) => ({
    meta: { symbol: [asked.get('symbol')], type: [type] }, timestamp: ends.map((d) => seconds(Date.parse(d))),
    [type]: ends.map((asOfDate) => ({ dataId: 1, asOfDate, periodType: '12M', currencyCode: 'USD', reportedValue: { raw: 987_654_321_000, fmt: '987.65B' } })),
  })) } }
}

function kraken(asked) {
  const every = Number(asked.get('interval') ?? 1440) * 60
  const now = seconds()
  const { times, close } = bars(Math.floor((now - 720 * every) / every) * every, now, every)
  return { error: [], result: { last: now, XXBTZUSD: times.map((t, i) => [t, close[i] - 500, close[i] + 900, close[i] - 900, close[i], close[i], '7654.32109876', 76_543].map((v, k) => (k > 0 && k < 6 ? String(v) : v))) } }
}

const okx = (data) => ({ code: '0', msg: '', data })
const now = () => String(Date.now())

/** What the vendor at this address would say; undefined for an address nobody has asked before. */
export function answer(url) {
  const asked = url.searchParams
  const last = decodeURIComponent(url.pathname.split('/').at(-1))
  switch (url.host + url.pathname.replace(/(chart|quoteSummary|options|timeseries)\/[^/]+$/, '$1')) {
    case 'finance.yahoo.com/quote/AAPL': return new Response('<html></html>', { headers: { 'set-cookie': 'A3=invented; Domain=.yahoo.com; Path=/; Max-Age=86400' } })
    case 'query1.finance.yahoo.com/v1/test/getcrumb': return new Response('invented')
    case 'query2.finance.yahoo.com/v7/finance/quote': return Response.json({ quoteResponse: { error: null, result: (asked.get('symbols') ?? '').split(',').map(quote) } })
    case 'query2.finance.yahoo.com/v8/finance/chart': return Response.json(chart(last, asked))
    case 'query2.finance.yahoo.com/v1/finance/search': return Response.json(search(asked))
    case 'query2.finance.yahoo.com/v7/finance/options': return Response.json(options(last, asked))
    case 'query2.finance.yahoo.com/v10/finance/quoteSummary': {
      const all = company()
      return Response.json({ quoteSummary: { error: null, result: [Object.fromEntries((asked.get('modules') ?? '').split(',').map((m) => [m, all[m]]))] } })
    }
    case 'query1.finance.yahoo.com/ws/fundamentals-timeseries/v1/finance/timeseries': return Response.json(statements(asked))
    case 'api.kraken.com/0/public/OHLC': return Response.json(kraken(asked))
    case 'api.coingecko.com/api/v3/simple/price': return Response.json({ bitcoin: { usd: 765_432.1, usd_24h_vol: 98_765_432_100, usd_24h_change: -76.543 } })
    case 'www.okx.com/api/v5/public/funding-rate': return Response.json(okx([{ instId: 'BTC-USDT-SWAP', fundingRate: '-0.0076543', minFundingRate: '-0.0187', maxFundingRate: '0.0187', interestRate: '0.0001', fundingTime: String(Date.now() + 3_600_000), nextFundingTime: String(Date.now() + 32_400_000), ts: now() }]))
    case 'www.okx.com/api/v5/public/open-interest': return Response.json(okx([{ instId: 'BTC-USDT-SWAP', instType: 'SWAP', oiUsd: '98760000000.12', ts: now() }]))
    case 'www.okx.com/api/v5/rubik/stat/contracts/long-short-account-ratio': return Response.json(okx([[now(), '18.76']]))
    case 'www.okx.com/api/v5/public/liquidation-orders': return Response.json(okx([{ instId: 'BTC-USDT-SWAP', instType: 'SWAP', uly: 'BTC-USDT', details: ['long', 'short'].map((posSide) => ({ posSide, side: posSide === 'long' ? 'sell' : 'buy', bkPx: '198765.43', sz: '98765.4', ts: now() })) }]))
    // Next.js keeps this answer on the disk for a day: an invented one would show up in the next real run.
    case 'fred.stlouisfed.org/graph/fredgraph.csv': return new Response(null, { status: 503 })
  }
}

/** Runs in the page: Coinbase's stream sends the price of Bitcoin straight to the browser. Kraken's stays silent. Any other is a real one, which the check reports. */
export function inventedStreams() {
  const Real = globalThis.WebSocket
  globalThis.WebSocket = class {
    static OPEN = 1
    readyState = 1
    constructor(url) {
      if (!['ws-feed.exchange.coinbase.com', 'ws.kraken.com'].includes(new URL(url).host)) return new Real(url)
      setTimeout(() => this.onopen?.({}))
    }
    send(text) {
      if (!text.includes('BTC-USD')) return
      const ticker = { type: 'ticker', product_id: 'BTC-USD', price: '198765.43', open_24h: '876543.21', high_24h: '876543.21', low_24h: '176543.21', volume_24h: '98765.43', time: new Date().toISOString() }
      setTimeout(() => this.onmessage?.({ data: JSON.stringify(ticker) }))
    }
    close() {}
  }
}

const network = globalThis.fetch
globalThis.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input)
  if (url.hostname === 'localhost' || url.hostname === '127.0.0.1') return network(input, init)
  const found = answer(url)
  if (!found) console.error(`NO INVENTED ANSWER for ${url.host}${url.pathname}`)
  return found ?? new Response(null, { status: 503 })
}
