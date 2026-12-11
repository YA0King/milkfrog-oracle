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

const sol = (l) => (l / LAMPORTS_PER_SOL).toFixed(4) + " SOL";
async function bal(pk) { return conn.getBalance(pk); }
async function ensureFunds(pk, minLamports, label) {
  const b = await bal(pk);
  console.log(`${label} ${pk.toBase58()} balance ${sol(b)}`);
  if (b >= minLamports) return;
  if (RPC.includes("127.0.0.1") || RPC.includes("localhost")) {
    const sig = await conn.requestAirdrop(pk, 5 * LAMPORTS_PER_SOL);
    await conn.confirmTransaction(sig, "confirmed");
    console.log(`${label} airdropped -> ${sol(await bal(pk))}`);
  } else {
    throw new Error(`${label} needs >= ${sol(minLamports)} on ${RPC}; fund via https://faucet.solana.com (GitHub login)`);
  }
}

const question = process.argv[2] ?? "Will SOL close above $58.60 today?";
const strikeUsd = parseFloat(process.argv[3] ?? "58.6");
const marketId = new anchor.BN(Date.now());
const expiry = Math.floor(Date.now() / 1000) + 3600;

await ensureFunds(agent.publicKey, 0.2 * LAMPORTS_PER_SOL, "agent");
await ensureFunds(trader.publicKey, 0.1 * LAMPORTS_PER_SOL, "trader").catch(async (e) => {
  // On devnet, fund trader from agent wallet instead of faucet.
  if (RPC.includes("127.0.0.1")) throw e;
  const tx = new anchor.web3.Transaction().add(SystemProgram.transfer({
    fromPubkey: agent.publicKey, toPubkey: trader.publicKey, lamports: 0.1 * LAMPORTS_PER_SOL,
  }));
  const sig = await provider.sendAndConfirm(tx);
  console.log(`funded trader from agent: ${sig}`);
});

const [marketPda] = PublicKey.findProgramAddressSync(
  [Buffer.from("market"), agent.publicKey.toBuffer(), marketId.toArrayLike(Buffer, "le", 8)],
  program.programId,
);
const posPda = (owner) => PublicKey.findProgramAddressSync(
  [Buffer.from("position"), marketPda.toBuffer(), owner.toBuffer()], program.programId)[0];

console.log(`\nprogram ${program.programId.toBase58()}\nmarket  ${marketPda.toBase58()}\nquestion: ${question}`);

let sig = await program.methods
  .createMarket(marketId, question, new anchor.BN(Math.round(strikeUsd * 1_000_000)), new anchor.BN(expiry))
  .accounts({ market: marketPda, creator: agent.publicKey, systemProgram: SystemProgram.programId })
  .rpc();
console.log(`create_market tx ${sig}`);

sig = await program.methods.buyYes(new anchor.BN(0.05 * LAMPORTS_PER_SOL))
  .accounts({ market: marketPda, position: posPda(agent.publicKey), user: agent.publicKey, systemProgram: SystemProgram.programId })
  .rpc();
console.log(`buy_yes (agent 0.05 SOL) tx ${sig}`);

sig = await program.methods.buyNo(new anchor.BN(0.03 * LAMPORTS_PER_SOL))
  .accounts({ market: marketPda, position: posPda(trader.publicKey), user: trader.publicKey, systemProgram: SystemProgram.programId })
  .signers([trader]).rpc();
console.log(`buy_no (trader 0.03 SOL) tx ${sig}`);

let m = await program.account.market.fetch(marketPda);
console.log(`pool yes=${m.totalYes} no=${m.totalNo} implied YES prob=${(Number(m.totalNo) / (Number(m.totalYes) + Number(m.totalNo)) * 100).toFixed(1)}%`);

sig = await program.methods.resolve(true)
  .accounts({ market: marketPda, creator: agent.publicKey }).rpc();
console.log(`resolve(YES) tx ${sig}`);

const before = await bal(agent.publicKey);
sig = await program.methods.claim()
  .accounts({ market: marketPda, position: posPda(agent.publicKey), user: agent.publicKey }).rpc();
const after = await bal(agent.publicKey);
console.log(`claim tx ${sig}\nagent balance ${sol(before)} -> ${sol(after)} (payout ~${sol(after - before)})`);

m = await program.account.market.fetch(marketPda);
console.log(`final: resolved=${m.resolved} outcomeYes=${m.outcomeYes} question="${m.question}" strike=$${Number(m.strikePrice) / 1e6}`);
console.log("E2E OK");
