/**
 * build_reviewed_zhuhai - dev 标定期辅助：拼装珠海系新校区的 school_alias_reviewed.d<N>.csv
 *
 * 来源五合一（优先级从高到低，先到先得不被后续覆盖；最后按 ⑤ 否决剔除）：
 *   ① 人工终审增量 school_review_filled.d<N>.csv（根目录·tracked，业务/Claude 复核确认，最高优先，可复现持久化）
 *   ② 珠峰基底 school_alias_reviewed.csv（人工复核）
 *   ③ 井岸基底 school_alias_reviewed.d113.csv（含珠峰超集 + d113-exact）
 *   ④ 本校区草稿 _data/school_alias_draft.d<N>.csv 的 auto 桶（conf≥0.85）
 *   ⑤ 否决列表 school_review_discard.d<N>.csv（根目录·tracked）：复核「放弃」项，合并后从结果剔除
 *
 * ⚠️ auto 桶（④）含 cn_contains/initials_exact 等 argmax-top1 匹配（可碰撞），prod 投产前须抽查同分/同码候选；
 *   复核「接受」走 ①filled、「放弃」走 ⑤discard（均 tracked 可复现）；**不可手改产物 reviewed.d<N>.csv — lessons #238**。
 *
 *   npx tsx scripts/migrate-legacy/_explore/build_reviewed_zhuhai.ts --dept=117
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const deptArg = process.argv.find((a) => a.startsWith("--dept="));
const DEPT = deptArg ? parseInt(deptArg.split("=")[1], 10) : NaN;
if (Number.isNaN(DEPT)) { console.error("❌ 需 --dept=N"); process.exit(1); }

const ROOT = join(process.cwd(), "scripts/migrate-legacy");
const norm = (s: string) => s.trim().replace(/\s+/g, "");

// normDirty → {name, level, note}
const m = new Map<string, { name: string; level: string; note: string }>();

// 读 dirty,matched_name,matched_level[,note] 型 CSV（基底/filled 同格式），先到先得
function loadCsv(file: string, tag: string): number {
  let txt: string;
  try { txt = readFileSync(file, "utf8"); } catch { return 0; }
  let added = 0;
  for (const line of txt.split("\n")) {
    if (!line || line.startsWith("#") || line.startsWith("dirty,")) continue;
    const [dirty, name, level] = line.split(",");
    if (!dirty || !name || !level) continue;
    const key = norm(dirty);
    if (!m.has(key)) { m.set(key, { name: name.trim(), level: level.trim(), note: tag }); added++; }
  }
  return added;
}
// ① 人工终审增量（最高优先）② + ③ 基底
// --no-base：跨城市校区（中山/东莞）无同城基底，珠海基底的珠海学校名在异城字典查无会触发
// 03_students fail-fast，故纯 auto+filled。
const noBase = process.argv.includes("--no-base");
const nFilled = loadCsv(join(ROOT, `school_review_filled.d${DEPT}.csv`), "review:filled");
const nZhufeng = noBase ? 0 : loadCsv(join(ROOT, "school_alias_reviewed.csv"), "base:zhufeng");
const nD113 = noBase ? 0 : loadCsv(join(ROOT, "school_alias_reviewed.d113.csv"), "base:d113");

// ⑤ 否决列表 school_review_discard.d<N>.csv（放根目录：_data/ 被 gitignore；人工复核认定「无可靠对应/同分歧义」→ 不映射，campusSchoolId=null）。
//    单列 dirty（可带 # 原因注释）。**复核「放弃」决策的可复现持久化源**——否则 draft auto 桶（④）会把放弃项重新拼回（lessons #238）。
const discardSet = new Set<string>();
try {
  for (const line of readFileSync(join(ROOT, `school_review_discard.d${DEPT}.csv`), "utf8").split("\n")) {
    if (!line || line.startsWith("#") || line.startsWith("dirty")) continue;
    const d = line.split(",")[0]?.trim();
    if (d) discardSet.add(norm(d));
  }
} catch { /* 无否决文件 = 不否决任何项 */ }

// ④ 草稿 auto 桶（仅补前面没有的）
const draft = readFileSync(join(ROOT, `_data/school_alias_draft.d${DEPT}.csv`), "utf8");
const re = /^"([^"]*)",([^,]*),([^,]*),"([^"]*)",([^,]*),([\-0-9.]+),(.*)$/;
let autoAdded = 0;
for (const line of draft.split("\n")) {
  if (!line || line.startsWith("dirty,")) continue;
  const mt = line.match(re);
  if (!mt) continue;
  const dirty = mt[1], matchedName = mt[4], matchedLevel = mt[5], conf = parseFloat(mt[6]), method = mt[7];
  if (conf < 0.85 || !matchedName) continue;
  const key = norm(dirty);
  if (m.has(key)) continue; // 高优先源已有
  m.set(key, { name: matchedName.trim(), level: matchedLevel.trim(), note: `auto:${method}:${conf.toFixed(2)}` });
  autoAdded++;
}

// ⑤ 剔除否决项：所有源合并后统一删，确保 filled/基底/auto 任一来源的该 dirty 都不进产物。
let discarded = 0;
for (const k of discardSet) if (m.delete(k)) discarded++;

// 写出（dirty 用 normDirty，loadAliasMap 会再 norm，幂等）
const out = join(ROOT, `school_alias_reviewed.d${DEPT}.csv`);
const head = [
  "dirty,matched_name,matched_level,note",
  `# dept ${DEPT} 学校脏名→SchoolDict 别名表【dev 标定期拼装】`,
  `# 来源：人工终审 ${nFilled} + 珠峰基底 ${nZhufeng} + d113 增量 ${nD113} + d${DEPT} 草稿 auto ${autoAdded} = ${m.size} 条（否决剔除 ${discarded}）`,
  `# ⚠️ prod 投产前须抽查 auto:* 类（cn_contains 子串 / initials_exact 首字母码 均 argmax-top1 可碰撞，lessons #238）；生成 _explore/build_reviewed_zhuhai.ts`,
];
const body = [...m.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([k, v]) => `${k},${v.name},${v.level},${v.note}`);
writeFileSync(out, head.concat(body).join("\n") + "\n", "utf8");
console.log(`✅ 写入 ${out}`);
console.log(`   人工终审 ${nFilled} + 珠峰基底 ${nZhufeng} + d113 增量 ${nD113} + d${DEPT} auto ${autoAdded} = 合计 ${m.size} 条（否决剔除 ${discarded}）`);
