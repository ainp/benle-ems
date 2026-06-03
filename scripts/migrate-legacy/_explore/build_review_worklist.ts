/**
 * build_review_worklist - 生成校区学校别名【人工复核工作表】（low + none 桶）
 *
 * 从 03b 草稿提取待复核两类，按 freq（覆盖学生数）降序排，附机器初判，留空「终审」列供业务填：
 *   · low  桶（0<conf<0.85，有候选）：核对候选是否正确
 *   · none 桶（conf=0，无候选）：人工查字典找对应 / 确认无对应
 * discard（噪声 ZW/QS 等）不列入。
 *
 * 输出 _data/school_review_worklist.d<N>.csv（freq 降序，高性价比优先复核）。
 * 终审规则：在「终审规范名」列填 SchoolDict 规范名（确认候选则照填候选），留空=放弃该脏名（campusSchoolId=null）。
 *
 *   npx tsx scripts/migrate-legacy/_explore/build_review_worklist.ts --dept=117
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const deptArg = process.argv.find((a) => a.startsWith("--dept="));
const DEPT = deptArg ? parseInt(deptArg.split("=")[1], 10) : NaN;
if (Number.isNaN(DEPT)) { console.error("❌ 需 --dept=N"); process.exit(1); }

const ROOT = join(process.cwd(), "scripts/migrate-legacy");
const draft = readFileSync(join(ROOT, `_data/school_alias_draft.d${DEPT}.csv`), "utf8");
const re = /^"([^"]*)",([^,]*),([^,]*),"([^"]*)",([^,]*),([\-0-9.]+),(.*)$/;

interface Row { dirty: string; level: string; freq: number; cand: string; candLevel: string; conf: number; method: string; bucket: "low" | "none"; }
const rows: Row[] = [];
for (const line of draft.split("\n")) {
  if (!line || line.startsWith("dirty,")) continue;
  const mt = line.match(re);
  if (!mt) continue;
  const dirty = mt[1], level = mt[2], freq = parseInt(mt[3], 10), cand = mt[4], candLevel = mt[5], conf = parseFloat(mt[6]), method = mt[7];
  if (method === "DISCARD") continue;
  if (conf >= 0.85) continue; // auto 已入库
  rows.push({ dirty, level, freq, cand, candLevel, conf, method, bucket: conf > 0 ? "low" : "none" });
}
rows.sort((a, b) => b.freq - a.freq);

// 机器初判提示
const hint = (r: Row): string => {
  if (r.bucket === "none") return "无候选·人工查字典";
  if (r.method.startsWith("cn_contains")) return "中文包含·核对核心名一致";
  if (r.method.startsWith("initials_subseq")) return "缩写子序列·核对拼音首字母";
  if (r.method.startsWith("fullpy")) return "全拼包含·核对";
  return "需确认";
};

const out = join(ROOT, `_data/school_review_worklist.d${DEPT}.csv`);
const head = [
  "dirty,level,freq(学生数),候选学校,候选level,method,conf,机器初判,终审规范名(填SchoolDict名/留空=放弃)",
  `# dept ${DEPT} 学校别名复核工作表：low(有候选,核对) + none(无候选,人工查) 共 ${rows.length} 条，按学生数降序`,
];
const body = rows.map((r) =>
  `${r.dirty},${r.level},${r.freq},${r.cand},${r.candLevel},${r.method},${r.conf.toFixed(2)},${hint(r)},`
);
writeFileSync(out, head.concat(body).join("\n") + "\n", "utf8");

const lowRows = rows.filter((r) => r.bucket === "low");
const noneRows = rows.filter((r) => r.bucket === "none");
const sum = (rs: Row[]) => rs.reduce((a, r) => a + r.freq, 0);
console.log(`✅ 写入 ${out}`);
console.log(`   low  桶 ${lowRows.length} 条（有候选），覆盖学生 ${sum(lowRows)} 名`);
console.log(`   none 桶 ${noneRows.length} 条（无候选），覆盖学生 ${sum(noneRows)} 名`);
console.log(`   → 复核全采纳的命中上限增量：+${sum(rows)} 名（low ${sum(lowRows)} + none ${sum(noneRows)}）`);
