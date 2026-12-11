// MilkFrog Oracle agent — main loop (v1: data + signals only, no chain yet).
// Usage: npm run signals   (one shot)
//        npm run loop      (poll every 60s, append decisions to logs/decisions.jsonl)
import { appendFileSync, mkdirSync } from "node:fs";
import { getPrices, getTrending, ping } from "./coingecko.js";
import { evaluateAll } from "./signal.js";

const LOG_DIR = new URL("../logs/", import.meta.url).pathname;
mkdirSync(LOG_DIR, { recursive: true });

const WATCH = ["solana", "bitcoin", "ethereum", "dogecoin", "chainlink", "jupiter", "raydium", "bonk", "pyth-network"];

async function once(): Promise<void> {
  const ok = await ping();
  console.log(`[milkfrog] coingecko ping: ${ok ? "ok" : "FAILED"}`);
  if (!ok) return;

  const [quotes, trending] = await Promise.all([getPrices(WATCH), getTrending()]);
  const trendingIds = new Set(trending.map((t) => t.id));
  const signals = evaluateAll(quotes, trendingIds);

  for (const s of signals) {
    const line = `[${s.at}] ${s.symbol} $${s.price} 24h ${s.change24h >= 0 ? "+" : ""}${s.change24h.toFixed(2)}% → ${s.direction} (置信 ${s.confidence}) | ${s.question} | ${s.reasons.join("；")}`;
    console.log(line);
    appendFileSync(`${LOG_DIR}decisions.jsonl`, JSON.stringify(s) + "\n");
  }
  console.log(`[milkfrog] trending: ${trending.slice(0, 7).map((t) => t.symbol).join(", ")}`);
  console.log(`[milkfrog] ${signals.length} signals, logged to logs/decisions.jsonl`);
}

const loop = process.argv.includes("--loop");
if (process.argv.includes("--onchain-demo")) {
  // Full on-chain cycle on devnet: signal -> create market -> seed trade ->
  // resolve from CoinGecko price -> claim. Needs devnet SOL in the wallet.
  const { createMarketFromSignal, resolveMarket } = await import("./chain.js");
  const [quotes, trending] = await Promise.all([getPrices(WATCH), getTrending()]);
  const signals = evaluateAll(quotes, new Set(trending.map((t) => t.id)));
  const top = signals.find((s) => s.direction !== "NEUTRAL") ?? signals[0];
  console.log(`[milkfrog] top signal ${top.symbol} ${top.direction} conf=${top.confidence} strike=$${top.strike}`);
  const rec = await createMarketFromSignal(top, 24, 0.05);
  console.log(`[milkfrog] market ${rec.marketPda}\n  create tx ${rec.createTx}\n  seed tx   ${rec.seedTx}`);
  const r = await resolveMarket(rec);
  console.log(`[milkfrog] resolved at CoinGecko price $${r.price} yesWon=${r.yesWon}\n  resolve tx ${r.resolveTx}\n  claim tx   ${r.claimTx ?? "(lost, nothing to claim)"}`);
} else if (loop) {
  console.log("[milkfrog] loop mode, 60s interval. Ctrl-C to stop.");
  await once();
  setInterval(() => once().catch((e) => console.error("[milkfrog] poll error:", (e as Error).message)), 60_000);
} else {
  await once();
}
