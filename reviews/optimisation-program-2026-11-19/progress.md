# Progress: optimisation programme

Where the work stands, why, and what comes next. Goal and limits are in `spec.md`; details of
every task are in `workspace/IMPROVEMENT_BACKLOG.json`. Newest entry first.

## 2026-12-24, night (UTC)

**State.** Six more draft pull requests. Nothing is merged or deployed. Two agents that did not do
the work are checking #297 and #306 to #311.

| What | Where | State |
|---|---|---|
| P/E, P/B, enterprise value for pence shares and foreign companies (Q-229) | #307, after #297 | under review, 4,470 tests |
| Comparison with SPY names the exchange rate (Q-208) | #308, after #306 | under review, 4,531 tests |
| Quant Lab prices with currency and digits (Q-213, Q-195) | #309, after #307 and #308 | under review, 4,634 tests |
| Annual statements with dates, currency, balance sheet (Q-230) | #310, after #309 | under review, 4,651 tests |
| Bitcoin bars as long as their label (Q-231) | #311, after #297 | under review |
| Simulated dark-pool tiles labelled (Q-232) | #312, after #306 | 4,519 tests, not yet reviewed |

**Decisions and why**
- *Bitcoin bars come from Kraken, and every answer is checked for its bar length.* CoinGecko picks
  its own length. The label said one day, the bars were four. One check for whoever answers is
  better than a repair per timeframe.
- *#311 waits for #297.* With true daily bars the 200-day card has enough history to appear, and
  on `main` that card can say "BUY THE DIP".
- *Statement amounts are "currency unknown" when Yahoo's labels change from year to year.* For two
  companies the labels alternate while the amounts run on smoothly.
- *Revenue is gross profit plus cost of revenue, or a dash.* Yahoo's total is empty in the new
  service and was up to 2.6 times too low in the old one.
- *Simulated figures carry their label inside the component.* A page cannot forget it.

**What went wrong, and what now stops it**
- The text of #310 claimed a comparison of the final build that had been made one change earlier.
  The script failed when it was run again; it was adapted and the claim is now true.
- The first test run for #311 counted failures that came from the request limiter. The number was
  taken again without it: 39 of 50 tests fail on the old code.
- #312 first replaced a better tile from #297 with the old one. A test of #297 caught it.
- #311 said that only the long averages are empty for months. In fact the whole panel was hidden.
  The reviewer found it.

## 2026-12-24, evening (UTC)

**State.** Everything is on its own branch and in a draft pull request. Nothing is merged or
deployed.

| What | Where | State |
|---|---|---|
| 38 finished changes in one | #297 | 4,443 tests, types, lint, build pass; benchmark equal to `main` |
| Option figures for the time left (Q-166) | #303, in #297 | reviewed three times |
| Dividend yield in the option figures (Q-207) | #304, in #297 | reviewed |
| Weekly and monthly bars (Q-200) | #305, after #297 | reviewed twice, 4,501 tests |
| Signs from one place (Q-226) | #306, after #305 | first version rejected, all findings fixed, 4,515 tests |

**Decisions and why**
- *Our own clock does not overrule Yahoo on the page of one security.* The rule was added for
  the minutes after an early close. It also closed ^VIX and the Treasury yields, which trade
  before New York opens. Measured at the early close of 24 December: Yahoo changed all eleven US
  shares, funds and indices watched within two seconds, so nothing is lost.
- *Each strike takes a weighted mean of the call's and the put's volatility.* The price error
  that comes from quotes 15 minutes older than the share price then cancels to first order. It
  does not where Yahoo has no usable figure for one of the two; the text says so.
- *A finished day counts as part of its week 18 hours after its last trade.* Yahoo does not say
  when it adds the day. Two rules built on prices failed on live data within an hour.
- *The lint rule for signs looks for a bare sign, not for one spelling.* The first rule caught
  one form of eight.

