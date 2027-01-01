# Q-205: a beta to SPY for exchanges that close at another time than New York

Written on 1 January 2027. The comparison with the New York listings below was not yet calculated; the method itself was not
unknown: the backlog row of 23 December 2026 already held its two-year beta of two of the companies, SAP and Toyota.

## The problem

The same-day beta of such a stock is too low, for Japan it even has the wrong sign (Q-203). Since then the page shows a dash.

## The method, and why it is this one

Regress the stock's daily log return on SPY's return of the same day **and of the trading day before**; beta is the sum of
the two slopes (Dimson 1979, with one lag).

- Nearly every exchange outside the Americas closes before New York. So its day can hold SPY's news of the same day (the hours both
  were open) and of the day before, and nothing of the day after. No lead is needed, and no second lag.
- Weekly returns leave a part of each week unmatched, for Tokyo more than half a day of five, and use a fifth of the data.
- Scholes and Williams (1977) add a lead as well, which costs precision here and has no reason.

Days: those on which both markets traded; each return runs from one such day to the next. Window and minimum as for the
same-day beta (up to one year, at least 120 returns). Standard error: that of the sum of both slopes, robust to changing
variance (White 1980, HC1). It is shown beside the beta.

## The yardstick

Companies that are listed at home and in New York. Their New York price ends the day with SPY, so its same-day beta needs no
correction. In dollars it holds the currency too, so:

`beta at home, expected = beta of the New York listing − beta of a New York fund on the home currency`

Groups: Europe, and Asia with Australia. Companies, fixed now:

- Europe: SAP, ASML, TotalEnergies, Sanofi, Novartis, UBS, AstraZeneca, Shell, BP, HSBC, GSK, Unilever, Diageo, Rio Tinto (London), Eni.
- Asia and Australia: Toyota, Sony, Honda, Mitsubishi UFJ, Sumitomo Mitsui, Mizuho, Takeda, BHP, Alibaba, JD.com, Baidu, NetEase, Trip.com.

Two periods: the last year, and the year before it.

## When it ships

1. In each group and over both periods, the median of (method − expected) is within ±0.10.
2. In each group at least 80 % of the differences are within two standard errors of the difference.
3. For 20 stocks of New York, the method differs from the same-day beta by less than two standard errors in at least 90 %.

A group that fails 1 or 2 keeps its dash. If 3 fails, nothing ships. No other method is tried on the same data.

## Results (measured after the commit that holds everything above)

| Group, period | Companies | Median of (method − expected) | Within 2 standard errors | Median of (same-day beta − expected) |
|---|---|---|---|---|
| Europe, last year | 15 | −0.03 | 14 | −0.15 |
| Europe, the year before | 15 | −0.10 | 15 | −0.47 |
| Asia and Australia, last year | 13 | −0.08 | 12 | −0.67 |
| Asia and Australia, the year before | 13 | −0.09 | 13 | −0.67 |

New York, 20 stocks in both periods: in 37 of 40 cases (92.5 %) the method is within two standard errors of the difference from
the same-day beta; in 40 of 40 within two of its own standard errors.

All three pass marks are met, so it ships for shares. Three of the four medians are close to the limit, and all four are below zero.
The error of a difference is a Newey-West one with one lag, because one day's news can stand in two home days.

### What an independent review added the same day

- Its own code gives the same medians and counts.
- In five older years Europe passes each time, Asia fails three times: once 9 of 13 within two errors, twice a median of −0.106 and
  −0.128 (11 and 8 companies). The average of a group has an error of 0.05 to 0.22 in one year, so a mark of ±0.10 proves little.
- 13 of 14 medians over seven years are below zero, −0.06 on average. A beta that is systematically too low is not shown, one that
  is too low by up to about 0.15 is not excluded. Part of it may be the yardstick: New York listings give back about 0.06 the next day.
- Frankfurt, Stuttgart and Munich end their day with New York. The sum still fits there: Apple in Frankfurt 0.52 ± 0.15, expected 0.49.

The median standard error is 0.17 to 0.26. That is large, so the page shows it beside the beta.

A holiday in only one of the two markets makes a return span two days of SPY. In a simulation with a true beta of 1 (15 holidays
in Tokyo, 8 in New York; 4,000 runs) the mean estimate was 1.000.

## What it does not cover

- Funds, currencies and indices outside the Americas: not tested, they keep the dash.
- Shares that do not trade every day: with trades on 80 % of the days a simulation gives 0.80 instead of 1, and the standard error
  does not show it. No real case was found.
- Correlation: adding a second day has no counterpart there, so it keeps the dash as well.
- The currency: the price is in the home currency, SPY in dollars. The page says so.
