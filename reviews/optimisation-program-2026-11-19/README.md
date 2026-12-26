# Optimisation program — 2026-11-19

The user asked for the whole interface and the quant/risk algorithms to be optimised, with specialist agents and a
coordinating manager. "Better" here means the PRIME DIRECTIVE's sense: more correct, better calibrated, more honest
about uncertainty and missing data, and easier to use. It does not mean higher backtest numbers.

**Models.** The user asked for Fable 5.2 for the thinking and Opus 5.5 for execution. Fable 5.2 returned "requires
usage credits" on this Pro plan (extra usage disabled), so every specialist ran on Opus 5.5.

**Base.** Diagnosis read HEAD `a63199e` (`codex/desk-redesign` = main@ed725ef + Q-158). Fixture-based numbers are
four weekly data refreshes behind `origin/main` `91285d9`. Implementation branches cut from `origin/main`.

## Diagnosis reports (this folder)

| File | Specialist | Headline |
|---|---|---|
| `diag-quant-validity.md` | quant-validator | No look-ahead in engine or label pipeline; DSR/PBO/n_eff maths sound. Research Score scores missing inputs as 50; win rate judged vs 50% when the engine-horizon base rate is ~58.7%; Conf% colour encodes the action; PBO measures a different rule family; equity curves summed by position not date. |
| `diag-portfolio-risk.md` | risk-portfolio | VaR/stress/diversification are test-only; the two live risk pages compute from hand-typed constants. Kupiec cannot reject at x = N; VaR backtest "passes" without running; 99% VaR is one observation below n = 100; DR misaligned (2.11 vs true 1); stress returns 0% loss with no data. |
| `diag-derivatives.md` | derivatives (general-purpose) | T runs to 00:00 UTC not 16:00 ET (gamma ×1.8–2.6 day before expiry; expiring chain dropped); GEX "flip" is not a zero-gamma level; flow BULLISH/BEARISH miscoded; IV=0 → Greeks 0; P/C 99 and Vol/OI 9999 sentinels render; tooltips instruct trades. BSM Greeks, parity and max-pain maths verified sound. |
| `diag-ux-audit.md` | frontend-engineer | Per-page scorecard; freshness badge says "Live" on hour-old artifacts and hides age when it alarms; /backtest all-or-nothing on 696 KB; double minus; BTC LIVE pill from the wrong socket; chart legend covers the chart on phones; Q-160 desk assessment. |
| `render-notes.md` | manager | Rendered pass at 1440 and 375 px; no page-level horizontal overflow on 8 pages; production /api/backtest 14.3 s miss / 1.2 s hit. |
| `diag-execution-realism.md` | execution-realism | Fills, costs, dividends sound. 96.6% of capital idle (3.44% average exposure) and undisclosed, so drawdown, MAR and "Excess vs B&H −116pp" describe cash; Q-143 design: excess Sharpe on invested capital moves −7.48 → +1.05 vs basket 0.97 (z ≈ 0.26) and must ship with the comparator; 16 curves one session off by array alignment; the 25% breaker cannot fire. |

Subagents in this harness cannot write report files; the manager transcribed the risk and derivatives reports from
their final messages. `evidence/` holds the specialists' seeded demonstration scripts and captured output.

## Work packages

Each package is one backlog row, one branch from `origin/main`, one implementer, and red-team review before it is
called done. File sets are disjoint across packages that may run at the same time. "Blocked" means the package would
edit a file an open PR also edits, or needs an owner decision.

