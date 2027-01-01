# Q-205: a beta to SPY for exchanges that close at another time than New York

Written on 1 January 2027, before any result was calculated.

## The problem

The same-day beta of such a stock is too low, for Japan it even has the wrong sign (Q-203). Since then the page shows a dash.

## The method, and why it is this one

Regress the stock's daily log return on SPY's return of the same day **and of the trading day before**; beta is the sum of
the two slopes (Dimson 1979, with one lag).

- Every exchange outside the Americas closes before New York. So its day can hold SPY's news of the same day (the hours both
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
