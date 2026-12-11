// On-chain layer: the agent creates binary markets on Solana devnet from
// CoinGecko signals, seeds the first trade, and later resolves from the
// CoinGecko price at expiry (the oracle). Devnet only, no real money.
import * as anchor from "@coral-xyz/anchor";
import { Connection, Keypair, PublicKey, SystemProgram, LAMPORTS_PER_SOL } from "@solana/web3.js";
import { readFileSync, appendFileSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import type { Signal } from "./signal.js";
import { getPrices } from "./coingecko.js";

const RPC = process.env.RPC_URL ?? "https://api.devnet.solana.com";
const WALLET_PATH = process.env.WALLET ?? `${homedir()}/.config/solana/devnet-milkfrog.json`;
const IDL_PATH = new URL("../../programs/milkfrog-oracle/target/idl/milkfrog_oracle.json", import.meta.url).pathname;
const LOG_DIR = new URL("../logs/", import.meta.url).pathname;

export interface OpenMarket {
  marketId: string;
  marketPda: string;
  coin: string;
  symbol: string;
  question: string;
  strike: number;
  direction: string;
  confidence: number;
  expiryTs: number;
  createTx: string;
  seedTx: string;
  at: string;
}

function loadProgram() {
  const idl = JSON.parse(readFileSync(IDL_PATH, "utf8"));
  const wallet = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(WALLET_PATH, "utf8"))));
  const conn = new Connection(RPC, "confirmed");
  const provider = new anchor.AnchorProvider(conn, new anchor.Wallet(wallet), { commitment: "confirmed" });
  const program = new anchor.Program(idl, provider);
  return { program, wallet, conn };
}

export function englishQuestion(s: Signal): string {
  return s.direction === "SHORT"
    ? `Will ${s.symbol} close below $${s.strike} at expiry?`
    : `Will ${s.symbol} close above $${s.strike} at expiry?`;
}

/** Create a market from a signal and seed the first trade on the signal side. */
export async function createMarketFromSignal(s: Signal, expiryHours = 24, seedSol = 0.05): Promise<OpenMarket> {
  const { program, wallet } = loadProgram();
  const marketId = new anchor.BN(Date.now());
  const expiryTs = Math.floor(Date.now() / 1000) + expiryHours * 3600;
  const question = englishQuestion(s);
  const [marketPda] = PublicKey.findProgramAddressSync(
    [Buffer.from("market"), wallet.publicKey.toBuffer(), marketId.toArrayLike(Buffer, "le", 8)],
    program.programId,
  );
  const [positionPda] = PublicKey.findProgramAddressSync(
    [Buffer.from("position"), marketPda.toBuffer(), wallet.publicKey.toBuffer()],
    program.programId,
  );

  const createTx = await program.methods
    .createMarket(marketId, question, new anchor.BN(Math.round(s.strike * 1_000_000)), new anchor.BN(expiryTs))
    .accounts({ market: marketPda, creator: wallet.publicKey, systemProgram: SystemProgram.programId })
    .rpc();

  // SHORT signal = price below strike = YES on a "close below" question.
  const amount = new anchor.BN(Math.round(seedSol * LAMPORTS_PER_SOL));
  const seedTx = await program.methods
    .buyYes(amount)
    .accounts({ market: marketPda, position: positionPda, user: wallet.publicKey, systemProgram: SystemProgram.programId })
    .rpc();

  const rec: OpenMarket = {
    marketId: marketId.toString(), marketPda: marketPda.toBase58(), coin: s.coin, symbol: s.symbol,
    question, strike: s.strike, direction: s.direction, confidence: s.confidence,
    expiryTs, createTx, seedTx, at: new Date().toISOString(),
  };
  mkdirSync(LOG_DIR, { recursive: true });
  appendFileSync(`${LOG_DIR}markets.jsonl`, JSON.stringify(rec) + "\n");
  return rec;
}

/** Resolve an open market from the current CoinGecko price, then claim. */
export async function resolveMarket(rec: OpenMarket): Promise<{ price: number; yesWon: boolean; resolveTx: string; claimTx: string | null }> {
  const { program, wallet } = loadProgram();
  const [quote] = await getPrices([rec.coin]);
  const price = quote.price;
  const yesWon = rec.direction === "SHORT" ? price < rec.strike : price > rec.strike;
  const marketPda = new PublicKey(rec.marketPda);
  const [positionPda] = PublicKey.findProgramAddressSync(
    [Buffer.from("position"), marketPda.toBuffer(), wallet.publicKey.toBuffer()], program.programId);

  const resolveTx = await program.methods.resolve(yesWon)
    .accounts({ market: marketPda, creator: wallet.publicKey }).rpc();
  let claimTx: string | null = null;
  if (yesWon) {
    claimTx = await program.methods.claim()
      .accounts({ market: marketPda, position: positionPda, user: wallet.publicKey }).rpc();
  }
  appendFileSync(`${LOG_DIR}markets.jsonl`,
    JSON.stringify({ resolved: rec.marketPda, price, yesWon, resolveTx, claimTx, at: new Date().toISOString() }) + "\n");
  return { price, yesWon, resolveTx, claimTx };
}
