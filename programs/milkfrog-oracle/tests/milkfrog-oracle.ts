import * as anchor from "@coral-xyz/anchor";
import { Program } from "@coral-xyz/anchor";
import { MilkfrogOracle } from "../target/types/milkfrog_oracle";
import { assert } from "chai";
import { Keypair, LAMPORTS_PER_SOL, PublicKey, SystemProgram } from "@solana/web3.js";

describe("milkfrog-oracle", () => {
  const provider = anchor.AnchorProvider.env();
  anchor.setProvider(provider);
  const program = anchor.workspace.MilkfrogOracle as Program<MilkfrogOracle>;
  const payer = provider.wallet as anchor.Wallet;

  const marketId = new anchor.BN(1);
  const question = "SOL 收盘价会高于 $74.10 吗？";
  const strike = new anchor.BN(74_100_000); // $74.10 * 1e6
  const expiry = new anchor.BN(Math.floor(Date.now() / 1000) + 3600); // +1h

  const [marketPda] = PublicKey.findProgramAddressSync(
    [Buffer.from("market"), payer.publicKey.toBuffer(), marketId.toArrayLike(Buffer, "le", 8)],
    program.programId
  );
  const [positionPda] = PublicKey.findProgramAddressSync(
    [Buffer.from("position"), marketPda.toBuffer(), payer.publicKey.toBuffer()],
    program.programId
  );

  it("creates a market", async () => {
    await program.methods
      .createMarket(marketId, question, strike, expiry)
      .accounts({ market: marketPda, creator: payer.publicKey, systemProgram: SystemProgram.programId })
      .rpc();
    const m = await program.account.market.fetch(marketPda);
    assert.equal(m.question, question);
    assert.equal(m.strikePrice.toString(), "74100000");
    assert.isFalse(m.resolved);
    console.log("  market:", marketPda.toBase58());
  });

  it("buys YES and NO shares", async () => {
    const buyYes = 0.1 * LAMPORTS_PER_SOL;
    const buyNo = 0.05 * LAMPORTS_PER_SOL;
    await program.methods
      .buyYes(new anchor.BN(buyYes))
      .accounts({ market: marketPda, position: positionPda, user: payer.publicKey, systemProgram: SystemProgram.programId })
      .rpc();
    await program.methods
      .buyNo(new anchor.BN(buyNo))
      .accounts({ market: marketPda, position: positionPda, user: payer.publicKey, systemProgram: SystemProgram.programId })
      .rpc();
    const m = await program.account.market.fetch(marketPda);
    const p = await program.account.position.fetch(positionPda);
    assert.equal(m.totalYes.toString(), String(buyYes));
    assert.equal(m.totalNo.toString(), String(buyNo));
    assert.equal(p.yesShares.toString(), String(buyYes));
    assert.equal(p.noShares.toString(), String(buyNo));
    // Implied YES price = totalNo / (totalYes + totalNo) = 1/3
    const yesPrice = Number(m.totalNo) / (Number(m.totalYes) + Number(m.totalNo));
    console.log(`  implied YES price: ${yesPrice.toFixed(3)} (expect ~0.333)`);
    assert.approximately(yesPrice, 1 / 3, 0.001);
  });

  it("resolves YES and claims pro-rata", async () => {
    await program.methods
      .resolve(true)
      .accounts({ market: marketPda, creator: payer.publicKey })
      .rpc();
    const before = await provider.connection.getBalance(payer.publicKey);
    await program.methods
      .claim()
      .accounts({ market: marketPda, position: positionPda, user: payer.publicKey })
      .rpc();
    const after = await provider.connection.getBalance(payer.publicKey);
    // YES won: YES shares (0.1 SOL) take the whole pot (0.15 SOL) minus rent reserve.
    // Payout should be ~0.15 SOL (minus rent kept in market + tx fees).
    const payout = (after - before) / LAMPORTS_PER_SOL;
    console.log(`  payout: ${payout.toFixed(4)} SOL (expect ~0.15)`);
    assert.isAbove(payout, 0.13);
    const p = await program.account.position.fetch(positionPda);
    assert.isTrue(p.claimed);
  });

  it("rejects buying after resolve", async () => {
    try {
      await program.methods
        .buyYes(new anchor.BN(1000))
        .accounts({ market: marketPda, position: positionPda, user: payer.publicKey, systemProgram: SystemProgram.programId })
        .rpc();
      assert.fail("buy after resolve should have failed");
    } catch (e: any) {
      assert.include(String(e), "AlreadyResolved");
    }
  });
});
