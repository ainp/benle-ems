// 只读分析：基于 draft.freq + reviewed 命中集，算 114 学生级学校命中率 + 列未命中高频
import { readFileSync } from "node:fs";
import { join } from "node:path";
const ROOT = join(process.cwd(), "scripts/migrate-legacy");

const reviewedText = readFileSync(join(ROOT, "school_alias_reviewed.csv"), "utf8");
const reviewedDirty = new Set(
  reviewedText.split("\n")
    .filter((l) => l && !l.startsWith("#") && !l.startsWith("dirty,"))
    .map((l) => l.split(",")[0].trim())
);

const draftText = readFileSync(join(ROOT, "_data/school_alias_draft.csv"), "utf8");
const rows = draftText.split("\n").slice(1).filter(Boolean).map((l) => {
  const m = l.match(/^"([^"]*)",([^,]*),(\d+),/);
  if (!m) return null;
  return { dirty: m[1], level: m[2], freq: Number(m[3]), method: (l.split(",").pop() ?? "").trim() };
}).filter((r): r is { dirty: string; level: string; freq: number; method: string } => r !== null);

let total = 0, hit = 0, discard = 0;
const misses: { dirty: string; level: string; freq: number; method: string }[] = [];
for (const r of rows) {
  total += r.freq;
  if (r.method === "DISCARD") { discard += r.freq; continue; }
  if (reviewedDirty.has(r.dirty)) hit += r.freq;
  else misses.push(r);
}
misses.sort((a, b) => b.freq - a.freq);
const denom = total - discard;
console.log(`distinct 脏名 = ${rows.length} | reviewed 条目 = ${reviewedDirty.size}`);
console.log(`有校名学生 ≈ ${total}（其中噪声 DISCARD = ${discard}）`);
console.log(`reviewed 命中学生 = ${hit} / 有效 ${denom} = ${(hit / denom * 100).toFixed(1)}%`);
console.log(`\n未命中脏名（freq 降序，freq>=2，这些是"做透"的目标）：`);
for (const m of misses.filter((x) => x.freq >= 2)) {
  console.log(`  ${String(m.freq).padStart(3)} 人  ${m.dirty}  [${m.method}]`);
}
const lowFreqMiss = misses.filter((x) => x.freq < 2).length;
console.log(`\n另有 ${lowFreqMiss} 个 freq=1 的零散未命中脏名（长尾，异步处理）`);
