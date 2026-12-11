// Sync agent decisions log -> frontend public data.
// Reads agent/logs/decisions.jsonl, writes app/public/decisions.json (latest 200).
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = join(root, "agent", "logs", "decisions.jsonl");
const dstDir = join(root, "app", "public");
const dst = join(dstDir, "decisions.json");

if (!existsSync(src)) {
  console.log("no decisions log yet, writing empty list");
  mkdirSync(dstDir, { recursive: true });
  writeFileSync(dst, "[]");
  process.exit(0);
}
const lines = readFileSync(src, "utf8").split("\n").filter(Boolean);
const rows = lines.slice(-200).map((l) => JSON.parse(l));
mkdirSync(dstDir, { recursive: true });
writeFileSync(dst, JSON.stringify(rows, null, 2));
console.log(`synced ${rows.length} decisions -> app/public/decisions.json`);
