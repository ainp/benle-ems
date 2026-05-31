/**
 * 03b_build_school_alias - 学校脏名 → SchoolDict 别名映射器（Phase 3）
 *
 * 用 pinyin 反向匹配：把规范名转拼音缩写/全拼，匹配脏名（ZHZFSYXX→珠峰实验小学；
 * 武汉为 CamelCase 全拼 WuHanShi...→走 fullpy 分支）。
 * 输出 _data/school_alias_draft[.d<dept>].csv 供人工审核；高置信自动用，低置信/未匹配标 NEED_REVIEW。
 *
 *   npx tsx scripts/migrate-legacy/03b_build_school_alias.ts            # 默认 114 珠海
 *   npx tsx scripts/migrate-legacy/03b_build_school_alias.ts --dept=122 # 武汉中南（city 取自 campus-config）
 */
import "dotenv/config";
import { config } from "dotenv";
import mysql from "mysql2/promise";
import { PrismaClient } from "@prisma/client";
import { pinyin } from "pinyin-pro";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { getCampusConfig } from "./campus-config";
config({ path: ".env.development.local" });

// --dept 参数化：city 取自 campus-config（SchoolDict 按城市匹配），默认 114 珠海
const deptArg = process.argv.find((a) => a.startsWith("--dept="));
const DEPT = deptArg ? parseInt(deptArg.split("=")[1], 10) : 114;
const CFG = getCampusConfig(DEPT);
const CITY = CFG.city;
const deptSuffix = DEPT === 114 ? "" : `.d${DEPT}`;
const FIELDS: { col: string; level: string }[] = [
  { col: "nursery_school", level: "幼儿园" },
  { col: "primary_school", level: "小学" },
  { col: "middle_school", level: "初中" },
];

const initials = (s: string) =>
  pinyin(s, { pattern: "first", type: "array", toneType: "none" }).join("").toUpperCase().replace(/[^A-Z]/g, "");
const fullpy = (s: string) =>
  pinyin(s, { type: "array", toneType: "none" }).join("").toLowerCase().replace(/[^a-z]/g, "");
const norm = (s: string) => s.trim().replace(/\s+/g, "");
// 去行政前缀（珠海市/XX区/XX镇）+ 学段后缀，取核心
const core = (name: string) =>
  name.replace(/^珠海市?/, "").replace(/^[一-龥]{1,4}区/, "").replace(/[一-龥]{1,4}镇/, "")
    .replace(/(幼儿园|小学|初级中学|中学|学校|实验学校)$/, "");

interface Cand { name: string; level: string; city: string; full: string; noPrefix: string; py: string; chinese: string; coreChinese: string; }

