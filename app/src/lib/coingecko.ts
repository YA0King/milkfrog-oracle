// Client-side CoinGecko fetch (public API, CORS allows browser calls).
export interface Quote {
  id: string;
  symbol: string;
  price: number;
  change24h: number;
  volume24h: number;
}

export const WATCH: Array<{ id: string; symbol: string }> = [
  { id: "solana", symbol: "SOL" },
  { id: "bitcoin", symbol: "BTC" },
  { id: "ethereum", symbol: "ETH" },
  { id: "dogecoin", symbol: "DOGE" },
  { id: "chainlink", symbol: "LINK" },
  { id: "jupiter", symbol: "JUP" },
  { id: "raydium", symbol: "RAY" },
  { id: "bonk", symbol: "BONK" },
  { id: "pyth-network", symbol: "PYTH" },
];

export async function fetchQuotes(): Promise<Quote[]> {
  const ids = WATCH.map((w) => w.id).join(",");
  const res = await fetch(
    `https://api.coingecko.com/api/v3/simple/price?ids=${encodeURIComponent(ids)}&vs_currencies=usd&include_24hr_change=true&include_24hr_vol=true`
  );
  if (!res.ok) throw new Error(`CoinGecko ${res.status}`);
  const raw = await res.json();
  return WATCH.map((w) => ({
    id: w.id,
    symbol: w.symbol,
    price: raw[w.id]?.usd ?? NaN,
    change24h: raw[w.id]?.usd_24h_change ?? 0,
    volume24h: raw[w.id]?.usd_24h_vol ?? 0,
  })).filter((q) => Number.isFinite(q.price));
}
