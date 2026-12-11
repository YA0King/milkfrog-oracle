import { useEffect, useState } from "react";
import { fetchQuotes, type Quote } from "./lib/coingecko";
import { signalFor, type Signal } from "./lib/signal";
import "./App.css";

interface Decision {
  symbol: string;
  price: number;
  change24h: number;
  direction: string;
  confidence: number;
  question: string;
  reasons: string[];
  at: string;
}

function fmtPrice(p: number): string {
  if (p >= 1000) return "$" + p.toLocaleString("en-US", { maximumFractionDigits: 0 });
  if (p >= 1) return "$" + p.toFixed(2);
  return "$" + p.toPrecision(3);
}

export default function App() {
  const [quotes, setQuotes] = useState<Quote[]>([]);
  const [signals, setSignals] = useState<Signal[]>([]);
  const [decisions, setDecisions] = useState<Decision[]>([]);
  const [error, setError] = useState("");
  const [updatedAt, setUpdatedAt] = useState("");

  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const qs = await fetchQuotes();
        if (!alive) return;
        setQuotes(qs);
        setSignals(qs.map(signalFor).sort((a, b) => b.confidence - a.confidence));
        setUpdatedAt(new Date().toLocaleTimeString("zh-CN"));
        setError("");
      } catch (e) {
        if (alive) setError((e as Error).message);
      }
    };
    load();
    const t = setInterval(load, 60_000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, []);

  useEffect(() => {
    fetch("decisions.json")
      .then((r) => (r.ok ? r.json() : []))
      .then((d: Decision[]) => setDecisions(Array.isArray(d) ? d.slice(-30).reverse() : []))
      .catch(() => setDecisions([]));
  }, []);

  return (
    <div className="app">
      <header>
        <h1>🐸 MilkFrog Oracle</h1>
        <p className="sub">预测市场 AI Agent · Solana devnet · 数据来源 CoinGecko API</p>
        <p className="meta">
          {updatedAt ? `实时价更新于 ${updatedAt}（60 秒刷新）` : "加载中…"} {error && `· 数据错误：${error}`}
        </p>
      </header>

      <section>
        <h2>市场列表（实时价 + Agent 信号）</h2>
        <table>
          <thead>
            <tr>
              <th>币种</th>
              <th>价格</th>
              <th>24h</th>
              <th>信号</th>
              <th>置信</th>
              <th>预测问题</th>
            </tr>
          </thead>
          <tbody>
            {signals.map((s) => (
              <tr key={s.symbol}>
                <td><b>{s.symbol}</b></td>
                <td>{fmtPrice(s.price)}</td>
                <td className={s.change24h >= 0 ? "up" : "down"}>
                  {s.change24h >= 0 ? "+" : ""}
                  {s.change24h.toFixed(2)}%
                </td>
                <td><span className={`badge ${s.direction.toLowerCase()}`}>{s.direction}</span></td>
                <td>{s.confidence}</td>
                <td>{s.question}</td>
              </tr>
            ))}
            {signals.length === 0 && (
              <tr>
                <td colSpan={6}>加载中…（若持续无数据，检查网络或 CoinGecko 限流）</td>
              </tr>
            )}
          </tbody>
        </table>
      </section>

      <section>
        <h2>Agent 活动日志</h2>
        {decisions.length === 0 ? (
          <p className="muted">暂无决策记录。Agent 每次出信号会写入 logs/decisions.jsonl，运行 scripts/sync-decisions.mjs 同步到此。</p>
        ) : (
          <ul className="log">
            {decisions.map((d, i) => (
              <li key={i}>
                <span className="time">{new Date(d.at).toLocaleTimeString("zh-CN")}</span>{" "}
                <b>{d.symbol}</b> {d.direction}（置信 {d.confidence}）· {d.question} ·{" "}
                <span className="muted">{d.reasons.join("；")}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section>
        <h2>链上市场（devnet）</h2>
        <p className="muted">Anchor 程序部署中——12 月 3 日上 devnet 后，这里显示真实市场地址、AMM 价格与持仓盈亏。</p>
      </section>

      <footer>Data by CoinGecko API · MilkFrog Oracle · devnet only，演示用途，不构成投资建议</footer>
    </div>
  );
}
