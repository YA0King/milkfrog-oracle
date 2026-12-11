// Client-side port of the agent's rule-based signal engine (same rules as agent/src/signal.ts).
import type { Quote } from "./coingecko";

export type Direction = "LONG" | "SHORT" | "NEUTRAL";

export interface Signal {
  symbol: string;
  price: number;
  change24h: number;
  direction: Direction;
  confidence: number;
  question: string;
}

function strike(price: number): number {
  const raw = price * 1.02;
  if (raw <= 0) return 0;
  const mag = Math.floor(Math.log10(raw));
  const factor = Math.pow(10, 2 - mag);
  return Math.round(raw * factor) / factor;
}

export function signalFor(q: Quote): Signal {
  let direction: Direction = "NEUTRAL";
  let confidence = 50;
  if (q.change24h >= 3) {
    direction = "LONG";
    confidence = 55 + Math.min(25, Math.round((q.change24h - 3) * 2));
  } else if (q.change24h <= -3) {
    direction = "SHORT";
    confidence = 55 + Math.min(25, Math.round((-q.change24h - 3) * 2));
  }
  if (Math.abs(q.change24h) >= 8) confidence = Math.max(40, confidence - 15);
  const s = strike(q.price);
  return {
    symbol: q.symbol,
    price: q.price,
    change24h: q.change24h,
    direction,
    confidence,
    question:
      direction === "SHORT"
        ? `${q.symbol} 收盘价会低于 $${s} 吗？`
        : `${q.symbol} 收盘价会高于 $${s} 吗？`,
  };
}
