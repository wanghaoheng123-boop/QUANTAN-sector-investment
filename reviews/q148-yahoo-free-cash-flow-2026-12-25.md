# What Yahoo's `financialData.freeCashflow` contains (Q-148)

2026-12-25. Measured on 52 large US companies; 50 of them have the field.

**Answer.** It is a data provider's *levered* free cash flow, not the free cash flow of the cash
flow statement. It is close to

    (operating income - interest) x (1 - 37.5%) + depreciation - investment
      + pay in shares - rise in working capital (without cash and debt)

over the last four quarters.

| Question | Result |
|---|---|
| Equal to operating cash flow less investment, to 1%? | for none of 50 |
| How far is it from that? | median 0.81 of it; lower for 34 of the 45 companies where that is positive |
| Error of the formula above | median 8.5%; within 5% for 16 of 50. Operating cash flow less investment: 31.5%, and 2 of 50 |
| Is interest deducted? | probably: of 26 companies where it matters, 18 are closer with it |
| Is pay in shares added back? | very probably: 13 of 14 companies where it matters |
| Fixed tax of 37.5%, or today's 21%? | 37.5% is closer for 36 of 50 |

**What it means for our valuation (inferred, nothing changed yet)**
- Treating the field as cash to shareholders, discounted at a cost of equity, fits: interest is out.
- The tax rate is higher than the 21% of US federal law, so the starting cash flow is too low for
  most companies. This is a part of the answer to Q-191 (the default value is below the price for
  most companies). The statement's own figure would start about 23% higher at the median.
- Pay in shares is added back, which pulls the other way, and most at technology companies.

**Limits.** The provider's own definition was not read, only fitted. An 8.5% median error means
that parts are missing (for example intangible assets). One day, US companies only.

**What to do.** Decide it together with #283, because both change the same page: start from the
statement's operating cash flow less investment, show both figures, and send it through the
accountant gate. No text may call the field "free cash flow" without saying that it is Yahoo's own.
