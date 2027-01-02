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

## 25 December, from 10:30 UTC: nine drafts, looked at in a browser, checked by others

| Draft | What it changes | Tests |
|---|---|---|
| #323 (Q-248) | code that only tests reach, and the SQLite store that nothing filled | 4,896 |
| #324 (Q-247) | the Bitcoin funding rate, open interest and long/short ratio come from OKX | 5,015 |
| #325 (Q-251) | one log line for each Yahoo request that is not answered within 2 s | 4,999 |
| #326 (Q-250) | the VWAP covers the last 20 bars, on the card and in the chart; the legend says when a line has too few bars or no volume | 4,899 |
| #327 (Q-252) | the buttons EMA, VWAP, BB, Fib and All of the Bitcoin chart work; hidden lines leave no old bars on the axis | 5,001 |
| #328 (Q-089) | the invented dark-pool trades are gone | 4,897 |
| #329 (Q-249) | seven modules that only their own tests used | 4,740 |
| #330 (Q-190) | exchange holidays no longer count as trading days in the effective sample | 5,005 |
| #331 (Q-253) | the static page `/launcher.html`, which told visitors what action to take | 4,996 |

Types, lint and build pass on each. All ten open drafts of this phase merged together in a
throwaway copy (with #278): no conflict; types, lint, 5,061 tests and the build pass.
Merge order: #323 before #326, #328 and #329; #326 before #329. The others stand alone.

**Measured**
- *Slow first calls (Q-251):* six addresses of a fresh preview, first call each: about a second. The
  12 seconds did not come back. Likely cause, NOT PROVEN: two of the three slow addresses were asked
  while `/api/backtest` ran (12.7 s), and it lets its server answer nobody else until it is done
  (4.4 to 4.8 s on this computer, 0.55 s with #278). Against it: on the warm live site 18 other
  addresses were asked together with a full backtest, and again without one, three times. Slowest
  other address with and without it: 3.9 and 2.0 s; 9.4 and 6.1 s; 1.9 and 2.0 s. The backtest itself
  took 12.8, 19.9 and 11.3 s, so nobody waited for its end. The second trial says little, because the one
  without a backtest was slow too: the asking computer was very busy. Not tried right after a deploy.
- *The weekly mutation run would stop before its first mutant.* The trial found three tests that
  end it: one asks git for a file list and gets an empty one in Stryker's copy; two simulate
  portfolios for minutes when the code is instrumented. The fix is in #278. The next run is on
  Sunday, 27 December, 08:00 UTC, and it uses `main`: the fix helps only if #278 is merged before.
- *Node 25 crashed in the trial, four times.* With Node 22 and without the native database add-on
  it did not. GitHub runs Node 20.

**Found by looking at the pages, not by a test**
- The VWAP line of the Bitcoin chart stood 48% above the price.
- The five chart buttons changed their colour and nothing else (Q-252).

**Decisions and why**
- *The invented trades are deleted, not labelled better.* The owner asked to remove what makes the
  site less accurate, and no source for real ones exists here. It is a draft of its own, because
  the backlog calls it a product decision.
- *The guard against invented data looks at every JavaScript and TypeScript file of the site.* Its rule
  against `Math.random()` knew five folders, so a module at the root of `lib/` passed.
- *VWAP over 20 bars.* A sum over everything that is loaded is no VWAP a reader can name.

**What the independent reviews found.** Four agents that had not written the code. All findings are
in `reviews/findings-ledger.csv`; these are the high and medium ones.

| Finding | Severity | What was done |
|---|---|---|
| A page could mark its own invented prices and pass every check | HIGH | fixed in #328, planted in three real files |
| Lines that were switched off kept old bars on the axis: the candles filled half the chart | HIGH | fixed in #327, checked with the real chart library on five click paths |
| The resting rate was shown for 8 hours whatever the interval | MEDIUM | fixed in #324. My earlier evidence ("211 of 213 contracts have the same 0.01%") counted the published field, not the rate that was paid |
| The time that OKX gives with a figure was ignored | MEDIUM | fixed in #324, limit 30 minutes; normal is up to 6 minutes, measured |
| The VWAP line is missing on short ranges, and for an index or a currency pair, and the legend did not say why | MEDIUM | fixed in #326 |
| The log of slow requests does not see a slow body | MEDIUM | open; the text says so |
| `/launcher.html` gives trading advice and describes features that do not exist | MEDIUM | #331 |
| The benchmark could go back to the old list of trading days and no test noticed | MEDIUM | a test in #330; two more faults that nobody noticed have one too |

**The done list in `spec.md`, marked by an agent that did not do the work** (before the last
corrections)

| Statement | Mark |
|---|---|
| 1 faster backtest, same answer | VERIFIED: 0.48 to 0.60 s against 4.2 to 4.5 s, same answer except run id and times |
| 2 nothing uses what was removed | FALSE as it was worded: comments and tests still name it. No code, script or workflow uses it; the sentence in `spec.md` is corrected |
| 3 no test of living code is lost | VERIFIED |
| 4 funding rate from a source the live servers reach | NOT VERIFIED then. VERIFIED at 14:38 UTC: the last version (625f64a) on a Vercel preview in the US gives every figure |
| 5 the VWAP names its period and does not depend on what is loaded | VERIFIED |
| 6 the 12 seconds are proven or recorded as not proven | VERIFIED: recorded as not proven |
| 7 drafts only | VERIFIED |

**Mistakes worth remembering**
- A field name is not its meaning. I read `interestRate` as "per payment", because most contracts
  published the same value. Only the rate that was paid could settle it.
- The computer restarted at 14:17 UTC and the scratch folder was gone. Every draft had been pushed, so
  nothing was lost there; the unpublished records had to be written again. Publish records earlier.
  Lost for good: the logs of two running measurements (when Yahoo settles a day, and on which day it
  counts an option's expiry; the second was finished and is recorded), and a kept copy of the Q-172 work
  (its branches are on GitHub). The scripts were recovered from the session's own log.

**Found in what was left of the first log: a rule on `main` is wrong at the edge (Q-255).** The weekly and
monthly chart takes a day as settled at Yahoo 18 hours after its last trade. The S&P 500 was settled
after 12.4 hours and BHP in Sydney after 15.7. Until 18 hours are over, the day's volume is counted
twice in the running week and month. Prices are not affected. To measure again: Monday, 28 December,
21:00 UTC, to Tuesday, 15:00 UTC.

**Not reviewed by anybody else yet:** the last commits on #324, #326, #327, #328 and #331 (625f64a, 2fca963,
2c9db27, 89c3677, 46f5e17). They answer the last check, are small, and pass all tests.

## 25 December, 16:50 UTC: the ten drafts are merged and live

The owner answered "All ten": #278 and #323 to #331. Merged in the tested order, each pinned to the tested
commit. `main` (3e93793d) has the same files as the combination that was tested before. All ten runs of the
GitHub checks on `main` passed.

**Measured on the live site, 16:56 UTC**

| What | Before | After |
|---|---|---|
| First backtest call after a deployment | 11 to 13 s | 3.2 s, sent after 18 other requests |
| Bitcoin funding rate and open interest | missing | there, from OKX |
| `/launcher.html` | 200 | 404 |
| Buttons EMA, VWAP, BB, Fib, All on the Bitcoin chart | only the colour changed | each shows its own lines |
| Errors in the server log | | only the missing `NEXTAUTH_SECRET`, as before |

**Q-254, draft #332: a refresh keeps the zoom.** Not part of the owner's answer, so not merged. The first
version was wrong in a way that my own tests did not show: it kept the position although the bars there were
gone, and the chart was almost empty. The independent review found it. My cases all kept the bars in view
inside the data; the question I had not asked was what happens when they leave it.

**Q-183 is closed without code.** The near-zero variance it warns about does not occur: the smallest one
in the stored prices is 0.46, the limit is 1e-20.

**New: Q-256.** One failed refresh takes the whole chart away on the stock and sector pages.

**17:22 UTC: #332 (Q-254) is merged too**, on the owner's word; live since 17:25 UTC. `main` is 38abe519, the same
files as the tested commit. Checked on the live Bitcoin page with 1-minute bars: zoomed to four hours, one automatic
refresh at 17:26:56, the view stayed. First backtest call after this deployment: 3.1 s.

**Next:** Q-256 (a failed refresh must not take the chart away); Q-255 needs the measurement of Monday night.

## 26 December: twelve fixes, as drafts

**Q-256, draft #334: a failed refresh keeps the chart.** Stock and sector pages share one chart panel now.
The first version still hid a failure: the refresh came from the copy the browser keeps for 30 seconds and
longer, so the notice came late and its time was false. My tests answer from a stub and could not show it; the
reviewer found it in a real browser. I then stopped the server under the built page: notice at the first
refresh, right minute, same chart (VERIFIED, on both pages). Vercel's CDN can still answer with a copy up to
90 s old; the time counts its age (measured by the reviewer; a failing server behind the CDN: NOT VERIFIED).

**Q-221, draft #333: `M&M.NS` and similar symbols open.** Of 567 symbols that Yahoo's search offered for 100
words, 13 were refused before: 5 of these shapes, and 8 index codes that stay refused. Over 1.2 million
generated inputs no name that was accepted before is refused or changed (VERIFIED by the reviewer).

**Q-257, draft #336: charts of 1 and 5 minutes were empty after days without trading.** Found while checking Q-256: SAP on
the live site, Saturday 01:35 UTC. The charts reached back from now, not from the newest bar. My first
version fixed the empty chart only. The reviewer moved the clock on: with the first trade after the weekend one
bar was left, as before. Every full 24 hours without a bar does not count now, so a weekend is as long as a night
(VERIFIED on 19 real series, replayed in steps of 10 minutes; a real opening: NOT VERIFIED, it is a Saturday).

**Q-222, draft #335: a login answered with a page is a failed login.** Reproduced with the real library: after such an
answer quotes, company figures and options of that server failed; charts need no login. Not seen in production.

**Q-258, draft #337: the last trade is the close of its bar.** Yahoo ends many minute and hour series with the last
trade. It was drawn as a bar of its own, and the change was measured from the bar it belongs to: Apple's 5m chart
said 0.00%. The chart also names day and time of the newest bar now. The simple rule (closer than one interval) would
have swallowed 75 real first bars of a session; Yahoo's list of the parts of the day tells them apart (VERIFIED on 67,214
real bars; one would be folded, gold at 18:00 UTC on a US half-day, a named gap). A US market in regular hours: NOT
VERIFIED, it is a Saturday.

**Q-259, draft #338: the crosshair marks one bar in all charts, at true values.** Found while checking Q-258. The charts
handed each other the pointer's height in pixels as a value. The first version was blocked by the reviewer: right for a
moving pointer, wrong for a scroll, a pinch and different zooms. The library sends no pointer event for those. Now
one chart has the pointer, and the marks are set again whenever the library moves one.

**Q-260, draft #339: prices keep their cents.** The list named two places in whole dollars. A search found four panels;
the worst was the scale of the max-pain gauge, "$5" at both ends for a $5 share. A lint rule finds all 13 old places and
names what it does not see. The reviewer found that the GEX panel beside the gauge then wrote the same price
differently, and that seven swapped values passed my tests: every fixture had used equal values. Both are closed.

**Q-261, draft #340: the hovered bar names its unit, and the box above the chart keeps its height.** The line said
"$101.50" and, for the bar under the pointer, "98.20", which means points there. On a phone it was cut off as well.
My first version passed all tests and my own look in the browser. The reviewer rested the mouse at the edge of the
box: it grew under the mouse, the hover ended, it shrank, about 60 times a second. Both lines stand in one place now
and each figure keeps the room of the longest one. A second review broke that as well, on a chart whose prices reach
zero; closed (VERIFIED: 0 px in 36 of 36 cases, and every width from 320 to 900 px on that chart).

**Q-262: the list of known problems was out of date.** An agent compared the 94 open rows of medium severity or
higher with the code on main, and I checked its evidence for the serious ones. 48 were fixed long ago, one of them
could never happen (tried in a browser), 17 are fixed in part, 10 wait for the owner, 19 are still true. The 101 low
rows are not checked yet.

**Q-263, draft #345: the options tab renews its figures.** From that list. The tab loaded once per visit: after three
hours it had sent one request and still said "delayed by approximately 15 minutes". A test on main demanded the old
line of code word for word, because two explanations described it. Two reviews broke my first two versions, a third one found one path left (closed), and most of
the faults had one source: our own cache rule let the CDN hand out expired copies, and the hook tried to recognise them,
in the end with the reader's clock. The third version removes that rule for this route (**a decision for the owner**:
0.4 instead of 0.1 seconds when no copy is there, and an error instead of an old copy when the vendor is down) and reads
the age that the cache states. VERIFIED: on the preview build a copy after 21 seconds and a new answer after 322, on
production under the old rule still the old copy after 310; twelve situations in a browser with the clock moved on.
During trading hours: NOT VERIFIED, it was a Saturday.

