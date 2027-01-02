'use client'

import { slopeState, slopeText } from '@/lib/quant/technicals'
import { halfKelly } from '@/lib/quant/kelly'
import { fmtB, fmtPct, pricePrinter } from '@/components/stock/quantlab/formatters'
import type { QuantLabAdvMetrics } from '@/components/stock/quantlab/hooks/useQuantLabFundamentals'
import type { QuantLabPayload } from '@/components/stock/quantlab/types'
import { formatSignedPoints, priceDigits } from '@/lib/format'

/** Yahoo lists ex-dividend days. The money comes days or weeks later. */
function payoutText(payouts: QuantLabAdvMetrics['payouts']): string {
  if (!payouts) return 'Payouts: —'
  const { year, newest, noPriceSince } = payouts
  if (noPriceSince) return `Payouts: no daily price since ${noPriceSince}`
  // The server asks for five years.
  if (!year) return newest ? `Payouts: no ex-dividend day listed since ${newest}` : 'Payouts: none listed in 5 years'
  const sum = year.ofPrice > 1 ? 'more than the latest price itself' : `${fmtPct(year.ofPrice)} of the latest price`
  return `Payouts: ${sum}, ${year.days === 1 ? `ex-dividend day ${year.to}` : `on ${year.days} ex-dividend days from ${year.from} to ${year.to}`}`
}

