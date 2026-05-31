/**
 * 06b_build_course_merge - 课程聚合草稿生成（两段式第一段，类比 03b 学校别名）
 *
 * 旧芋道 product_spu = 逻辑课程 × 年 × 季 的笛卡尔展开。本脚本把课程类 spu 按
 * "(分类 + 去年季前缀的课程名)" 聚合，生成草稿 CSV 供人工复核：
 *   - 剥离规则只去【开头的"年+季"前缀】（旧库命名惯例 "2024寒XXX"），
 *     保留名字主体里的季节词，避免把"NLP夏令营/冬令营"错并成一类。
 *   - season/year 优先取 season_tag（"2024_winter"），name 前缀作兜底。
 *   - 输出按 merge_group 聚拢，group_size>1 即建议合并，供人工一眼复核。
 *
 * 只读旧库 + 本地写 CSV，零风险，不碰任何 prod/dev 库。
 *   npx tsx scripts/migrate-legacy/06b_build_course_merge.ts
 */
import { getLegacyConn } from "./lib/etl";
import { writeFileSync, mkdirSync, existsSync } from "node:fs";
import { join } from "node:path";

const COURSE_CATS = new Set([67, 68, 73, 71, 80, 79, 72, 78, 76]); // 与 06_products 一致

/** 剥离开头"年+季"前缀 + 括号注释 → 逻辑课程名（保留主体季节词如"夏令营"）*/
function stripSeasonPrefix(raw: string): string {
  let s = String(raw || "").trim();
  // 去开头年季前缀（多种历史写法）
  s = s
    .replace(/^20\d{2}\s*年?\s*[寒春夏暑秋冬]?\s*(期|季)?/, "") // 2024寒 / 2024年暑期 / 2024春季
    .replace(/^\d{2}\s*-\s*\d{2}\s*年/, "") // 26-27年
    .replace(/^\d{2}\s*年\s*[春夏秋冬]?\s*季?/, "") // 26年春季 / 27年
    .replace(/^[寒春夏暑秋冬]\s*(期|季)?/, ""); // 兜底：纯季节开头
  // 去括号注释（下架/初始样板/测试等）
  s = s.replace(/（[^）]*）|\([^)]*\)/g, "");
  return s.trim();
}

/** "2024_winter" → { season, year }；name 前缀兜底 */
function extractSeasonYear(seasonTag: string | null, name: string): { season: string; year: string } {
  let year = "", season = "";
  const tag = String(seasonTag || "");
  const ym = tag.match(/(\d{4})/);
  if (ym) year = ym[1];
  const sm = tag.toLowerCase().match(/(spring|summer|autumn|fall|winter)/);
  if (sm) season = sm[1] === "fall" ? "autumn" : sm[1];
  // 兜底：从 name 前缀提取
  if (!year) {
    const nm = String(name).match(/^(20\d{2})/) || String(name).match(/^(\d{2})年/);
    if (nm) year = nm[1].length === 2 ? "20" + nm[1] : nm[1];
  }
  if (!season) {
    const ns = String(name).match(/^20?\d{2}\s*年?\s*([寒春夏暑秋冬])/);
    const map: Record<string, string> = { 寒: "winter", 春: "spring", 夏: "summer", 暑: "summer", 秋: "autumn", 冬: "winter" };
    if (ns) season = map[ns[1]] || "";
  }
  return { season, year };
}

