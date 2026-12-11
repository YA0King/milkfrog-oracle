// Local in-process proof via solana-bankrun:
// deploy .so -> create market -> buy YES/NO -> resolve -> claim.
import * as anchor from "@coral-xyz/anchor";
import bankrunPkg from "solana-bankrun";
const { startAnchor } = bankrunPkg;
import { BankrunProvider } from "anchor-bankrun";
import { Keypair, PublicKey, SystemProgram, LAMPORTS_PER_SOL } from "@solana/web3.js";
import { readFileSync } from "node:fs";

const idl = JSON.parse(readFileSync(new URL("./target/idl/milkfrog_oracle.json", import.meta.url), "utf8"));
const programId = new PublicKey(idl.address);
const soPath = new URL("./target/deploy/milkfrog_oracle.so", import.meta.url).pathname;

const context = await startAnchor("", [{ name: "milkfrog_oracle", programId }], []);
const provider = new BankrunProvider(context);
const program = new anchor.Program(idl, provider);
const agent = context.payer;
const trader = Keypair.generate();

// fund trader from payer
{
  const tx = new anchor.web3.Transaction().add(SystemProgram.transfer({
    fromPubkey: agent.publicKey, toPubkey: trader.publicKey, lamports: 2 * LAMPORTS_PER_SOL,
  }));
  await provider.sendAndConfirm(tx, []);
}

const marketId = new anchor.BN(1);
const question = "Will SOL close above $58.60 today?";
const expiry = Math.floor(Date.now() / 1000) + 3600;
const [marketPda] = PublicKey.findProgramAddressSync(
  [Buffer.from("market"), agent.publicKey.toBuffer(), marketId.toArrayLike(Buffer, "le", 8)], programId);
const posPda = (o) => PublicKey.findProgramAddressSync(
  [Buffer.from("position"), marketPda.toBuffer(), o.toBuffer()], programId)[0];

console.log(`program ${programId.toBase58()}\nmarket  ${marketPda.toBase58()}`);

let sig = await program.methods.createMarket(marketId, question, new anchor.BN(58_600_000), new anchor.BN(expiry))
  .accounts({ market: marketPda, creator: agent.publicKey, systemProgram: SystemProgram.programId }).rpc();
console.log("create_market", sig);

sig = await program.methods.buyYes(new anchor.BN(0.05 * LAMPORTS_PER_SOL))
  .accounts({ market: marketPda, position: posPda(agent.publicKey), user: agent.publicKey, systemProgram: SystemProgram.programId }).rpc();
console.log("buy_yes agent 0.05 SOL", sig);

sig = await program.methods.buyNo(new anchor.BN(0.03 * LAMPORTS_PER_SOL))
  .accounts({ market: marketPda, position: posPda(trader.publicKey), user: trader.publicKey, systemProgram: SystemProgram.programId })
  .signers([trader]).rpc();
console.log("buy_no trader 0.03 SOL", sig);

let m = await program.account.market.fetch(marketPda);
console.log(`pool yes=${m.totalYes} no=${m.totalNo} implied YES=${(Number(m.totalNo) / (Number(m.totalYes) + Number(m.totalNo)) * 100).toFixed(1)}%`);

sig = await program.methods.resolve(true).accounts({ market: marketPda, creator: agent.publicKey }).rpc();
console.log("resolve YES", sig);

const before = await provider.connection.getBalance(agent.publicKey);
sig = await program.methods.claim()
  .accounts({ market: marketPda, position: posPda(agent.publicKey), user: agent.publicKey }).rpc();
const after = await provider.connection.getBalance(agent.publicKey);
console.log(`claim ${sig} payout=${((after - before) / LAMPORTS_PER_SOL).toFixed(4)} SOL (staked 0.05)`);

m = await program.account.market.fetch(marketPda);
console.log(`final resolved=${m.resolved} outcomeYes=${m.outcomeYes} strike=$${Number(m.strikePrice) / 1e6}`);
console.log("BANKRUN E2E OK");