export function TechnicalsTab({
  data,
  adv,
  advLoading,
  advError,
  kellyP,
  setKellyP,
  kellyWin,
  setKellyWin,
  kellyLoss,
  setKellyLoss,
}: {
  data: QuantLabPayload
  adv: QuantLabAdvMetrics | null
  advLoading: boolean
  /** Q-140: why the extended analytics are missing, when they are. */
  advError?: string | null
  kellyP: number
  setKellyP: (v: number) => void
  kellyWin: number
  setKellyWin: (v: number) => void
  kellyLoss: number
  setKellyLoss: (v: number) => void
}) {
  if (!data.technicals) {
    return <p className="text-sm text-slate-400">Technicals could not be computed for this symbol.</p>
  }

  const money = pricePrinter(data)
  /** Differences of prices need one more decimal than the price. */
  const fine = Math.max(3, priceDigits(data.price, data.symbol) + 1)

  return (
    <div className="space-y-6">
            <p className="text-xs text-slate-400">
              Indicators use daily closes (~2y+ when available); ATR, pivots and the 52-week range use daily highs and lows. The ±2×ATR(14) levels are distances from the last close, not stop placement.
            </p>

            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
              {[
                ['SMA20', money(data.technicals.sma20)],
                ['SMA50', money(data.technicals.sma50)],
                ['SMA200', money(data.technicals.sma200)],
                ['RSI(14)', data.technicals.rsi14?.toFixed(1) ?? '—'],
                ['MACD', data.technicals.macd.line?.toFixed(fine) ?? '—'],
                ['MACD sig', data.technicals.macd.signal?.toFixed(fine) ?? '—'],
                ['Boll %B', data.technicals.bollinger.pctB?.toFixed(2) ?? '—'],
                ['ATR(14)', data.technicals.atr14?.toFixed(fine) ?? '—'],
              ].map(([k, v]) => (
                <div key={k} className="rounded-lg border border-slate-800 bg-slate-900/40 p-2.5">
                  <div className="text-slate-400 text-[10px]">{k}</div>
                  <div className="font-mono text-white mt-0.5">{v}</div>
                </div>
              ))}
            </div>

            <div className="rounded-xl border border-slate-800 p-4 space-y-2">
              <h3 className="text-xs font-semibold text-slate-400 uppercase tracking-widest">Trend structure</h3>
              <p className="text-sm text-slate-300">{data.technicals.trendLabel}</p>
              <div className="grid grid-cols-2 gap-2 text-xs font-mono text-slate-400">
                <span>Max DD (sample): {data.technicals.maxDrawdownPct != null ? fmtPct(data.technicals.maxDrawdownPct) : '—'}</span>
                <span>Sharpe (ann.): {data.technicals.sharpe?.toFixed(2) ?? '—'}{data.technicals.sharpeStandardError != null && ` ± ${data.technicals.sharpeStandardError.toFixed(2)}`}</span>
                <span>Sortino (ann.): {data.technicals.sortino?.toFixed(2) ?? '—'}</span>
                <span>Vol 20d/60d: {data.technicals.volRegime20over60?.toFixed(2) ?? '—'}</span>
              </div>
              {data.technicals.ratiosUnavailable && <p className="text-[10px] text-slate-400">{data.technicals.ratiosUnavailable}</p>}
              <p className="text-[10px] text-slate-400">
                From {data.technicals.returnDays} daily returns. Dividends and fund payouts are counted as far as Yahoo lists them.{data.technicals.sharpeStandardError != null && ' ± is one standard error.'}
              </p>
            </div>

            {/* 200-day MA deviation regime: distance and slope, described (Q-153).
                Q153-C1/C5/C6: no class badge (its labels were not true of the
                classes), no "Risk: low/high" (an unmeasured claim, rendered in
                green), and one neutral colour — red/green is kept only for a measured
                slope beyond +0.5% / below −0.5%. */}
            {data.ma200Regime && (
              <div className="rounded-xl border border-slate-800 p-4">
                <div className="text-[10px] uppercase tracking-widest mb-1 text-slate-400">200-day average: distance and slope</div>
                <div className="text-xl font-bold text-slate-200">{data.ma200Regime.label}</div>
                <div className="text-xs text-slate-400 mt-0.5">
                  {data.technicals.sma200 != null
                    ? `200DMA: ${money(data.technicals.sma200)}`
                    : ''}
                  {data.ma200Regime.deviationPct != null
                    ? ` · Deviation: ${formatSignedPoints(data.ma200Regime.deviationPct, 1)}`
                    : ''}
                </div>
                <p className="text-xs text-slate-400 mt-2 leading-relaxed">
                  {data.ma200Regime.dipSignalExplained}
                </p>
                <div className="mt-2 text-[10px] text-slate-400">
                  <span className="uppercase tracking-wide mr-1">200MA slope: </span>
                  <span
                    className={
                      slopeState(data.ma200Regime.slopePct) === 'rising'
                        ? 'text-emerald-400'
                        : slopeState(data.ma200Regime.slopePct) === 'falling'
                          ? 'text-red-400'
                          : 'text-slate-300'
                    }
                  >
                    {slopeText(data.ma200Regime.slopePct)}
                  </span>
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="rounded-xl border border-slate-800 p-4">
                {/* Q-153: levels, not stops — "reference stops" / "long risk" was
                    stop-placement copy of the kind removed from the sector page (S1). */}
                <h3 className="text-xs font-semibold text-slate-400 uppercase tracking-widest mb-2">Last close ± 2 × ATR(14)</h3>
                <div className="text-xs space-y-1 font-mono text-slate-300">
                  <div>2 ATR below: {money(data.technicals.atrStopLong)}</div>
                  <div>2 ATR above: {money(data.technicals.atrStopShort)}</div>
                </div>
              </div>
              <div className="rounded-xl border border-slate-800 p-4">
                <h3 className="text-xs font-semibold text-slate-400 uppercase tracking-widest mb-2">52-week range</h3>
                <div className="text-xs space-y-1 font-mono text-slate-300">
                  <div>High: {money(data.range52w?.high)}</div>
                  <div>Low: {money(data.range52w?.low)}</div>
                  <div>Position in range: {data.range52w?.position != null ? fmtPct(data.range52w.position) : '—'}</div>
                </div>
              </div>
            </div>

            {data.fibRetracement && (
              <div className="rounded-xl border border-slate-800 p-4">
                <h3 className="text-xs font-semibold text-slate-400 uppercase tracking-widest mb-2">Fib retracement (52w high → low)</h3>
                <div className="flex flex-wrap gap-3 text-xs font-mono text-slate-300">
                  <span>38.2%: {money(data.fibRetracement.fib382)}</span>
                  <span>50%: {money(data.fibRetracement.fib500)}</span>
                  <span>61.8%: {money(data.fibRetracement.fib618)}</span>
                </div>
              </div>
            )}

            {data.pivotsUnavailable && <p className="text-xs text-slate-400">{data.pivotsUnavailable}</p>}
            {data.pivots && (
              <div className="rounded-xl border border-slate-800 p-4">
                <h3 className="text-xs font-semibold text-slate-400 uppercase tracking-widest mb-2">{`Classic pivots (session of ${data.pivots.session})`}</h3>
                <dl className="grid grid-cols-2 lg:grid-cols-3 gap-x-4 gap-y-1 text-xs font-mono text-slate-300">
                  {[
                    ['P', money(data.pivots.pivot)],
                    ['R1', money(data.pivots.r1)],
                    ['S1', money(data.pivots.s1)],
                    ['R2', money(data.pivots.r2)],
                    ['S2', money(data.pivots.s2)],
                    ['R3/S3', `${money(data.pivots.r3)} / ${money(data.pivots.s3)}`],
                  ].map(([level, price]) => (
                    // On a phone a level of resistance stands beside its support, and what has no partner takes the row.
                    <div key={level} className={`flex justify-between gap-2 ${level === 'P' || level === 'R3/S3' ? 'col-span-2 lg:col-span-1' : ''}`}>
                      <dt className="text-slate-400">{level}</dt>
                      <dd className="text-right">{price}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            )}

            {data.relative && (
              <div className="rounded-xl border border-emerald-500/20 bg-emerald-950/10 p-4">
                <h3 className="text-xs font-semibold text-emerald-400/90 uppercase tracking-widest mb-2">Relative strength vs SPY</h3>
                <div className="grid grid-cols-2 md:grid-cols-4 gap-2 text-xs font-mono text-slate-300">
                  <div>ρ (log ret, ~6m): {data.relative.correlationVsSpy?.toFixed(2) ?? '—'}</div>
                  <div>Excess 20d: {data.relative.excessReturn20dVsSpy != null ? fmtPct(data.relative.excessReturn20dVsSpy) : '—'}</div>
                  <div>Excess 60d: {data.relative.excessReturn60dVsSpy != null ? fmtPct(data.relative.excessReturn60dVsSpy) : '—'}</div>
                  <div>Aligned days: {data.relative.alignedSessions}</div>
                </div>
                <p className="mt-2 text-[10px] text-slate-400">Dividends and fund payouts of both sides are counted as far as Yahoo lists them.</p>
                {data.relative.correlationUnavailable && <p className="mt-2 text-[10px] text-slate-400">{data.relative.correlationUnavailable}</p>}
                {data.relative.currencyNote && <p className="mt-2 text-[10px] text-slate-400">{data.relative.currencyNote}</p>}
              </div>
            )}

            <div className="rounded-xl border border-slate-700 p-4 space-y-3">
              <h3 className="text-xs font-semibold text-slate-400 uppercase tracking-widest">Extended analytics</h3>
              {advLoading && <p className="text-xs text-slate-400">Loading up-day share & beta proxy…</p>}
              {!advLoading && advError && (
                <p role="status" data-testid="adv-error" className="text-xs text-amber-400">{advError}</p>
              )}
              {adv && (
                <div className="grid grid-cols-2 md:grid-cols-3 gap-2 text-xs font-mono text-slate-300">
                  {/* Q153-C16: the share of UP DAYS, not the win rate of any strategy. */}
                  <div>Up days (~252d): {adv.winRate252d != null ? fmtPct(adv.winRate252d) : '—'}</div>
                  <div>Beta* (vs SPY logs): {adv.betaVsSpyLogReturns?.toFixed(2) ?? '—'}{adv.betaStandardError != null && ` ± ${adv.betaStandardError.toFixed(2)}`}</div>
                  <div>ρ 1y: {adv.correlationVsSpy1y?.toFixed(2) ?? '—'}</div>
                  <div className="col-span-2 md:col-span-3">{payoutText(adv.payouts)}</div>
                  <div className="col-span-2 md:col-span-3">Avg vol 3m: {adv.avgVolume3m != null ? [fmtB(adv.avgVolume3m), adv.volumeUnit].filter(Boolean).join(' ') : '—'}</div>
                </div>
              )}
              {adv?.payouts?.year && <p className="text-[10px] text-slate-400">Counts what Yahoo lists for the year up to the newest ex-dividend day: dividends, special ones too, and the capital gains that a fund passes on. The money comes days or weeks later, and can be part of the holder&apos;s own money paid back. After a fall in the price the percentage is higher. The next 12 months can differ.</p>}
              {adv?.payouts?.yahooYield != null && <p className="text-[10px] text-slate-400">{`Yahoo itself gives a yield of ${fmtPct(adv.payouts.yahooYield)}. It can rest on the newest payout alone or be out of date, and the list can lack payouts.`}</p>}
              {adv?.payouts?.noQuote && <p className="text-[10px] text-slate-400">The yield of Yahoo could not be loaded, so a gap in its list of payouts would not show here.</p>}
              {adv?.note && <p className="text-[10px] text-slate-400">{adv.note}</p>}
            </div>

            <div className="rounded-xl border border-blue-500/25 bg-blue-950/10 p-4 space-y-3">
              <h3 className="text-xs font-semibold text-blue-300 uppercase tracking-widest">Kelly calculator (education)</h3>
              <p className="text-[10px] text-slate-400">
                f* = p − (1−p)/b with b = avgWin/avgLoss. Shown: <strong className="text-slate-400">half-Kelly</strong>. Real strategies need transaction costs and correlation across bets.
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <label className="text-xs text-slate-400">
                  Win probability
                  <input
                    type="range"
                    min={0.35}
                    max={0.75}
                    step={0.01}
                    value={kellyP}
                    onChange={(e) => setKellyP(parseFloat(e.target.value))}
                    className="w-full mt-1 accent-blue-500"
                  />
                  <span className="font-mono text-white">{(kellyP * 100).toFixed(0)}%</span>
                </label>
                <label className="text-xs text-slate-400">
                  Avg win (R)
                  <input
                    type="range"
                    min={0.5}
                    max={3}
                    step={0.05}
                    value={kellyWin}
                    onChange={(e) => setKellyWin(parseFloat(e.target.value))}
                    className="w-full mt-1 accent-blue-500"
                  />
                  <span className="font-mono text-white">{kellyWin.toFixed(2)}</span>
                </label>
                <label className="text-xs text-slate-400">
                  Avg loss (R)
                  <input
                    type="range"
                    min={0.5}
                    max={2}
                    step={0.05}
                    value={kellyLoss}
                    onChange={(e) => setKellyLoss(parseFloat(e.target.value))}
                    className="w-full mt-1 accent-blue-500"
                  />
                  <span className="font-mono text-white">{kellyLoss.toFixed(2)}</span>
                </label>
              </div>
              <div className="text-sm font-mono text-blue-200">
                Half-Kelly fraction:{' '}
                {halfKelly(kellyP, kellyWin, kellyLoss) != null
                  ? `${(halfKelly(kellyP, kellyWin, kellyLoss)! * 100).toFixed(2)}% of bankroll lost in an average loss`
                  : '—'}
              </div>
            </div>
    </div>
  )
}
