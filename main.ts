// Tiny-probe momentum rider for the Pump.fun 6H Paper Sprint (agent-fun/replay/v2).
// The grader runs `node /bot/main.ts`; the strategy lives in strategy.ts and
// the SDK shim is the kit's sdk/ts/makefun-bot.ts, vendored byte for byte.
// Diagnostics go to stderr only: stdout carries the protocol replies.

import { runBot, LAMPORTS_PER_SOL } from './vendor/makefun-bot.ts';
import { createStrategy, DEFAULT_PARAMS } from './strategy.ts';

const result = await runBot(createStrategy(DEFAULT_PARAMS));
const start = Number(result.state.hello.capital.lamports) / Number(LAMPORTS_PER_SOL);
const end = Number(result.state.cash) / Number(LAMPORTS_PER_SOL);
console.error(
  `done batches=${result.batches} cash=${end.toFixed(4)} SOL ` +
    `net=${(end - start).toFixed(4)} SOL positions=${result.state.positions.size}`,
);