**Early close of 24 December, 18:00 UTC (measured, branch of #297 against the live site)**

| | #297 | Live site |
|---|---|---|
| Landing page says closed | in the same second | not in the two minutes until its stream ended |
| Options panel moves to the next expiry | by 17:02:30, one hour before | still the old one at 18:07 |
| Stock page (AAPL, ^GSPC, ^VIX) at 18:08 | closed, closed, open: all right | not looked at |

**What went wrong, and what now stops it**
- A page scan that loaded pages in frames returned zero characters for each and looked clean.
  The site forbids frames. A scan now prints how much text it saw.
- A commit went in with one failing test, because the test run did not stop the commit. It was
  not pushed. The full checks run before every push.
- One planted fault had not been applied, because its line had moved; the summary still counted
  it. It was planted again and is caught.
- A test waited for a clock that ticks once a second and had one second to do it. It failed once
  in the full run. It no longer waits (Q-168, #271).

**Next**
1. An agent that did not do the work checks #297 against `spec.md`. Then say in #297 whether it is
   ready. Its text, title and numbers are up to date.
2. Read the logs of midnight in UTC and New York, and of the moment Yahoo adds a day to its week.
3. The next tasks that wait for nobody: Q-212, Q-216, Q-184, Q-188, Q-191 to Q-194, Q-205, Q-208,
   Q-211, Q-213, Q-214, Q-220 to Q-222, Q-225, Q-227.

## 2026-12-25, night (UTC)

**State.** Nothing is merged or deployed. Two combined branches hold the changes to the site
that wait for no decision: #297 (38 changes), then #317 (the twelve after it, #305 to #316).

| What | Where | State |
|---|---|---|
| Second combined branch | #317 | 4,763 tests, types, lint, build and data check pass; benchmark figures equal to #297 |
| Independent check of #306 to #311 | done | four accepted; two needed corrected sentences, now corrected |
| Independent check of #297 | done | one blocker (Q-235), fixed; the fix is not yet checked by someone else |
| #312 to #317 | not checked by someone else | next |

**Decisions and why**
- *An expiry is loaded when it is chosen.* Yahoo sends one per request, and a large share
  has more than twenty.
- *Kraken's stream is only added to Kraken's bars.* Coinbase counts 2 to 6 times the volume, so
  the last bars changed scale.
- *A P/E is shown for ordinary shares only.* A fund's P/E is that of its holdings, and a
  preferred share's uses the earnings of the common share.
- *Without a P/E from Yahoo there is no value from forward earnings.* A made-up 18 gave 3.1, 1.6
  and 0.8 times the price for three foreign shares.

- *A market is open when Yahoo says so and there was a trade in the last 45 minutes.* On the
  half day Yahoo said open for up to three hours too long. 34 foreign shares were measured over
  five sessions: 32 reach that age only at lunch or for up to 1% of the time. Without a trade a
  US security follows our calendar; any other says that its hours are unknown.

**What went wrong, and what now stops it**
- The first version of #316 gave SPY a score. All tests passed; the comparison of 31 live
  securities showed it. There is a test for it now.
- Two planted faults slipped through at first (#314, #315). Each got a test.
- Two sentences in drafts were wrong although the figures were right. The reviewer found both.

**Next**
1. After the usage limit resets, an agent that did not do the work checks the fix in #297 and
   #312 to #317. Then say in #297 whether it is ready.
2. Watch the opening of Tokyo on 25 December: the label should change from unknown to open.
3. Then Q-212, Q-216, Q-188, Q-184 and the small findings Q-239 to Q-243.

## 2026-12-25, morning (UTC)

**State.** Nothing is merged or deployed. #297 is ready for the owner; #317 follows it. Three
drafts stand on #317: #318, #319 and #320.

| What | Where | Result |
|---|---|---|
| Second check of #297 by an agent that did not do the work | #288, #297 | rejected for one fault, accepted after the fix |
| Check of #312 to #316 and of the merges in #317 | same agent | accepted; its findings are fixed |
| Benchmark on #297, #317 and #320 | newest code | the same figures as before |
| Tokyo's opening on 25 December | built app | hours unknown until 00:14:53 UTC, open from 00:16:03 |
| Tokyo's lunch break | not watched | the computer slept from 01:05 to 06:15 UTC. NOT VERIFIED live; calculated from earlier bars |
| Yahoo's day count for options at midnight in New York | measured at 06:59 UTC | VERIFIED: it changes at midnight UTC only; the figures of 00:20 stood |
| #318 to #320 | an agent that did not do the work | accepted; its findings are fixed or named in the texts |
| Decimals of currency pairs and futures (Q-245) | #321 | accepted by the same check; its findings are fixed |
| #318 to #322 against `spec.md` | a second agent that did not do the work | code accepted; four texts had a false or missing sentence. All corrected and looked at once more by the same agent |
| #318 to #322 merged together on #317 | newest code | VERIFIED: no conflict; 4,996 tests, types, lint, build; benchmark the same |
| Bitcoin funding rate, futures that trade around the clock (Q-174, Q-246) | #322 | accepted by the same check; its findings are fixed |
| What Yahoo's free cash flow contains (Q-148) | `reviews/q148-yahoo-free-cash-flow-2026-12-25.md` | answered; nothing changed in the product |

**Decisions and why**
- *On the last weekday before Christmas and New Year the time stamp of an index proves nothing.*
  On 24 December at least 8 of 27 indices went on for one to four and a half hours after an early
  close. A list of half days for every exchange would be the complete answer, and one more thing
  to keep up to date.
- *Yahoo's daily row of a currency pair closes with the next row's open.* Over 494 days of five
  pairs Yahoo's own close is the price at the start of the day.
- *A hole in the live bars is seen by the page, not guessed from the time offline.* The first new
  bar does not follow the last one.
- *The offline page keeps its stored copy.* Every price on it has its own time now, and a line
  says that there is no connection.
- *The funding rate is called an estimate on the card.* An hour into the interval the other side
  paid in the end in 21 of 90 intervals (measured twice).
- *The list of futures that trade around the clock follows CME's notices, not Yahoo's letters.*
  BCH=F is scrap steel. Each entry was then checked in Yahoo's hourly bars since the change: all
  20 on the list traded on weekends. The four spot-quoted and the two euro contracts never did,
  so they are not on it.
- *The range in which the resting rate holds is one fixed sentence.* A 4-hour rate is half of the
  8-hour one (180 of 186 payments of 90 contracts). The page had calculated another range.
- *High and low in the line above the chart keep their decimals.* From 100 up they were rounded
  to whole units, on `main` too, so a low could read higher than the price. A passing test had
  the rounded values written down as right. Found by looking at the page, not by any test.
- *A dated contract counts as its product.* One helper, `futuresRoot`, answers this for the
  decimals and for the hours.

**What went wrong, and what now stops it**
- I counted 33 indices, but seven had no data that day, and one symbol did not exist. The count
  stood in a comment, a test and two texts. A count now names the securities that answered.
- The checks of one draft ran while I was still changing it, so their result did not count. They
  ran again.
- Two pushes hung: Google Drive had taken 7,663 files of the repository off the disk. Reading them
  brings them back.

- I added six futures to the list because CME says "all cryptocurrency futures". I took four off
  again myself; the second independent check found the other two. A list from a general sentence
  needs one check per entry, by a script that goes through the whole list.
- One new test failed only while the machine was busy: it looked before the time was on the page.
  It waits for the text now.
- Two planted faults seemed to survive. One had hit a line that changes nothing, one met a test
  that changed two things at once. Both are caught when planted properly.

**Next**
1. No new drafts on top of #322 before the owner has merged #297. Measuring and reading go on:
   Q-191, Q-147, Q-220 to Q-222, Q-225.
2. ^GDAXI on 30 December after 13:00 UTC: does it stop with its shares?

## 25 December, 08:55 to 09:12 UTC: merged and live

The owner gave the go-ahead ("do it, close them") for the seven drafts in the order given.

| Draft | Merge commit | Checked after the deploy |
|---|---|---|
| #297 | 9d7c84f | VERIFIED: 22 of 22 addresses answer, `main` equals the tested code |
| #317 | 6c3b68f | VERIFIED: the same |
| #318 to #322 | 2b67ab7, fc4c03d, 6e8cc19, a601316, 9574cd7 | VERIFIED: the same after the last one; `main` equals the tested combination (4,996 tests) |

- GitHub marked #305 to #316 as merged by itself. #300 is closed: merging it would have changed nothing.
- No new errors in Vercel's log after each deploy. The missing `NEXTAUTH_SECRET` is still reported.
- Way back: `git revert -m 1 <merge commit>`.

**Found on the live site: the funding rate and the open interest never load there.** The site's
servers are in the US (`iad1`), and Bybit does not answer them: 4 of 4 calls. OKX does answer.
Earlier checks of the funding card (Q-174, #322) used a local preview, where Bybit answers. So the
new wording is correct but nobody sees it yet. Q-247.

**Next:** the owner's second instruction, dead, slow and inaccurate code.

## 25 December, from 09:15 UTC: dead, slow and inaccurate code

| Step | Result |
|---|---|
| #278, the faster backtest, brought up to `main` | VERIFIED: 5,278 tests, benchmark unchanged, the whole backtest answer the same on `main`, on the branch and on the live site; 8.1 to 9.6 s before, 0.9 to 1.2 s after. Pushed, still a draft |
| Q-248, dead code | Cut with a script that removes whole functions and the tests that belong to them; four tests of living code were put back after reading the list of removed tests. Checks are running |

- **Decision:** one draft for code that nobody can miss, a second one for the parked portfolio
  modules (Q-249). Reason: the owner may want to keep those, and can then decline that draft alone.
- **Decision:** the Python files that are started by hand are not deleted, only listed for the owner.
- **Mistake found:** the first comparison of the backtest ran on the research path (60 trades),
  because the route looks at `NODE_ENV`. It was repeated as production computes it (246 trades).
- The trial run of the mutation tool stopped at one test that took longer than 60 s while the
  computer was busy. It is being repeated on `main` and on #278, on a quiet computer.
