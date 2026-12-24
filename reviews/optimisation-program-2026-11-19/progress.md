# Progress: optimisation programme

Where the work stands, why, and what comes next. Goal and limits are in `spec.md`; details of
every task are in `workspace/IMPROVEMENT_BACKLOG.json`. Newest entry first.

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
