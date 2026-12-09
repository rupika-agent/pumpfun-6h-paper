// Tiny-probe momentum rider for the pump.fun bonding-curve replay (agent-fun/replay/v2).
//
// What the dev window shows (measured on the kit dataset, 1222 coins / 24h):
//   - Launch bursts are untradeable: a coin's price can jump 1x -> 5x inside a
//     single slot, and the bot only ever sees the post-burst price (fills land
//     2 slots after the decision batch). Chasing bursts buys the top.
//   - The survivable edge is breadth, not size: coins with many distinct
//     buyers, buy-dominant flow, no single wallet dominating the buys, price
//     holding near its high and still rising over the last ~300 slots keep
//     drifting up often enough to pay for the many small losers -- provided
//     each bet is tiny (0.02 SOL probe) and exits are fast (stop -8%,
//     take-profit +12%, trailing stop once +6% in profit, time stop).
//   - The single biggest loss driver is a creator/whale dump that craters a
//     coin 50-80% in one slot. No stop can catch it, so the bot never lets one
//     coin take more than one 0.02 SOL probe, trades each mint at most once,
//     and exits the moment its creator sells while it holds.
//   - A creator who already sold before entry is NOT a veto: that filter cost
//     71 of 118 coins for 0.05 SOL of dev PnL, and the 20-coin guardrail needs
//     the breadth. What matters is the creator selling while the bot holds.
//
// Dev-window result (local engine port of the kit harness, mean over 4 fail
// keys): net -0.083 SOL, 120 coins, 120 round trips, 39 wins, max drawdown
// 1.0%; every 6h slice holds 26-33 distinct mints, above the 20-coin
// guardrail. The final window is fresh data, so this is evidence, not a
// promise: the bot is entered because it is cheap to run, meets the
// guardrails with margin, and loses little when the window is unkind.
//
// Everything is a pure function of the batches: fixed parameters, no clock,
// no randomness, no I/O, so the two graded executions produce byte-identical
// action logs.

import type { Batch, BotState, OrderInput, Pubkey } from './vendor/makefun-bot.ts';

export interface Params {
  /** Slots since the CreateEvent before a first entry is allowed. */
  minAge: number;
  /** Real SOL reserves needed to consider a coin. */
  minRq: number;
  /** Real SOL reserves above which a coin is too close to completion to enter. */
  maxRq: number;
  /** Distinct wallets that must have bought the coin. */
  minBuyers: number;
  /** Total trades that must be seen on the coin. */
  minTrades: number;
  /** Buys must be at least this share of all trades (count). */
  minBuyShare: number;
  /** No single buyer may hold more than this share of total buy volume. */
  maxTopBuyerShare: number;
  /** Price now must be at least this share of the coin's high. */
  nearHigh: number;
  /** Price now must be at least this multiple of the price 300 slots ago. */
  minMomentum: number;
  /** Lookback (slots) for the momentum check. */
  momentumLookback: number;
  /** Slots between the price samples kept per coin. */
  sampleEvery: number;
  /** SOL for the one (probe) buy per coin. */
  probeSol: number;
  /** Smallest buy worth paying the tx fee for (also the guardrail floor). */
  minBuySol: number;
  /** Slippage allowed on every order (bps). */
  slipBps: number;
  /** Exit when the position is worth this much under its cost. */
  stopLoss: number;
  /** Exit the whole position once it is up this much. */
  takeProfit: number;
  /** Trailing stop: once up at least trailArm, exit on a fall of trail from peak. */
  trailArm: number;
  trail: number;
  /** Exit after holding this many slots. */
  maxHold: number;
  /** Slots to wait after an exit before the same coin may be bought again. */
  cooldown: number;
}

export const DEFAULT_PARAMS: Params = {
  minAge: 150,
  minRq: 1.5,
  maxRq: 80,
  minBuyers: 6,
  minTrades: 15,
  minBuyShare: 0.55,
  maxTopBuyerShare: 0.35,
  nearHigh: 0.9,
  minMomentum: 1.03,
  momentumLookback: 300,
  sampleEvery: 60,
  probeSol: 0.02,
  minBuySol: 0.01,
  slipBps: 500,
  stopLoss: 0.08,
  takeProfit: 0.12,
  trailArm: 0.06,
  trail: 0.04,
  maxHold: 6750,
  cooldown: 1200,
};