**Q-264, draft #341: the win-rate explanation no longer denies the figure beside it.** Also from that list.

**Q-265, draft #342: an explanation opens at the first tap.** Found while checking Q-264 on a phone's screen: nothing
opened. There was no test for this component, and with a mouse the text opens by pointing, so nobody saw it.
A real iPhone: NOT VERIFIED; the engine of Safari on a Mac: VERIFIED, 24 of 24 icons.

**Q-266, draft #343: headlines in the news tab have the width of a phone.** Found while giving the home page the
label for the kind of source: the label stood beside the headline and left it 48 px (VERIFIED with real articles).

**A duplicate, closed.** A chart test failed now and then on a busy computer, because its helper did not wait for the
bars. I fixed it as Q-267 (#344) and found while merging that #334 has the same two lines already.

**Q161-R2 is not done, on purpose.** Telling a screen reader about every stored copy would talk over the reader
every minute.

**The Bitcoin chart keeps its zoom (Q252-R3): already fixed by #332.** Checked in a real browser before writing code.

**The GitHub check `coverage` failed once on #258.** The cause was my own test from #332: it read the view
before the bars were in. Proven by delaying React by 4, 12 and 20 ms: the old test fails with the same
numbers, the new one passes. The fix is on #258, #334, #337, #338 and #339; until one of them is merged, `main` can fail the
same way now and then. It did on #337. Holding back every render by 12 and 40 ms showed no other test like it (830 pass).

**Q-246 checked on a real Saturday:** it holds. **The service worker** cannot be registered in the browser I
have here: INCONCLUSIVE, no action.

**Mistakes worth remembering**
- After the second failed version, look for what the faults share, not for the next special case. Here it was one word in a cache header.
- Before fixing something new, search the open drafts for the same fix (#344 repeated two lines of #334).
- What changes size under the pointer can flicker. Rest the pointer at its edge and sweep over the whole chart; one spot proves nothing.
- Two values that are shown side by side need different values in the test, or a swap passes.
- A page that states when something was loaded must not load it from the browser's stored copy.
- A fix for one moment (Saturday) has to be tried at the next one too (the first trade on Monday).
- A test must wait for what the reader sees (the bars), not for the box around it.
- A stand-in for a library must do what the library does where it matters. Mine ignored the view and the owner of a
  series, so seven faults passed. Read the library's code for "who else calls this" before writing the stand-in.
- Invented bars must look like the thin ones, not like the busy ones: no volume, one price, a day that ends after midnight.
- A guard that lists the folders to look at misses the next folder. It now looks everywhere except in named
  places.

## 26 December, 17:20 UTC: six drafts are merged and live

The owner answered "merge all six": #333 to #338. The six alone were tested together first (5,258 tests, types,
lint, build), then merged in order, each pinned to the tested commit. `main` (092d9454) has the same files as
the tested combination.

**Measured on the live site, before and after**

| What | Before | After |
|---|---|---|
| Prices for `M&M.NS` (#333) | refused, status 400 | 200, page with a chart |
| A refresh of the 5m chart that fails (#334) | the chart is gone, "Chart unavailable" | the bars stay, with "Refresh failed (HTTP 503)" |
| Company figures and options (#335, login) | work | work |
| SAP, 1m and 5m, on a day after a long closure (#336) | no chart | 1,008 and 205 bars |
| Day and time of the newest bar in the legend (#337) | missing | there |
| Pointer on Apple's chart (#338) | not measured again | the same day in all four charts, nothing left afterwards |

The smoke test passed. The server log has one error, the missing `NEXTAUTH_SECRET`, as before.

**Q-268, draft #346: sector pages and briefs fit a narrow phone.** The list said three pages; it was all eleven sector
pages, the list of briefs and some briefs. The card of a brief wrote "H:" for the 52-week high beside today's price.

**Q-269, not a draft yet: a check that no page is too wide.** The mistake was made three times. My first version
used the figures of the day; the reviewer showed that it says "ok" when the vendor is down or the names are short.
It is rebuilt with invented long figures.

## 26 December, 19:15 UTC: seven more drafts are merged and live

The owner answered "Merge all seven": #339, #340, #341, #342, #343, #345, #346. They were tested together first
(5,372 tests, types, lint, build), then merged in order, each pinned to the tested commit. `main` (30e50b7d) has the
same files as the tested combination.

**Measured on the live site, before and after**

| What | Before | After |
|---|---|---|
| High and low of the day in the Bitcoin header (#339) | whole dollars | with cents |
| Options tab at 375 px (#339) | 17 px too wide | fits |
| Bar under the pointer at 375 px (#340) | no unit, the box changes from 98 to 90 px | unit on every price, 98 px |
| Explanation of the win rate (#341) | "has not been measured" | points to the base rate |
| First tap on an explanation (#342) | nothing opens | opens, completely on the screen |
| News of a stock at 375 px (#343) | narrowest headline 46 px, page 37 px too wide | 309 px, fits |
| Kind of source on the home page (#343) | not named | named |
| Options tab (#345) | no time | "Fetched" with date and time |
| Technology sector, briefs, technology brief at 320 px (#346) | 55, 17 and 8 px too wide | fit |
| 52-week high on the card of a brief (#346) | "H:" | "52W High:" |

The cache no longer hands out old options figures (#345): asked again after 5 minutes and 11 seconds, the site loaded
new ones instead of sending the old copy. The smoke test passed. The server log has one error, the missing `NEXTAUTH_SECRET`, as before.

**Q-269, draft #347: a check that no page is wider than 320 px,** with invented long figures. An independent review is running.

**Q-270, draft #348: the sections of both Quant Labs are tabs** for screen readers and the arrow keys. On a phone the
box with the ticker keeps its width.

## 26 December, 20:55 UTC: both drafts are reviewed and repaired

**#348, sections of the Quant Lab as tabs.** The reviewer found a focus ring that was cut off, tests that missed planted
faults, and a stock page that is wider than a phone when the ticker is long. All three are repaired.

**#347, the width check.** The reviewer found that it called a page ok while a late panel was still loading, and that it
could wait for ever. Each case was run against the old and the new version:

| Case | Old | New |
|---|---|---|
| A panel arrives late and is too wide | ok | fails |
| A spinner that never ends | ok | fails |
| The page asks a question | waits for ever | fails after 20 s |
| The tabs are gone | ok | fails and names them |
| Aborted halfway | app and browser keep running | nothing left |

My own repair had a fault too: the long ticker I chose has a hyphen, where the line breaks, so a page that is 88 px too
wide still passed. I noticed because the check said ok on `main`, where the page had been measured as too wide. The
example has no hyphen now, and the check fails on `main` and passes with #348.

5,396 tests, types, lint and build pass; 26 of 27 planted faults are noticed, and the other one changes no width.

## 26 December, 21:29 UTC: the width check was reviewed a second time

Most of the check was rewritten after its first review, so a new reviewer looked at the result. No false alarm in seven
runs, but five more weaknesses. All are repaired in #347, and each case was run before and after:

| Case | Before | After |
|---|---|---|
| The app or the browser freezes | waits for ever | fails within 90 s, nothing left |
| A page is empty, or a tab does not open | ok | fails |
| A page opens an unknown live stream | ok | fails |
| Bold figures of 340 px, on a computer with Arial | ok | fails |
| Ctrl-C through npm | a folder stays | nothing left |

5,397 tests, types and lint pass; 29 of 30 planted faults are noticed, and the other one changes no width.

**Found on the way (Q-271, not started):** the style for figures points to a font that is never set. All 253 uses show the
normal font, so figures under each other do not line up. Repairing it changes how every page looks: the owner decides.

## 26 December, 23:15 UTC: why the value per share is so often below the price (Q-191), and two new drafts

**The answer to Q-191, measured on 45 companies.** 24 of 32 values are below the price, and the median is about half of it.
Every company gets the same multiple of its cash flow (17.56), and the cash flow Yahoo reports is usually too low: the one
of the statement is 1.30 times as large at the median. With inputs of each company the median gap shrinks from 1.91 to 1.22
times, but the companies stay just as far apart, so most single gaps remain unexplained. What to change is a decision for
the owner (Q-083).

**#349, the value per share counts all classes of shares (Q-273).** Found while measuring the above: the value of the whole
company was divided by the shares of the quoted class. On 134 securities 37 values are lower now, 33 of them by more than
10%, and none is higher. It took three versions:

| Version | What the review found |
|---|---|
| Yahoo's count of all shares | wrong at times: KLBN11.SA would have become 5.8 times too low |
| Only if a second figure confirms it, else no value | without the value, one analyst target moved KLBN4.SA to the buy side |
| Else no value, no band and no label | not reviewed again; 8 of 8 planted faults noticed, no label moves to the buy side |

10 securities lose their value. For about six of them it would have been right; no field tells them apart.

**#350, tabs and keyboard (Q-272).** The stock, sector and Bitcoin pages use one row of tabs. The review found no
regression, but a bug that was there before: a crash of one tab of the Bitcoin page stayed over the other. Repaired, and
checked with the reviewer's own case: 0 of 28 drawing areas before, 28 after.

**All four open drafts together** (#348, #350, #349, #347), merged in a throwaway copy: no conflict; 5,424 tests, types, lint and
build pass; the width check finds none of 33 views too wide.

**State of the backlog:** 52 rows were still marked as in progress although their work is in `main`; they are done now.

## 27 December, 01:00 UTC: the Valuation tab says what it assumes (Q-274, draft #351)

**Why:** every company gets the same multiple of its cash flow, and the page did not say so. A paragraph now gives the growth,
the years, the multiple and what one point of the rate changes, computed from the settings used. The review found the first
wording too neutral: the settings largely decide on which side of the price the value lies. The text says that now.

**Found on the way, by looking at a picture of the page:** on a narrow phone the value per share itself was cut off, 62 px at
320 px and one digit at 375 px. The width check does not see text that a box cuts off, and says so in its first lines. A scan
of 159 views found one more place, a label that nobody can see. The table is repaired in the same draft; teaching the
check is Q-275, after #347.

## 27 December, 03:15 UTC: the width check sees text that a box cuts off (Q-275, draft #352)

**Why:** the check said ok while a phone did not show the value per share. Two reasons: it looked only at the width of the
page, and it never opened the tabs inside a tab. The second one came out only because a build with the old table was tried.

**Found on the way:** the marker of max pain was missing or at the wrong price for 9 of 40 expiries of ten securities on the
live site. The scale of the bar now reaches as far as max pain lies.

**The review** reproduced gaps of the first version, among them the hints of input fields: two on the site were cut off.
They are repaired. The rule is tried on a sample of 28 texts before the pages; 24 planted faults, each noticed by it.

**Open:** the sample proves the rule and not that a view uses it (Q275-R5). The repaired version was not reviewed again.

**The first run on GitHub failed, and it was a false alarm of the rule.** CI uses Chrome 159, which does not count the padding of a
field in `clientWidth`; the older Chrome 153 used here does. The installed Chrome showed the same two lines as GitHub.
Repaired, and tried in both versions. From now on the check is run in the installed Chrome before a push.

## 27 December, 05:30 UTC: two faults seen in pictures of the live site (Q-276, draft #354; Q-277, draft #353)

**Why:** the last two real faults had been seen in pictures and not found by a check. So twelve pages were looked at in pictures
of a phone, 390 px wide.

**Q-276, 200-day board:** the marks under the bars stood at equal distances although they say 10, 20 and 35 %, so a bar did not
end at its own figure. Every bar had at least 6 px. On a phone each row had columns of its own.

**Q-277, phone tables:** the minus sign of all four losses under Stress scenarios stood on a line of its own above the amount.
The commodity table ended exactly at the price, with the change of the day out of sight. A scan of 12 pages found no other
sign apart from its number.

**The review** said "merge with changes" for the first and "merge" for the second. It confirmed what the user sees, and planted
faults that the tests did not notice. Lesson: plant one fault for each sentence of the pull request, not only for the lines
that changed. Its findings are repaired; the repaired versions were measured again and not reviewed again.

**Proof:** 5,379 and 5,375 tests, 23 and 14 planted faults noticed, a trial merge of all eight drafts without conflict, 45 views
of the width check with 0 failed.

**Open:** Q-278 (smaller faults seen in the same pictures; a rule for signs in the width check, after #352).

## 27 December, 06:50 UTC: the other faults of the pictures, and a rule for signs (Q-278, draft #355)

**Why:** the pictures of 27 December showed more than two faults. The rest is repaired here: the time frames of a sector beside
its tabs, the longest bars of the GEX chart and the last pivots out of sight, logo boxes that gave way to the text beside them,
the change of a commodity at 320 px, a row of the 200-day board that claimed to be open.

**The rule:** the width check fails when a sign stands on another line than its number. On a build with the scenario page as it
was before Q-277 it names the losses of that page and nothing else.

**The review** said "merge with changes". The first version of the rule missed most of the torn signs it tried. My sample page had
only the two forms I had thought of. Lesson: try a new rule on every form of the thing it looks for, before the review does.
It also found that a test accepted negative bars on the wrong side of the axis. All of that is repaired, not reviewed again.

**Choice:** a figure is written into a bar of the GEX chart only where it fits. Some short bars have no figure any more; before,
it stood over the strike and neither could be read.

**Proof:** 5,459 tests; 36 faults planted in the pages and 17 in the rule, each noticed; 45 views of the width check with 0
failed; the GEX chart and the pivots measured at eight widths.

**Order:** the branch contains the eight drafts #347 to #354, so it goes last.

## 27 December, 08:45 UTC: prices written by hand (Q-279, draft #356)

**Why:** three open findings of low weight that touch no waiting decision. One of them, a missing comma in the trade log, had a
common cause: 22 places wrote "$" themselves instead of using the shared formatter. Some printed "$—" for a missing price.

**What:** all 22 use the formatter, and lint refuses the next one. Buttons that open a part of the page name it only while it is
there. The script that fetches the workflow linter is taken from the commit of its version.

**The review** said "merge with changes" and found no wrong price on screen. Two of the new tests promised more than they
checked: the one for downloads looked at the name of a variable and not at its value, and "not '$—'" also accepts "$0.00".
Lesson: a test for a missing value states what is shown, not only what is not shown.

**Proof:** 5,469 tests, 30 planted faults noticed, 45 views of the width check with 0 failed.

**Usage:** 91 % of the week at the start. What is left is kept for merging and for the checks of Sunday and Monday.

## 27 December, 15:55 UTC: the ten drafts #347 to #356 are merged and live

**Decision of the owner, 15:32 UTC:** "Merge all ten". Merged in the order #348, #350, #347, #349, #351, #352, #354, #353, #355, #356.
`main` is 451694d5, and its files are the ones that were tested as #356 (same tree, fbe535d4).

**One stop:** GitHub refused #355 with "the merge commit cannot be cleanly created", although git merges it without a conflict.
`main` and the branch had three equally recent common ancestors (#352, #354 and #353, each merged by itself), and GitHub does not
merge that. `main` was merged into the branches of #355 and #356; no file changed, and all checks ran again.
Next time a draft that contains several others takes in `main` before its turn.

**Checks on `main`:** green for all ten merges. The check "workflows" of #356 was red once: the server of GitHub answered 503
to all three tries within 25 seconds. So the three tries from #347 help with one bad answer, not with a longer disturbance (Q279-N2).

**Measured on the live site, Chrome 159, before and after the last deployment:**

- Eleven pages at 320 px: none too wide, no text cut off, no page error.
- Buttons that name a part which is not on the page: on all eleven pages before, on none after.
- Rows of tabs on the stock, sector and Bitcoin pages and in the Quant Lab: arrow key and Home move and open them.
- Prices of four digits and more have their comma in the list of trades (203) and in the options of AZO (40); no "$—".
- Value per share: META has one; CHTR and QSR have none, no share count and no label, as #349 says.
- Smoke test passed. The one runtime error is the known one about `NEXTAUTH_SECRET` (first seen in September).

**Not verified:** the pages in Safari on the live site; the opening of a US session with these versions (Monday).

## 27 December, 22:00 UTC: the weekly mutation run ran out of time (Q-280)

Four of five parts passed. `quant-indicators` was stopped at its limit of 330 minutes, with 639 of 769 mutants done; the week
before it took 147 minutes. It did not hang. For 694 mutants it runs every test that touches the file, and this program raised
the number of those tests from 917 to 2,020 in a week. So there is no score for this file this week: it did not fall, it is unknown.
The run tested 30e50b7d, `main` before the ten merges of the same day.

## 28 December, 15:50 UTC: the data refresh works again, and the checks in US trading hours

**Data refresh (Q-181):** succeeded at 01:55 UTC, the first time after three failures. CAT is up to date again, and the backtest leaves no share out any more.

**Measured on the live site between 15:41 and 15:47 UTC, with the US market open:**

- Q-257, Q-258: the 1- and 5-minute charts of AAPL, SPY and NVDA show 23, 24 and 28 December; the holiday does not count. The last
  trade is part of its bar on 5m, 15m and 1H. On 1m it stands alone while Yahoo has no row for the minute, as intended.
- Daily charts go from 24 to 28 December; the running week starts with the 28th.
- The newest price of six time frames, asked in the same moment, differs by at most 0.01 %.
- The legend at 375 px reads "Dec 28, 15:40 UTC vs 15:35 UTC"; the price in the header is live.
- Q-263: the options tab, left open, asked again after five minutes and got new figures with a new time.

**Not verified:** the very first trades after 14:30 UTC. The computer was asleep then.

**Next, as planned then:** Q-280, Q-258 and Q-255. See 31 December.

## 31 December 2026

| Change | What was wrong | Draft | State |
|---|---|---|---|
| Q-255 | A closed day could show a price that Yahoo still corrects | #360 | checks green |
| Q-281 | A sector test failed in the first five minutes of every US session | #358 | checks green |
| Q-282 | Pull requests went red when the server of the workflow linter was down | #359 | checks green |
| Q-283 | 29 of 45 views at 320 px kept some people out | #361 | reviewed, stronger check, green |
| Q-225 | High and low of a day did not reach its own close | #362 | reviewed, green; one criterion on Sunday 23:00 UTC |
| Q-286 | Ten tests passed without checking anything; tests ran another signal than production | #363 | green, review running |
| Q-287 | The weekly data went live without a test | #364 | green, review running |
| Q-288 | GitHub tested on Node 20, the site runs on 24 | #365 | green on Node 24 |
| Q-280 | The weekly mutation run did not finish | not yet a draft | measuring |

**Decisions and why**

- Q-225: a day's range is widened after every value is final. The first version did it before Yahoo's close was replaced, and 209 of
  311 candles came out too wide. The review found it; the live comparison now also asks "no wider than needed".
- Q-283: axe reports what it cannot decide in a second list. The first version did not read it: 5,645 of 9,976 texts.
- Q-280: one test that failed for every fault had made the run fast and its score high (90.63). The honest score was 74.26.
  A fault nobody notices costs about 35 s, one that is noticed 2 to 3 s. So better tests are also the way to a shorter run.
- Q-288: the version stands in `package.json`, because Vercel and GitHub both read it there.

**Not verified:** the evening trade of a future (Q-225); the scheduled jobs on Node 24 (they run on Sunday, if merged).

**Next:** the drafts wait for the owner. Then Q-205, the rest of Q-216 (one Yahoo client first), Q-227 with the market open.

## 1 January 2027

| Change | What was wrong | Draft | State |
|---|---|---|---|
| Q-205 | Shares outside the Americas had no beta to SPY | #369 | quant review: approve with changes, all applied |
| Q-227 | The option volatility was Yahoo's figure, not that of the quotes | #366 | reviewed |
| Q-280 | The weekly mutation run did not finish | #367 | measured on GitHub: the longest part takes a third of the limit |
| Q-286 | Tests that checked nothing, or less than their name says | #363 | repaired after three reviews |
| Q-287 | The weekly data went live without a test | #364 | repaired after four reviews |
| Q-289 | The option Greeks were only tested at one year | #368 | reviewed, repaired |
| Q-291 | Monthly candles of currency pairs closed at the wrong price | #370 | two reviews: three gaps, all closed |
| Q-292 | The long-term chart of a future lacked one month in seven | #371 | data review: two gaps, both closed |

**Decisions and why**

- Q-287: a test that reads the newest prices now gates the newest prices. So no test may depend on what the market does next.
  Measured with invented futures: seven of up to one year showed two such tests, the review two more, one of which only four futures
  of three years can show. All four use a fixed part of the data now.
- Q-287: whatever goes wrong with one instrument, only that one waits. What shows only beside the others (a missing session, a bar on
  a holiday, a halt) is looked for after all are planned and before anything is written. If more wait than can be
  saved, nothing is saved: the few left would have too few others to be compared with.
- Q-291: a month of a currency closes at the open of the next month, or at the last price if there has been no trade since. Judged by
  the last hourly price of 598 months of 26 pairs: 17 basis points off before, 4 after. A limit of 5% keeps Yahoo's own wrong prices out.
- Q-286: the look-ahead test states a property: whatever comes after a day, everything up to it stays as it was. The single
  cases before it had missed four faults that the reviewer planted.
- Q-292: months of a future are built from daily rows in a function of their own, so that no line changes that another draft changes.
- All fourteen drafts, #358 to #371, were merged on a throwaway branch: types, lint, tests, the build and 45 page views pass. Two pairs did not fit together although each draft was green alone. Both are repaired; the drafts merge in any order.
- The mutation run on all drafts together found what no test run had: the new look-ahead test of #363 took too long there, and that part
  of the weekly run would have ended without a score. It takes 0.4 instead of 6 seconds now. The run on the merged state:

| Part | Before | Merged | Why |
|---|---|---|---|
| options | 78.91 | 83.55 | the Greeks are tested as slopes of the price (#368) |
| rest of lib/quant | 82.05 | 83.05 | |
| technicals, multiTimeframe | 79.12 | 76.51 | backtests on the research signal noticed faults by accident; a direct test, added after this run, brings back more than was lost |
| indicators | 96.09 | 90.64 | the old score was false: one slow Sharpe test ran into its time limit for 42 faults it cannot see |
| lib/backtest | 71.26 | 72.54 | |

- **Merged on 1 January 2027, 10:47 to 10:49 UTC, on the owner's word: #358 to #371.** `main` is then file for file the state that was tested. The live
  site was checked after the deployment: gold shows 317 months, EUR/USD's November closes like its daily chart, SAP has a beta with its
  standard error, 14 pages open without an error. A last independent review found nothing that should stop the merge.

**Not verified:** the refresh job itself on GitHub in its new form; the evening trade of a future (Q-225, Sunday 23:00 UTC).

- #280 (the weekly data lands only after CI passes) was merged with `main` the same day. It asks the owner for one decision: with it, new
  data also waits for `benchmark`, which #364 avoids on purpose.

**Next:** watch the mutation run (Sunday 3 January, 08:00 UTC) and the data refresh (22:00 UTC), both in their new form.

## 1 January 2027, afternoon: option quotes, the equity chart, and a bug hunt on the live site

An agent used the live site like a visitor and found 12 faults, four of them serious. Ten are repaired.

| Draft | What changes |
|---|---|
| #372 Q-290 | a "~" before an implied volatility whose bids and asks leave room for a figure a tenth lower |
| #373 Q-294 | the eight curves of /backtest are each named once, with years on the axis |
| #374 Q-295 | the watchlist keeps every star, across buttons and tabs |
| #375 Q-299 | a chart survives an answer of Yahoo with a field missing; the Euro Stoxx 50 had none on the live site |
| #376 Q-298 | 24-hour figures, the latest session, a hand-picked list and fetched news say what they are; Bitcoin has a price without the socket |
| #377 Q-296 | the search box opens the right page, works from the keyboard, and is on phones |

**Decisions**
- Q-299: all charts come through one checked reader now (step 2 of Q-185). This morning that step looked useless, because the library's
  strict check lost no chart from here. On the live server in Singapore it lost one. The log of the live site said so in one line.
- Q-299: "No data found" stays a failure for every page but the chart itself, so that no page stores a failed load as an empty answer.
- Q-296: Enter waits for the answer of the search. Guessing from the spelling opened dead pages ("3M", "COCA-COLA", "APPLE"). All 41
  symbols tried are listed by the search, so the wait of 0.1 to 0.7 seconds costs no right page.
- Q-297 is measured before it is repaired: only ^VIX of 81 symbols read 0.00% after a day of about +5%, and only a holiday has been seen.

**Evidence:** the six drafts merged on a throwaway commit pass types, lint, 5,778 tests, the build, the workflow linter and 45 page views.
An independent review of #373 to #376 found one serious fault, two medium ones and some small ones in the first versions. Those are repaired, or listed as open in the ledger.

**Not verified:** the Euro Stoxx 50 on the live server (only after a merge).

**Next:** the log of ^VIX over the weekend and on Monday, then Q-297. Monday after 15:00 UTC: Q-293 (dividend yields of option-income funds).

## 1 January 2027, evening: old findings closed, a second bug hunt, three more drafts

- 180 old open findings compared with the code on main: 24 closed with their evidence, 150 still true.
- #377 after its review: Enter opens only the symbol that was typed. Anything else is marked first. The first version opened a fund that
  bets against an index for "SQ".

| Draft | What changes |
|---|---|
| #378 Q-300 | no value per share from an impossible cash flow (Equinor, General Motors and 12 others) |
| #379 Q-301 | the 52-week range and MACD are what their names say |
| #380 Q-302 | six labels are true of the figure beside them |

**Decisions**
- Q-300: refuse, not replace. Yahoo's statements are empty in the answer we use, and the figures of the last twelve months have faults of
  their own. Which cash flow to use stays the owner's question (Q-191); the measurements stand there.
- Q-301: the range by date, not by 252 sessions, because coins trade every day.
- "Fair mid" is the price itself for most companies (HUNT-13). Not repaired again: #283 does it and waits for the owner.
- Draft #381 (Q-303): every page but the home page and the desk has its own title.
- A second review of #377 showed that a quick double Enter still opened the other security. The mark alone was no protection: now half a
  second must pass, and the box says what the next Enter opens.
- The tool that plants faults had used an old copy of the code for 9 of 12 faults, without a word. It stops now when it cannot make a
  new copy.
- All ten drafts #372 to #381 merged on a throwaway commit: 5,850 tests, the build and 45 page views pass. Waiting for the owner.
- Draft #382 (Q-304): index, bond and rate futures show points. The list of codes lies in `lib/format.ts`, beside the rule for decimals, so
  that it does not collide with #375.
- Third bug hunt: two agents recomputed the risk, option and chart figures, two others repeated each finding in their own way. 20 findings,
  none refuted, three of them HIGH. They are HUNT3-1 to HUNT3-20, in the packages Q-305 to Q-308, Q-293 and Q-152.
- Draft #383 (Q-305): option figures belong to the latest session.
- For Q-306, measured on 38 instruments: Yahoo states a dividend in the unit of the price, also for pence, cents and agorot, and its day
  always has a bar. `adjclose` takes off only a hundredth there, so it cannot be used.
- Draft #384 (Q-306): the risk figures count dividends and payouts, and a coin's year has 365 days. All drafts from #372 on merge in this
  order without conflict: 377 374 375 376 373 372 378 379 380 381 382 383 384.
- The thirteen drafts #372 to #384 merged together pass every check (5,918 tests, 45 page views).
- Draft #385 (Q-307): labels that say what their figure is. The chart findings HUNT3-16 and -18 moved to Q-308.
- An independent agent reviewed #382 to #384: nothing serious. It recomputed the figures in Python from raw data and agreed. Its remarks
  (Q304-R1, Q305-R1, -R2, Q306-R1, -R2, and sentences of the three descriptions) are repaired in the drafts; Q305-R3 waits for a trading day.
- The fourteen drafts #372 to #385 merged together pass every check.
- 1 January, evening: the owner approved #372 to #385. They went in with ONE merge, #386, whose tree is the tested one. Checked on the
  live site: 17 pages without an error, and the figures changed as the drafts say.
- Why so much looked red: each of our merges one after the other cancelled the build of the one before (27 of 40 commits on `main`). From
  now on approved drafts go in together. Draft #387 (Q-309) writes that down and repairs the rest: unknown symbols logged as server
  errors, a test run that failed after every test had passed, and `npm run check` for all checks at once.
- Month end measured again on 2 January (Q-284): of 18 instruments only the coins end a day early. Q-308 repairs that.
- 2 January: two independent agents checked the chart draft #388, the live #385 and #387. The most serious point was ours: the chart draft
  promised averages that do not depend on the range, and the 200-day one still did. Its test had used a simple average, the chart draws an
  exponential one. Measured against 20 years of bars, 1,000 older bars are enough (0.02%), 250 are not (up to 7%).
  A second check of the repairs found two more of ours: for a security that fell to a small part of its price (UVIX) 1,000 bars are not
  enough either, so all charts of one interval now begin at the same bar; and a share without trades for a year showed old hours.
  Lesson: make two things equal by construction, and do not argue that they are close. All points are repaired
  in #387, #388 and #389; Q307-R3 is left for the desk redesign of the owner.
- 2 January: draft #390 (Q-311). The Quant Lab shows what was paid out in 12 months, not Yahoo's yield, which was 0.5% for SPYI where
  12.6% had been paid. An independent agent refuted the first version: Toyota had "none known", because the list of Yahoo ended in 2025,
  and the label "12 months" was not true for 20 of 591 payers. A second agent found that the days are
  ex-dividend days and not days of payment. The page now names these days, and the gap.
- 2 January: draft #391 (Q-220). Requests to Yahoo wait in our own queue, and the limit of 10 s counts from the moment of asking. Two
  repairs were simulated with the real library: this one, and ending a request when its caller gives up. Both bring the failed price
  requests from 10 of 24 to 0; the second gains one second more and touches the shared retry helper, so the first was taken.
  The review found that /briefs sent 88 calls at once: its prices are one request now (25 in place of 90, the same content).
- 2 January: the owner approved #387 to #391. They went in with one merge, #392, the commit that had passed all checks together
  (6,095 tests, 45 page views), and were checked on the live site.
- 2 January: draft #393 (Q-312), found in the check of the live site after #392. The newest minute of four of eight futures held the
  volume of the whole day. The first rule asked for more than the sum of the day; on the live answers that was met by only 0.07 to 0.21%,
  so the limit is half the sum. For shares it would hide true closing auctions, so it is for the minutes of futures only.
- 2 January, after the reset at 08:20 UTC: an independent review of #393 found a case that the rule missed on the live site (cocoa), and
  that the 24 hours before are the wrong measure during a session. Repaired: own session, newest bar with a volume, 3m included.
- Draft #395 (Q-313): the briefs say what the fund paid out in a year. Yahoo's yield was the year to September over the price of 30
  November, for all 11 funds to the last digit. The chart request replaces the one for the statistics, so the number of requests stays.
- Draft #394 (Q-216): version 4 of the Yahoo library. Method: record Yahoo's answers once, give the same bytes to both versions.
- New: Q-314 (US futures without a day change while closed; measured over the weekend first) and Q-315 (tab icon, owner decision).
- 2 January: the owner approved #393, #394 and #395. Merged one after the other; the code on main equals the copy that had passed all
  checks together (6,113 tests, 45 page views), apart from one comment. Checked on the live site: the futures, the 11 briefs, 11 pages.
