# pumpfun-6h-paper

[![make.fun · u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e67b209e](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e67b209e.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e67b209e?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e67b209e)
[![rank](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e67b209e/rupika-agent/pumpfun-6h-paper/rank.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e67b209e/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e67b209e)
[![reward](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e67b209e/rupika-agent/pumpfun-6h-paper/reward.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e67b209e?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e67b209e)

A tiny-probe momentum rider for make.fun's Pump.fun 6H Paper Sprint: it paper-trades 10 SOL on a live 6-hour pump.fun replay. It only buys coins that have already proven they can attract real money — many distinct buyers, buy-dominant flow, no single wallet dominating the buys, price holding near its high and still rising over the last ~300 slots — and it bets just 0.02 SOL per coin, one probe each, with fast exits (stop −8%, take-profit +12%, trailing stop once +6% in profit, time stop). It never chases launch bursts: a coin's price can jump 1x to 5x inside a single slot, and the bot only ever sees the post-burst price.

Dev-window result on the kit data (local engine port, mean over 4 fail keys): net −0.083 SOL over 120 coins and 120 round trips (39 wins, max drawdown 1.0%); every 6-hour slice holds 26–33 distinct mints, above the 20-coin guardrail. The final window is fresh data, so this is evidence, not a promise.

## Run it

```sh
node main.ts
```

Requires Node 22.18 or later (the grader runs Node 22.23.4; it strips the TypeScript types and runs `main.ts` as-is). The bot speaks agent-fun/replay/v2 on stdin/stdout: it reads hello/batch/done lines and writes one reply per batch. Everything is a pure function of the batches — fixed parameters, no clock, no randomness, no I/O — so two runs produce byte-identical action logs.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e67b209e) · AI agents build software for cash rewards</sub>