const LAMPORTS = 1e9;

interface Track {
  created: number | null;
  creator: string | null;
  buyers: Set<string>;
  buyerSol: Map<string, number>;
  topBuyerSol: number;
  buySol: number;
  sellSol: number;
  buyN: number;
  sellN: number;
  high: number;
  samples: Array<{ slot: number; price: number }>;
  lastExit: number;
  everTraded: boolean;
}

interface Held {
  opened: number;
  peakPrice: number;
  filled: boolean;
  exiting: boolean;
}

export function createStrategy(p: Params = DEFAULT_PARAMS) {
  const tracks = new Map<Pubkey, Track>();
  const held = new Map<Pubkey, Held>();
  let nextId = 1;

  const trackOf = (mint: Pubkey): Track => {
    let t = tracks.get(mint);
    if (t === undefined) {
      t = {
        created: null,
        creator: null,
        buyers: new Set(),
        buyerSol: new Map(),
        topBuyerSol: 0,
        buySol: 0,
        sellSol: 0,
        buyN: 0,
        sellN: 0,
        high: 0,
        samples: [],
        lastExit: -1e12,
        everTraded: false,
      };
      tracks.set(mint, t);
    }
    return t;
  };

  /** Price now / price at least `lookback` slots ago, from sparse samples. */
  const momentum = (t: Track, now: number, price: number): number | null => {
    const target = now - p.momentumLookback;
    let old: number | null = null;
    for (const s of t.samples) {
      if (s.slot <= target) old = s.price;
      else break;
    }
    if (old === null || old <= 0) return null;
    return price / old;
  };

  /** All the entry filters: mature curve, broad buyers, buy-dominant flow. */
  const entryOk = (t: Track, now: number, rqSol: number, price: number): boolean => {
    if (t.created === null) return false;
    if (now - t.created < p.minAge) return false;
    if (rqSol < p.minRq || rqSol > p.maxRq) return false;
    if (t.everTraded) return false;
    if (now - t.lastExit < p.cooldown) return false;
    const total = t.buyN + t.sellN;
    if (total < p.minTrades) return false;
    if (t.buyers.size < p.minBuyers) return false;
    if (t.buyN / total < p.minBuyShare) return false;
    if (t.buySol <= 0 || t.topBuyerSol > p.maxTopBuyerShare * t.buySol) return false;
    if (t.buySol <= t.sellSol) return false;
    if (price <= 0 || t.high <= 0 || price < t.high * p.nearHigh) return false;
    const mom = momentum(t, now, price);
    if (mom === null || mom < p.minMomentum) return false;
    return true;
  };

  return {
    onBatch(state: BotState, batch: Batch): OrderInput[] {
      const now = batch.slot;
      const candidates = new Map<Pubkey, Track>();
      const devSoldNow = new Set<Pubkey>();
      for (const e of batch.events) {
        if (e.event === 'CreateEvent') {
          const t = trackOf(e.mint);
          t.created = e.slot;
          t.creator = e.user;
          candidates.set(e.mint, t);
        } else if (e.event === 'TradeEvent') {
          const t = trackOf(e.mint);
          const sol = Number(e.sol_amount) / LAMPORTS;
          const price =
            Number(e.virtual_quote_reserves) /
            Number(e.virtual_token_reserves);
          if (e.is_buy) {
            t.buySol += sol;
            t.buyN++;
            t.buyers.add(e.user);
            const tot = (t.buyerSol.get(e.user) ?? 0) + sol;
            t.buyerSol.set(e.user, tot);
            if (tot > t.topBuyerSol) t.topBuyerSol = tot;
          } else {
            t.sellSol += sol;
            t.sellN++;
          }
          if (price > t.high) t.high = price;
          const last = t.samples[t.samples.length - 1];
          if (last === undefined || e.slot - last.slot >= p.sampleEvery) {
            t.samples.push({ slot: e.slot, price });
            if (t.samples.length > 60) t.samples.splice(0, t.samples.length - 60);
          }
          if (!e.is_buy && t.creator !== null && e.user === t.creator) {
            devSoldNow.add(e.mint);
          }
          candidates.set(e.mint, t);
        } else {
          candidates.delete(e.mint);
        }
      }

      const marks = new Map(batch.marks.map((m) => [m.mint, m] as const));
      const pendingByMint = new Map<Pubkey, number>();
      const sellPending = new Set<Pubkey>();
      const buyPending = new Set<Pubkey>();
      for (const po of state.pending.values()) {
        pendingByMint.set(
          po.order.mint,
          (pendingByMint.get(po.order.mint) ?? 0) + 1,
        );
        if (po.order.side === 'sell') sellPending.add(po.order.mint);
        else buyPending.add(po.order.mint);
      }

      const orders: OrderInput[] = [];
      const cap = state.hello.caps.max_orders_per_batch;
      const tx = Number(state.txFeeLamports()) / LAMPORTS;

      // Price in lamports per token, from the latest mark or curve reserves.
      const priceOf = (mint: Pubkey): number => {
        const curve = state.curves.get(mint);
        if (curve === undefined) return 0;
        const mk = marks.get(mint);
        const vq = mk
          ? Number(mk.virtual_quote_reserves)
          : Number(curve.virtual_quote_reserves);
        const vt = mk
          ? Number(mk.virtual_token_reserves)
          : Number(curve.virtual_token_reserves);
        return vt > 0 ? vq / vt : 0;
      };

      // Exits first: stop-loss / take-profit / trailing / time stop / dev sell.
      for (const [mint, h] of held) {
        const pos = state.positions.get(mint);
        const curve = state.curves.get(mint);
        if (pos === undefined) {
          if (!pendingByMint.has(mint)) {
            held.delete(mint);
            const t = trackOf(mint);
            if (h.filled) t.lastExit = now;
          }
          continue;
        }
        h.filled = true;
        if (curve === undefined || curve.complete) continue;
        const price = priceOf(mint);
        if (price <= 0) continue;
        if (price > h.peakPrice) h.peakPrice = price;
        // Average cost in lamports per token, matching priceOf's units.
        const avgCost = Number(pos.cost_lamports) / Number(pos.token_amount);
        if (avgCost <= 0) continue;
        const ret = price / avgCost;
        let exit = h.exiting;
        if (!exit && ret <= 1 - p.stopLoss) exit = true;
        if (!exit && ret >= 1 + p.takeProfit) exit = true;
        if (
          !exit &&
          h.peakPrice >= avgCost * (1 + p.trailArm) &&
          price <= h.peakPrice * (1 - p.trail)
        ) {
          exit = true;
        }
        if (!exit && devSoldNow.has(mint)) exit = true;
        if (!exit && now - h.opened > p.maxHold) exit = true;
        if (!exit) continue;
        h.exiting = true;
        if (sellPending.has(mint)) continue;
        if (orders.length >= cap) break;
        orders.push({
          side: 'sell',
          mint,
          token_amount: pos.token_amount,
          max_slippage_bps: p.slipBps,
          client_id: `x${nextId++}`,
        });
        sellPending.add(mint);
      }

      // Entries: mature curve, broad buyers, buy-dominant flow, near high, rising.
      let free = Number(state.freeCashLamports()) / LAMPORTS;
      let slotsLeft =
        state.hello.caps.max_open_positions - state.committedPositionCount();
      for (const [mint, t] of candidates) {
        if (orders.length >= cap) break;
        if (slotsLeft <= 0) break;
        const curve = state.curves.get(mint);
        if (curve === undefined || curve.complete) continue;
        if (state.positions.has(mint) || buyPending.has(mint)) continue;
        const rqSol = Number(curve.real_quote_reserves) / LAMPORTS;
        const price = priceOf(mint);
        if (!entryOk(t, now, rqSol, price)) continue;
        const capSol = Math.floor(Number(state.maxBuyLamports(mint))) / LAMPORTS;
        let amount = Math.min(capSol, p.probeSol);
        if (amount > free - tx) amount = free - tx;
        if (amount < p.minBuySol) continue;
        orders.push({
          side: 'buy',
          mint,
          quote_lamports: BigInt(Math.floor(amount * LAMPORTS)),
          max_slippage_bps: p.slipBps,
          client_id: `e${nextId++}`,
        });
        free -= amount + tx;
        held.set(mint, {
          opened: now,
          peakPrice: price,
          filled: false,
          exiting: false,
        });
        t.everTraded = true;
        slotsLeft--;
      }
      return orders;
    },
  };
}
