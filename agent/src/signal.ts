// Rule-based signal engine v1 — deterministic, testable, demo-safe.
// Inputs: CoinGecko quote (+ optional trending rank). No LLM in the loop;
// the LLM (DeepSeek) only writes the market question / reasoning text later,
// and a failure there falls back to template text without blocking signals.

import type { CoinQuote } from "./coingecko.js";

export type Direction = "LONG" | "SHORT" | "NEUTRAL";

export interface Signal {
  coin: string;
  symbol: string;
  price: number;
  change24h: number;
  direction: Direction;
  confidence: number; // 0-100
  reasons: string[];
  strike: number; // YES/NO market strike price
  question: string; // template market question (LLM may rewrite later)
  volatility: "low" | "medium" | "high";
  trending: boolean;
  at: string;
}

const MOMENTUM_STRONG = 3; // |24h change| % that counts as a trend
const MOMENTUM_EXTREME = 8; // |24h change| % that counts as high volatility

function roundStrike(price: number): number {
  // Strike = current price * 1.02, rounded to 3 significant figures
  // (works for $60k BTC and $0.00017 JUP alike).
  const raw = price * 1.02;
  if (raw <= 0) return 0;
  const mag = Math.floor(Math.log10(raw));
  const factor = Math.pow(10, 2 - mag);
  return Math.round(raw * factor) / factor;
}

export function evaluate(q: CoinQuote, trendingIds: Set<string> = new Set()): Signal {
  const reasons: string[] = [];
  const isTrending = trendingIds.has(q.id);
  const abs = Math.abs(q.change24h);
  const volatility: Signal["volatility"] = abs >= MOMENTUM_EXTREME ? "high" : abs >= MOMENTUM_STRONG ? "medium" : "low";

  let direction: Direction = "NEUTRAL";
  let confidence = 50;

  if (q.change24h >= MOMENTUM_STRONG) {
    direction = "LONG";
    confidence = 55 + Math.min(25, Math.round((q.change24h - MOMENTUM_STRONG) * 2));
    reasons.push(`24h +${q.change24h.toFixed(2)}%，动量向上`);
  } else if (q.change24h <= -MOMENTUM_STRONG) {
    direction = "SHORT";
    confidence = 55 + Math.min(25, Math.round((-q.change24h - MOMENTUM_STRONG) * 2));
    reasons.push(`24h ${q.change24h.toFixed(2)}%，动量向下`);
  } else {
    reasons.push(`24h ${q.change24h.toFixed(2)}%，无明确方向`);
  }

  if (volatility === "high") {
    confidence = Math.max(40, confidence - 15);
    reasons.push(`波动大（|24h| ${abs.toFixed(1)}%），置信度下调`);
  }
  if (isTrending) {
    confidence = Math.min(90, confidence + 10);
    reasons.push("在 CoinGecko trending 榜上，关注度高");
  }
  if (q.volume24h > 0 && q.marketCap > 0) {
    const turnover = q.volume24h / q.marketCap;
    if (turnover > 0.3) reasons.push(`换手率高（24h 量/市值 ${(turnover * 100).toFixed(0)}%）`);
  }

  const strike = roundStrike(q.price);
  const sym = q.symbol.toUpperCase();
  const question =
    direction === "LONG"
      ? `${sym} 收盘价会高于 $${strike} 吗？`
      : direction === "SHORT"
        ? `${sym} 收盘价会低于 $${strike} 吗？`
        : `${sym} 收盘价会高于 $${strike} 吗？`;

  return {
    coin: q.id,
    symbol: sym,
    price: q.price,
    change24h: q.change24h,
    direction,
    confidence,
    reasons,
    strike,
    question,
    volatility,
    trending: isTrending,
    at: new Date().toISOString(),
  };
}

export function evaluateAll(quotes: CoinQuote[], trendingIds: Set<string> = new Set()): Signal[] {
  return quotes
    .filter((q) => Number.isFinite(q.price))
    .map((q) => evaluate(q, trendingIds))
    .sort((a, b) => b.confidence - a.confidence);
}
