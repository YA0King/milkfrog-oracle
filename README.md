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
- Program ID: `BrYGJUHXj6rtaGsM6YBr3P62U2dvjGTDVyNPt54J7Ar9`
- Devnet only — no real money anywhere in the demo.

## Run it

```bash
# 1. Agent signals (live CoinGecko data, no key needed)
cd agent && npm install && npm run signals

# 2. Full on-chain cycle on devnet (needs devnet SOL in the wallet:
#    https://faucet.solana.com, GitHub login, ~2 SOL to deploy)
cd ../programs/milkfrog-oracle
solana program deploy target/deploy/milkfrog_oracle.so \
  --program-id target/deploy/milkfrog_oracle-keypair.json --url devnet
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
terminal working against live CoinGecko data; Anchor program compiled and
full lifecycle (create → buy YES/NO → resolve → claim, payout verified)
proven in a local SVM; devnet deployment pending faucet funds.
