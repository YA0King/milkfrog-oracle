// MilkFrog Oracle end-to-end proof: create market -> buy YES/NO -> resolve -> claim.
// Works on localnet (solana-test-validator) and devnet.
// Env: RPC_URL (default http://127.0.0.1:8899), WALLET (default ~/.config/solana/devnet-milkfrog.json)
// Usage: node e2e.mjs [question] [strikeUsd]
import * as anchor from "@coral-xyz/anchor";
import { Connection, Keypair, PublicKey, SystemProgram, LAMPORTS_PER_SOL } from "@solana/web3.js";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { homedir } from "node:os";

const RPC = process.env.RPC_URL ?? "http://127.0.0.1:8899";
const WALLET_PATH = process.env.WALLET ?? `${homedir()}/.config/solana/devnet-milkfrog.json`;
const idl = JSON.parse(readFileSync(new URL("./target/idl/milkfrog_oracle.json", import.meta.url), "utf8"));

const conn = new Connection(RPC, "confirmed");
const agent = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(WALLET_PATH, "utf8"))));

// Second trader wallet (persisted so devnet runs reuse it).
const traderPath = new URL("./trader-keypair.json", import.meta.url).pathname;
let trader;
if (existsSync(traderPath)) {
  trader = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(traderPath, "utf8"))));
} else {
  trader = Keypair.generate();
  writeFileSync(traderPath, JSON.stringify(Array.from(trader.secretKey)), { mode: 0o600 });
}

const provider = new anchor.AnchorProvider(conn, new anchor.Wallet(agent), { commitment: "confirmed" });
const program = new anchor.Program(idl, provider);

const sol = (l) => (l / LAMPORTS_PER_SOL).toFixed(6) + " SOL";
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function bal(pk) { return conn.getBalance(pk); }

// Send a legacy transaction and confirm by HTTP polling. This deliberately
// avoids web3.js websocket subscriptions, which are unreliable through some
// proxies; getSignatureStatuses is sufficient for this devnet proof.
async function sendAndPoll(tx, signers, feePayer) {
  const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash("confirmed");
  tx.recentBlockhash = blockhash;
  tx.feePayer = feePayer;
  tx.sign(...signers);
  const raw = tx.serialize();
  const sig = await conn.sendRawTransaction(raw, { skipPreflight: false, preflightCommitment: "confirmed" });
  for (let attempt = 0; attempt < 60; attempt++) {
    const { value } = await conn.getSignatureStatuses([sig], { searchTransactionHistory: true });
    const status = value[0];
    if (status?.err) throw new Error(`transaction ${sig} failed: ${JSON.stringify(status.err)}`);
    if (status?.confirmationStatus === "confirmed" || status?.confirmationStatus === "finalized") return sig;
    if (attempt > 0 && attempt % 5 === 0) {
      const height = await conn.getBlockHeight("confirmed");
      if (height > lastValidBlockHeight) throw new Error(`transaction ${sig} expired before confirmation`);
      await conn.sendRawTransaction(raw, { skipPreflight: true }).catch(() => {});
    }
    await sleep(2000);
  }
  throw new Error(`transaction ${sig} was not confirmed by polling within 120 seconds`);
}

async function rpcAndPoll(builder, signers = [agent], feePayer = agent.publicKey) {
  return sendAndPoll(await builder.transaction(), signers, feePayer);
}

async function ensureFunds(pk, minLamports, label) {
  const b = await bal(pk);
  console.log(`${label} ${pk.toBase58()} balance ${sol(b)}`);
  if (b >= minLamports) return;
  if (RPC.includes("127.0.0.1") || RPC.includes("localhost")) {
    const sig = await conn.requestAirdrop(pk, 5 * LAMPORTS_PER_SOL);
    for (let attempt = 0; attempt < 60; attempt++) {
      const { value } = await conn.getSignatureStatuses([sig], { searchTransactionHistory: true });
      if (value[0]?.err) throw new Error(`airdrop ${sig} failed: ${JSON.stringify(value[0].err)}`);
      if (value[0]?.confirmationStatus === "confirmed" || value[0]?.confirmationStatus === "finalized") break;
      await sleep(2000);
    }
    console.log(`${label} airdropped -> ${sol(await bal(pk))}`);
  } else {
    throw new Error(`${label} needs >= ${sol(minLamports)} on ${RPC}`);
  }
}

