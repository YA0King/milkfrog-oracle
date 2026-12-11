// PoW devnet faucet miner (own implementation).
// Program: PoWSNH2hEZogtCg1Zgm51FnkmJperzYDgPK4fvs8taL (Ellipsis Labs proof-of-work faucet)
// Claim: signer keypair whose base58 pubkey starts with `difficulty` A's;
// airdrop instruction pays `amount` lamports from source PDA to payer.
import { Connection, Keypair, PublicKey, Transaction, TransactionInstruction, SystemProgram, sendAndConfirmTransaction } from "@solana/web3.js";
import { createHash } from "crypto";
import { readFileSync } from "fs";

const PROGRAM = new PublicKey("PoWSNH2hEZogtCg1Zgm51FnkmJperzYDgPK4fvs8taL");
const DIFFICULTY = 3;
const AMOUNT = 20_000_000n; // 0.02 SOL
const TARGET_LAMPORTS = Number(process.argv[2] ?? 2_000_000_000);
const RPC = "https://api.devnet.solana.com";

const payer = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(process.env.HOME + "/.config/solana/devnet-milkfrog.json", "utf8"))));
const conn = new Connection(RPC, "confirmed");

const disc = createHash("sha256").update("global:airdrop").digest().subarray(0, 8);
const amountBuf = Buffer.alloc(8); amountBuf.writeBigUInt64LE(AMOUNT);
const [spec] = PublicKey.findProgramAddressSync([Buffer.from("spec"), Buffer.from([DIFFICULTY]), amountBuf], PROGRAM);
const [source] = PublicKey.findProgramAddressSync([Buffer.from("source"), spec.toBuffer()], PROGRAM);

async function balance() { return conn.getBalance(payer.publicKey); }

let claimed = 0, tries = 0;
const t0 = Date.now();
console.log("payer", payer.publicKey.toBase58(), "balance", await balance(), "spec", spec.toBase58(), "source bal", await conn.getBalance(source));

while (claimed < TARGET_LAMPORTS) {
  const kp = Keypair.generate();
  tries++;
  const addr = kp.publicKey.toBase58();
  if (!addr.startsWith("A".repeat(DIFFICULTY))) continue;
  const [receipt] = PublicKey.findProgramAddressSync([Buffer.from("receipt"), kp.publicKey.toBuffer(), Buffer.from([DIFFICULTY])], PROGRAM);
  const ix = new TransactionInstruction({
    programId: PROGRAM,
    keys: [
      { pubkey: payer.publicKey, isSigner: true, isWritable: true },
      { pubkey: kp.publicKey, isSigner: true, isWritable: false },
      { pubkey: receipt, isSigner: false, isWritable: true },
      { pubkey: spec, isSigner: false, isWritable: false },
      { pubkey: source, isSigner: false, isWritable: true },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
    ],
    data: disc,
  });
  try {
    const sig = await sendAndConfirmTransaction(conn, new Transaction().add(ix), [payer, kp], { commitment: "confirmed" });
    claimed += Number(AMOUNT);
    console.log(`claim #${claimed / Number(AMOUNT)} ${addr} sig=${sig} bal=${await balance()} tries=${tries} elapsed=${Math.round((Date.now() - t0) / 1000)}s`);
    tries = 0;
  } catch (e) {
    console.log("claim failed", addr, String(e).slice(0, 200));
    await new Promise(r => setTimeout(r, 2000));
  }
}
console.log("DONE claimed", claimed, "final balance", await balance());
