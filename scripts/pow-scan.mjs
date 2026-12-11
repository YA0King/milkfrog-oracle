import { Connection, PublicKey } from "@solana/web3.js";
const PROGRAM = new PublicKey("PoWSNH2hEZogtCg1Zgm51FnkmJperzYDgPK4fvs8taL");
const conn = new Connection("https://api.devnet.solana.com", "confirmed");
const accts = await conn.getProgramAccounts(PROGRAM, { filters: [{ dataSize: 17 }] });
console.log("spec accounts:", accts.length);
for (const { pubkey, account } of accts) {
  const d = account.data;
  const difficulty = d[8];
  const amount = d.readBigUInt64LE(9);
  const [source] = PublicKey.findProgramAddressSync([Buffer.from("source"), pubkey.toBuffer()], PROGRAM);
  const bal = await conn.getBalance(source);
  console.log(`diff=${difficulty} amount=${Number(amount)/1e9} SOL sourceBal=${bal/1e9} SOL spec=${pubkey.toBase58()}`);
}
