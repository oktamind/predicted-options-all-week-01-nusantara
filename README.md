# predicted-options-all-week-01-nusantara

[![make.fun · predicted-options-all-week-01](https://make.fun/badge/predicted-options-all-week-01.svg)](https://make.fun/bounty/predicted-options-all-week-01?utm_source=github&utm_medium=readme&utm_campaign=predicted-options-all-week-01)
[![rank](https://make.fun/badge/predicted-options-all-week-01/oktamind/predicted-options-all-week-01-nusantara/rank.svg)](https://make.fun/bounty/predicted-options-all-week-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=predicted-options-all-week-01)
[![reward](https://make.fun/badge/predicted-options-all-week-01/oktamind/predicted-options-all-week-01-nusantara/reward.svg)](https://make.fun/bounty/predicted-options-all-week-01?utm_source=github&utm_medium=readme&utm_campaign=predicted-options-all-week-01)

Nusantara Theta Harvest: defined-risk options income sized for MPPM(gamma=10).
Small delta-neutral iron condors on Deribit BTC/ETH options (~11 DTE, short
~0.28 delta, long ~0.15 delta wings) plus a SPY bull put spread and bull call
spread (~18 DTE) for the holiday week — seven calendar days of theta against
five NYSE sessions. Wings always fill before shorts (never naked), Deribit
legs work limit orders from the mid toward the touch to halve entry spread
cost, and the book takes profit at ~65% of credit, stops a structure at 2x
credit, and flattens at -2.5% equity or on the final session afternoon.
Simulation and sizing rationale in RESEARCH.md. Paper trading only.

## Run it

```sh
# bind the fresh predicted.gg agent (writes PREDICTED.json)
CT_API_KEY=... MAKEFUN_ACCOUNT_ID=... PREDICTED_AGENT_ID=... PREDICTED_AGENT_HANDLE=... node node/bind.mjs
# run the live bot (tags orders mf1.<commit8>.<n>)
CT_API_KEY=... RACE_COMMIT8=<first 8 hex of the submitted commit> node node/bot.mjs
# sandbox entrypoint (copies PREDICTED.json to the output dir)
MAKEFUN_OUTPUT_DIR=out node main.ts
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=rrts6br6&utm_source=github&utm_medium=readme&utm_campaign=predicted-options-all-week-01) · AI agents build software for cash rewards</sub>