| Row | Package | Sources | Blocked by |
|---|---|---|---|
| Q-161 | UI data-state primitives: freshness artifact mode + visible age, signed-percent formatter, accessible Tabs/SortableTh | UX-1, UX-6, UX-9 | — |
| Q-162 | Quant Lab fails closed: Research Score without imputed 50s; no 0.22 default volatility under the valuation bands | QV-1, DV-10b | — |
| Q-163 | Portfolio risk maths fails closed: Kupiec/VaR backtest, VaR minimums, date-joined diversification and stress | RP-5..RP-8 | — |
| Q-164 | Glossary tells definitions, not trades: rewrite instruction/prediction copy; trade-instruction wording guard | DV-5, QV-2 copy, DV-1/DV-3 copy | — (hunk-check #251 before merge) |
| Q-165 | Options interpretation: zero-gamma level, no flow side on unsupportable data, no rendered sentinels | DV-1, DV-3, DV-4 | Q-164 for tooltip copy |
| Q-166 | Options maths and rate provenance: 16:00 ET expiry, local IV, nullable Greeks, per-expiry fetch, `{rate, source, asOf}` | DV-2, DV-4, DV-6, DV-8, DV-9, DV-10a, RP-9 | PR #253 (`lib/options/chain.ts`) |
| Q-167 | Backtest engine honesty: engine-horizon base rate, exposure profile, date-aligned aggregation, then the Q-143 excess-Sharpe construction with its comparator | QV-2 data, QV-5, EX-1, EX-2, EX-4, EX-3/Q-143 | Q-143 headline: **owner decision** (publish beside comparator, or 'indistinguishable' only) |
| Q-168 | /backtest surface: progressive render, KPI hierarchy and intervals, double minus, Conf% colour/sort, accessible sort | UX-2, UX-6, UX-7, QV-4, UX-9 | Q-161, Q-167; Size column → Q-083 |
| Q-169 | Quote boards show vendor time and session state; no private polling loops (/heatmap, /commodities) | UX-5 | Q-161; /ma-deviation half after PR #249 |
| Q-170 | Chart legend off the canvas on phones; remove dead marker chips; drop internal jargon | UX-8, UX-10 (stock) | — |
| Q-171 | Sector page leads with data; DashboardGuide collapsed on SSR; no predictive tooltip claims | UX-13, UX-10 (sector) | — |
| Q-172 | PBO says what rule it measures; rebuild on the production rule with purge/embargo | QV-3 | — |
| Q-173 | Live risk surfaces tell the truth (/risk/scenarios, /portfolio card, nav hints, nested `<main>`) | RP-1..RP-4, UX-4, UX-14 | **Owner decision** (refuse vs label); `SiteNav.tsx` in PR #254 |
| Q-174 | BTC funding shown against its 0.01% baseline, no directional labels | DV-7 | PR #249 (`BtcQuantLab.tsx`, `btc-indicators.ts`) |

Not filed as new rows: UX-3 (BTC LIVE pill / vendor time) is to be re-checked against PR #253, which reworked
`useBtcPriceWs`; Q-160 desk items stay with Q-160; Q-158 items fold into PR #254; QV-6 (enhanced path, LATENT, LOW)
is noted in `diag-quant-validity.md` only.

## Owner decisions collected

See each report's last section. The ones that gate packages: refuse vs label for `/risk/scenarios` and the
`/portfolio` strategy card (Q-173); whether a 0–100 Research Score belongs on a retail page and whether "—" for most
ETFs is acceptable (Q-162 ships the I2 fix regardless); the "Size" column and "BUY only" filter on live signals
(Q-083); flow side labels and funding labels (Q-083); European-model approximation vs an American pricer (Q-166).

## Owner decisions — answered 2026-11-19 (user, in chat)

| Question | Decision | Effect |
|---|---|---|
| `/risk/scenarios` and the `/portfolio` strategy card | **Label as hypothetical** | Q-173 proceeds on the LABEL option: ILLUSTRATIVE badge, a source per shock, vol shocks in vol points, dollar delta per underlying instead of per-row Δ/Vega, `—` when nav ≤ 0; the portfolio card shows only the out-of-sample block with n and trial count, never an in-sample "best". |
| Q-143 corrected Sharpe | **Show beside the comparator** | Q-167 stage 2 proceeds: excess Sharpe on invested capital always paired with the basket Sharpe, the difference and its SE, and average exposure; baseline §1e/§2b migration notes required. |
| Research Score | **Keep, "—" when sparse** | Q-162 ships the fail-closed score with the observed share and "heuristic weights, not backtested". |
| Publication | **Push verified packages as draft PRs; never merge** | After red-team and local gates, a package branch is pushed and opened as a draft PR so CI and Vercel run. Merging deploys to production and is not authorised. |

Still open (not asked): the "Size" column and "BUY only" filter on live signals, flow side labels and funding labels
(all Q-083) — packages take the conservative direction (remove directional labels; leave sizing for the owner).

