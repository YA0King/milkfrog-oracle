# MilkFrog Oracle — Prediction-Market AI Agent on Solana

**Superteam × CoinGecko Long Tail Hackathon · AI Agents track**

An autonomous agent that turns CoinGecko market data into binary YES/NO
prediction markets on Solana devnet — and trades them itself.

## The loop

1. **Sense** — the agent pulls live prices, 24h change, volume, market cap
   and the trending list from the CoinGecko API (public tier, no key).
2. **Decide** — a deterministic signal engine scores momentum, volatility,
   turnover and trending rank for 9 long-tail assets (SOL, BTC, ETH, DOGE,
   LINK, JUP, RAY, BONK, PYTH) and emits LONG / SHORT / NEUTRAL with a
   confidence score and human-readable reasons. Every decision is logged.
3. **Create** — for the strongest signal the agent creates a binary market
   on-chain (Anchor program `milkfrog_oracle`): *"Will SOL close below
   $58.60 at expiry?"* with the strike derived from the live CoinGecko price.
4. **Trade** — the agent seeds the first trade on its signal side. Anyone
   can buy YES/NO shares (1 lamport = 1 share); the pool ratio is the
   implied probability — a simple, auditable AMM price.
5. **Resolve** — at expiry the agent reads the CoinGecko price again and
   resolves the market on-chain; winners claim pro-rata from the vault.
   Every step is a Solana transaction anyone can verify.

## Why CoinGecko is core, not decoration

- Market questions, strikes and expiries are generated from CoinGecko
  prices — remove the API and there is nothing to predict.
- The signal engine's inputs (24h momentum, turnover = volume/market-cap,
  trending rank) are all CoinGecko fields, chosen for long-tail assets
  where order-book data is thin but CoinGecko coverage is deep.
- Settlement oracle = CoinGecko price at expiry.
- The terminal UI credits CoinGecko on every screen ("Data by CoinGecko API").

## How it uses Solana

- Anchor program (devnet) with `create_market / buy_yes / buy_no / resolve /
  claim`; markets and positions are PDAs; the market PDA is the vault.
- Pool-ratio implied probability; pro-rata settlement; rent stays in vault.
- Program ID: `9prY6xSYLYmkyRYEE1vTyxy6RXy7Jf6BX6eZyk48QYfP`
- Program: https://explorer.solana.com/address/9prY6xSYLYmkyRYEE1vTyxy6RXy7Jf6BX6eZyk48QYfP?cluster=devnet
- Deployment transaction: https://explorer.solana.com/tx/5oPhioQAuPuCqwfNxFASaKKtGAj3wCyDjaYsWPBWftE5T6XvM9WBpcM6BuZ26Jn7Np9fJxAwo6HFBSZPFRjvtjGj?cluster=devnet
- Devnet only — no real money anywhere in the demo.

### Devnet proof (2026-12-11)

The deployed sBPF v3 program (223,504 bytes) completed a real devnet
lifecycle: market `9rcmLpF3xwmGsXDg3Ah3DnLuwQr9Ue4bhwougQEG2zaS`, YES pool
0.01 SOL, NO pool 0.005 SOL, resolved YES, and the winning claim paid out
about 0.014995 SOL after the claim transaction fee.

- Fund second trader (0.01 SOL): https://explorer.solana.com/tx/4jGF7Msd1zSu2DucAdzrPiVKSgZwDkWcaqqNnZkuruQCFwtHki55dsXFoXY2mRQFCEdrxNzR1xVZz45d4XwD4duw?cluster=devnet
- Create market: https://explorer.solana.com/tx/2ZMsomwiLVwr3vRCRv3LBis4YDdTUiYy9duXgkr2ypeRHnE6yJ3okGxEhX2TgTrX1R5Dk3kkiN8EJ5haKPcBftJD?cluster=devnet
- Buy YES (0.01 SOL): https://explorer.solana.com/tx/4RsUs1Ndt43JgcSVhHNgSQJ4oCiZVSnTuKSHFDmBzK3ZpwGKLi7sjkjjCuF3wAA5PVT3Gt2DZCBPGSWtN9Q79wT5?cluster=devnet
- Buy NO (0.005 SOL): https://explorer.solana.com/tx/d575hMiZPSKZvPqAWZT9BWpF2uqM1UTupz8JgYnBAx8rqLWNZJk5Wqerw3Mve61xm3SZAaYeTufX51ziYMhgns5?cluster=devnet
- Resolve YES: https://explorer.solana.com/tx/56qgCN1JxoT6ubVovM52Z5DLz2ZjbSFkQx6iWLJ64zWQy8c7uhtWmXLJBwpGRqWgcjwSWp3LFp22uDvFrny9kS7u?cluster=devnet
- Claim payout: https://explorer.solana.com/tx/4t4xPuHzWfRPx3Y7bzDq5DYUxXBT1ynqojYvWrzErVRFyW3T1WgA8VLojkeA8w613qVVs5Xf6Eq1Fi6B2BLVvpix?cluster=devnet

## Run it

```bash
# 1. Agent signals (live CoinGecko data, no key needed)
cd agent && npm install && npm run signals

# 2. Full on-chain cycle against the deployed devnet program
#    (the wallet needs only a small amount of devnet SOL for rent, trades, fees)
cd ../programs/milkfrog-oracle
RPC_URL=https://api.devnet.solana.com node e2e.mjs "Will SOL close above $58.60 today?" 58.6
# Or run the agent-driven CoinGecko signal cycle:
cd ../../agent && npm run onchain-demo

# 3. Local proof without devnet (in-process SVM, full lifecycle)
cd ../programs/milkfrog-oracle && node e2e-bankrun.mjs   # or e2e-litesvm.mjs

# 4. Terminal UI
cd ../../app && npm install && npm run dev
```

## Layout

- `agent/` — TypeScript agent: CoinGecko data layer, signal engine, chain layer
- `programs/milkfrog-oracle/` — Anchor binary prediction-market program + IDL + e2e proofs
- `app/` — Vite + React terminal (markets, implied probability, agent log)
- `scripts/` — ops helpers

## Status

Built during the hackathon window (Dec 1–15, 2026). Signal engine and
terminal working against live CoinGecko data; Anchor program deployed to
Solana devnet and the full lifecycle (create → buy YES/NO → resolve → claim,
payout verified) proven with finalized devnet transactions above.