const question = process.argv[2] ?? "Will SOL close above $58.60 today?";
const strikeUsd = parseFloat(process.argv[3] ?? "58.6");
const marketId = new anchor.BN(Date.now());
const expiry = Math.floor(Date.now() / 1000) + 3600;

const YES_LAMPORTS = Number(process.env.YES_LAMPORTS ?? 10_000_000); // 0.01 SOL
const NO_LAMPORTS = Number(process.env.NO_LAMPORTS ?? 5_000_000); // 0.005 SOL
const TRADER_TARGET_LAMPORTS = Number(process.env.TRADER_TARGET_LAMPORTS ?? 10_000_000);

await ensureFunds(agent.publicKey, 30_000_000, "agent");
const traderBalance = await bal(trader.publicKey);
console.log(`trader ${trader.publicKey.toBase58()} balance ${sol(traderBalance)}`);
if (traderBalance < TRADER_TARGET_LAMPORTS) {
  if (RPC.includes("127.0.0.1") || RPC.includes("localhost")) {
    await ensureFunds(trader.publicKey, TRADER_TARGET_LAMPORTS, "trader");
  } else {
    // On devnet, fund the second trader from the agent wallet instead of a faucet.
    const lamports = TRADER_TARGET_LAMPORTS - traderBalance;
    const tx = new anchor.web3.Transaction().add(SystemProgram.transfer({
      fromPubkey: agent.publicKey, toPubkey: trader.publicKey, lamports,
    }));
    const sig = await sendAndPoll(tx, [agent], agent.publicKey);
    console.log(`fund_trader tx ${sig} (${sol(lamports)})`);
  }
}

const [marketPda] = PublicKey.findProgramAddressSync(
  [Buffer.from("market"), agent.publicKey.toBuffer(), marketId.toArrayLike(Buffer, "le", 8)],
  program.programId,
);
const posPda = (owner) => PublicKey.findProgramAddressSync(
  [Buffer.from("position"), marketPda.toBuffer(), owner.toBuffer()], program.programId)[0];

console.log(`\nprogram ${program.programId.toBase58()}\nmarket  ${marketPda.toBase58()}\nquestion: ${question}`);

let sig = await rpcAndPoll(program.methods
  .createMarket(marketId, question, new anchor.BN(Math.round(strikeUsd * 1_000_000)), new anchor.BN(expiry))
  .accounts({ market: marketPda, creator: agent.publicKey, systemProgram: SystemProgram.programId }));
console.log(`create_market tx ${sig}`);

sig = await rpcAndPoll(program.methods.buyYes(new anchor.BN(YES_LAMPORTS))
  .accounts({ market: marketPda, position: posPda(agent.publicKey), user: agent.publicKey, systemProgram: SystemProgram.programId }));
console.log(`buy_yes (agent ${sol(YES_LAMPORTS)}) tx ${sig}`);

sig = await rpcAndPoll(program.methods.buyNo(new anchor.BN(NO_LAMPORTS))
  .accounts({ market: marketPda, position: posPda(trader.publicKey), user: trader.publicKey, systemProgram: SystemProgram.programId }),
  [trader], trader.publicKey);
console.log(`buy_no (trader ${sol(NO_LAMPORTS)}) tx ${sig}`);

let m = await program.account.market.fetch(marketPda);
console.log(`pool yes=${m.totalYes} no=${m.totalNo} implied YES prob=${(Number(m.totalNo) / (Number(m.totalYes) + Number(m.totalNo)) * 100).toFixed(1)}%`);

sig = await rpcAndPoll(program.methods.resolve(true)
  .accounts({ market: marketPda, creator: agent.publicKey }));
console.log(`resolve(YES) tx ${sig}`);

const before = await bal(agent.publicKey);
sig = await rpcAndPoll(program.methods.claim()
  .accounts({ market: marketPda, position: posPda(agent.publicKey), user: agent.publicKey }));
const after = await bal(agent.publicKey);
console.log(`claim tx ${sig}\nagent balance ${sol(before)} -> ${sol(after)} (payout ~${sol(after - before)})`);

m = await program.account.market.fetch(marketPda);
console.log(`final: resolved=${m.resolved} outcomeYes=${m.outcomeYes} question="${m.question}" strike=$${Number(m.strikePrice) / 1e6}`);
console.log("E2E OK");