async function main() {
  // 1. 规范字典（dev，珠海部分与 prod 一致）
  const prisma = new PrismaClient({ datasourceUrl: process.env.DIRECT_URL });
  const dicts = await prisma.schoolDict.findMany({ where: { city: CITY }, select: { name: true, level: true, city: true } });
  await prisma.$disconnect();
  const byLevel = new Map<string, Cand[]>();
  for (const d of dicts) {
    const c: Cand = {
      name: d.name, level: d.level, city: d.city,
      full: initials(d.name), noPrefix: initials(d.name.replace(/^珠海市?/, "")),
      py: fullpy(d.name), chinese: d.name, coreChinese: core(d.name),
    };
    if (!byLevel.has(d.level)) byLevel.set(d.level, []);
    byLevel.get(d.level)!.push(c);
  }
  console.log(`SchoolDict ${CITY}:`, [...byLevel].map(([l, a]) => `${l}=${a.length}`).join(" "));
  if (dicts.length === 0) {
    throw new Error(`目标库无 city="${CITY}" 的 SchoolDict（dept=${DEPT}）。请先为该城市导入学校字典再生成别名草稿。`);
  }

  // 2. 旧库脏名（按字段→level）
  const conn = await mysql.createConnection({
    host: process.env.LEGACY_DB_HOST, port: parseInt(process.env.LEGACY_DB_PORT || "3306"),
    user: process.env.LEGACY_DB_USER, password: process.env.LEGACY_DB_PASSWORD,
    database: process.env.LEGACY_DB_NAME, charset: "utf8mb4", connectTimeout: 15000,
  });
  const sub = `SELECT student_id FROM student_student_dept WHERE dept_id=${DEPT} AND deleted=0`;

  // 子序列匹配：a 是否为 b 的子序列（非连续）
  const isSub = (a: string, b: string) => { let i = 0; for (let k = 0; k < b.length && i < a.length; k++) if (b[k] === a[i]) i++; return i === a.length; };
  const NOISE = new Set(["ZW", "QS", "WU", "WJ", "无", "暂无", "没有", "无无"]);

  const rows: string[] = ["dirty,level,freq,matched_name,matched_level,confidence,method"];
  const stat: Record<string, number> = {};
  for (const { col, level } of FIELDS) {
    const [dirties] = await conn.query<any[]>(
      `SELECT ${col} d, COUNT(*) n FROM student_detail WHERE student_id IN (${sub}) AND deleted=0
       AND ${col} IS NOT NULL AND ${col}<>'' GROUP BY ${col} ORDER BY n DESC`);
    for (const r of dirties) {
      const dirty = norm(String(r.d));
      const up = dirty.toUpperCase().replace(/[^A-Z]/g, "");
      const low = dirty.toLowerCase().replace(/[^a-z]/g, "");
      const hasCJK = /[一-龥]/.test(dirty);
      // 噪声丢弃
      if (NOISE.has(dirty.toUpperCase()) || (!hasCJK && up.length <= 2)) {
        rows.push(`"${dirty}",${level},${r.n},"",,-1.00,DISCARD`);
        stat.discard = (stat.discard || 0) + 1;
        continue;
      }
      let best = { name: "", lv: "", conf: 0, method: "none" };
      const better = (name: string, lv: string, conf: number, method: string) => { if (conf > best.conf) best = { name, lv, conf, method }; };
      const tryMatch = (cands: Cand[], pen: number) => {
        for (const c of cands) {
          if (hasCJK) {
            if (c.chinese === dirty) better(c.name, c.level, 0.99 - pen, "cn_exact");
            else if (c.chinese.includes(dirty) || (c.coreChinese.length >= 2 && dirty.includes(c.coreChinese))) better(c.name, c.level, 0.9 - pen, "cn_contains");
          } else if (up.length >= 4 && !/[a-z]/.test(dirty)) {
            if (up === c.full || up === c.noPrefix) better(c.name, c.level, 0.95 - pen, "initials_exact");
            else if (isSub(up, c.full) && up.length / c.full.length >= 0.45) better(c.name, c.level, 0.72 - pen, "initials_subseq");
            else if (isSub(up, c.noPrefix) && up.length / c.noPrefix.length >= 0.5) better(c.name, c.level, 0.7 - pen, "initials_subseq_np");
          } else if (low.length >= 4) {
            if (c.py === low) better(c.name, c.level, 0.9 - pen, "fullpy_exact");
            else if (c.py.includes(low) || low.includes(c.py)) better(c.name, c.level, 0.68 - pen, "fullpy_contains");
          }
        }
      };
      tryMatch(byLevel.get(level) || [], 0); // 同 level 优先
      if (best.conf < 0.85) for (const [lv, cs] of byLevel) if (lv !== level) tryMatch(cs, 0.1); // 跨 level 兜底（九年一贯"学校"）

      const bucket = best.conf >= 0.85 ? "auto" : best.conf > 0 ? "low_review" : "none_review";
      stat[bucket] = (stat[bucket] || 0) + 1;
      const method = best.conf >= 0.85 ? best.method : best.conf > 0 ? best.method + "_REVIEW" : "NONE_REVIEW";
      rows.push(`"${dirty}",${level},${r.n},"${best.name}",${best.lv},${best.conf.toFixed(2)},${method}`);
    }
  }
  await conn.end();

  const out = join(process.cwd(), `scripts/migrate-legacy/_data/school_alias_draft${deptSuffix}.csv`);
  writeFileSync(out, rows.join("\n"), "utf8");
  console.log(`\n草稿写入 ${out}（dept=${DEPT} / city=${CITY} / ${rows.length - 1} 个脏名）`);
  console.log("匹配统计:", JSON.stringify(stat), "（auto=高置信自动用 / low_review+none_review=需人工审核）");
}
main().catch((e) => { console.error("❌", e.message); process.exit(1); });