function csvCell(v: unknown): string {
  const s = v == null ? "" : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

async function main() {
  const legacy = await getLegacyConn();
  const [cats] = await legacy.query<any[]>(`SELECT id, name FROM product_category WHERE deleted=0`);
  const catName = new Map<number, string>(cats.map((c) => [Number(c.id), String(c.name)]));
  const [spus] = await legacy.query<any[]>(`SELECT id, name, category_id, season_tag, status, market_price, price FROM product_spu WHERE deleted=0 ORDER BY id`);
  // 每个 spu 的 sku 数 + 课时范围
  const [skus] = await legacy.query<any[]>(`SELECT spu_id, period FROM product_sku WHERE deleted=0`);
  await legacy.end();

  const skuAgg = new Map<number, { n: number; periods: Set<number> }>();
  for (const k of skus) {
    const sid = Number(k.spu_id);
    const a = skuAgg.get(sid) || { n: 0, periods: new Set<number>() };
    a.n++;
    if (k.period != null) a.periods.add(Math.round(Number(k.period)));
    skuAgg.set(sid, a);
  }

  // 仅课程类 spu
  type Row = {
    spuId: number; categoryId: number; categoryName: string; original: string;
    logical: string; season: string; year: string; status: number;
    skuCount: number; periods: string; mktPrice: number; price: number; group: string;
  };
  const rows: Row[] = [];
  for (const s of spus) {
    const cid = Number(s.category_id);
    if (!COURSE_CATS.has(cid)) continue; // 非课程类（教辅/押金/券/测试）跳过
    const logical = stripSeasonPrefix(s.name) || "(空名)";
    const { season, year } = extractSeasonYear(s.season_tag, s.name);
    const agg = skuAgg.get(Number(s.id));
    rows.push({
      spuId: Number(s.id), categoryId: cid, categoryName: catName.get(cid) || String(cid),
      original: String(s.name), logical, season, year, status: Number(s.status),
      skuCount: agg?.n || 0, periods: agg ? [...agg.periods].sort((a, b) => a - b).join("/") : "",
      mktPrice: Number(s.market_price) || 0, price: Number(s.price) || 0,
      group: `${cid}|${logical}`,
    });
  }

  // 统计每组大小
  const groupSize = new Map<string, number>();
  for (const r of rows) groupSize.set(r.group, (groupSize.get(r.group) || 0) + 1);

  // 按 (组大小降序, 组名, 年, 季) 排序，合并候选聚拢在最前
  const seasonOrder: Record<string, number> = { spring: 1, summer: 2, autumn: 3, winter: 4, "": 9 };
  rows.sort((a, b) => {
    const gs = (groupSize.get(b.group)! - groupSize.get(a.group)!);
    if (gs) return gs;
    if (a.group !== b.group) return a.group < b.group ? -1 : 1;
    if (a.year !== b.year) return a.year < b.year ? -1 : 1;
    return (seasonOrder[a.season] || 9) - (seasonOrder[b.season] || 9);
  });

  // 写 CSV：reviewed 列留给人工改（suggested_course_name / decision）
  const header = [
    "merge_group", "group_size", "suggested_course_name", "decision",
    "spu_id", "category_name", "original_name", "season", "year",
    "status", "sku_count", "periods", "market_price", "price",
  ];
  const lines = [header.join(",")];
  for (const r of rows) {
    lines.push([
      r.group, groupSize.get(r.group), r.logical,
      (groupSize.get(r.group)! > 1 ? "merge" : "keep"), // 预填建议：多年季→merge 单条→keep；人工改异议项（split/drop）
      r.spuId, r.categoryName, r.original, r.season, r.year,
      r.status, r.skuCount, r.periods, r.mktPrice, r.price,
    ].map(csvCell).join(","));
  }

  const dir = join(process.cwd(), "scripts/migrate-legacy/_data");
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  const out = join(dir, "course_merge_draft.csv");
  writeFileSync(out, lines.join("\n") + "\n", "utf8");

  // 控制台摘要
  const groups = [...groupSize.entries()].sort((a, b) => b[1] - a[1]);
  const multi = groups.filter(([, n]) => n > 1);
  console.log(`\n课程类 spu = ${rows.length} 条 → 聚合成 ${groups.length} 个逻辑课程组`);
  console.log(`其中 ${multi.length} 组是"多年季合并"候选（group_size>1），${groups.length - multi.length} 组单条独立：\n`);
  for (const [g, n] of multi) {
    const sample = rows.filter((r) => r.group === g);
    const yrs = [...new Set(sample.map((r) => `${r.year || "?"}${r.season || ""}`))].join(" ");
    console.log(`  ×${n}  ${g.split("|")[1].padEnd(16)} [${sample[0].categoryName}]  课时=${[...new Set(sample.map(r=>r.periods))].join(",")}  年季: ${yrs}`);
  }
  console.log(`\n✅ 草稿已写出: ${out}`);
  console.log(`   复核方式：打开 CSV，看 group_size>1 的组，在 decision 列填 keep/merge/split/drop，必要时改 suggested_course_name。`);
}

main().catch((e) => { console.error("❌", e.message); process.exit(1); });
