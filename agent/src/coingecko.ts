// CoinGecko public API client — no key needed.
// Shared free tier: ~30 calls/min. We cache 30s and space calls out.
const BASE = "https://api.coingecko.com/api/v3";
const TIMEOUT_MS = 12_000;

export interface CoinQuote {
  id: string;
  symbol: string;
  price: number;
  change24h: number; // percent
  volume24h: number;
  marketCap: number;
  fetchedAt: string;
}

export interface TrendingCoin {
  id: string;
  symbol: string;
  name: string;
  marketCapRank: number | null;
  score: number; // 0 = top trending
}

async function fetchJson<T>(path: string): Promise<T> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(`${BASE}${path}`, {
      signal: ctrl.signal,
      headers: { accept: "application/json", "user-agent": "milkfrog-oracle/0.1" },
    });
    if (res.status === 429) throw new Error("coingecko 429 rate-limited");
    if (!res.ok) throw new Error(`coingecko ${res.status} ${path}`);
    return (await res.json()) as T;
  } finally {
    clearTimeout(t);
  }
}

// Coin id -> ticker (simple/price returns no symbol).
export const SYMBOLS: Record<string, string> = {
  solana: "SOL",
  bitcoin: "BTC",
  ethereum: "ETH",
  dogecoin: "DOGE",
  chainlink: "LINK",
  jupiter: "JUP",
  raydium: "RAY",
  bonk: "BONK",
  "pyth-network": "PYTH",
  jito: "JTO",
};
const cache = new Map<string, { at: number; data: unknown }>();
const CACHE_MS = 30_000;
async function cached<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.data as T;
  const data = await fn();
  cache.set(key, { at: Date.now(), data });
  return data;
}

export async function getPrices(ids: string[]): Promise<CoinQuote[]> {
  const q = ids.join(",");
  return cached(`prices:${q}`, async () => {
    const raw = await fetchJson<Record<string, { usd: number; usd_24h_change?: number; usd_24h_vol?: number; usd_market_cap?: number }>>(
      `/simple/price?ids=${encodeURIComponent(q)}&vs_currencies=usd&include_24hr_change=true&include_24hr_vol=true&include_market_cap=true`
    );
    return ids.map((id) => ({
      id,
      symbol: SYMBOLS[id] ?? id.toUpperCase(),
      price: raw[id]?.usd ?? NaN,
      change24h: raw[id]?.usd_24h_change ?? 0,
      volume24h: raw[id]?.usd_24h_vol ?? 0,
      marketCap: raw[id]?.usd_market_cap ?? 0,
      fetchedAt: new Date().toISOString(),
    }));
  });
}

export async function getMarkets(limit = 10): Promise<CoinQuote[]> {
  return cached(`markets:${limit}`, async () => {
    const raw = await fetchJson<
      Array<{ id: string; symbol: string; current_price: number; price_change_percentage_24h: number; total_volume: number; market_cap: number }>
    >(`/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=${limit}&page=1&sparkline=false&price_change_percentage=24h`);
    return raw.map((c) => ({
      id: c.id,
      symbol: c.symbol.toUpperCase(),
      price: c.current_price,
      change24h: c.price_change_percentage_24h ?? 0,
      volume24h: c.total_volume,
      marketCap: c.market_cap,
      fetchedAt: new Date().toISOString(),
    }));
  });
}

export async function getTrending(): Promise<TrendingCoin[]> {
  return cached("trending", async () => {
    const raw = await fetchJson<{ coins: Array<{ item: { id: string; symbol: string; name: string; market_cap_rank: number | null; score: number } }> }>(
      `/search/trending`
    );
    return raw.coins.map((c) => ({
      id: c.item.id,
      symbol: c.item.symbol.toUpperCase(),
      name: c.item.name,
      marketCapRank: c.item.market_cap_rank,
      score: c.item.score,
    }));
  });
}

// Ping: returns true if the public API answers.
export async function ping(): Promise<boolean> {
  try {
    await fetchJson<{ gecko_says: string }>(`/ping`);
    return true;
  } catch {
    return false;
  }
}
