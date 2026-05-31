/**
 * 06e_explore_60 - 探查旧库「60节」课程的真实业务形态（只读，零写操作）
 *
 * 目的：判断旧系统 period=60 的课到底是「单季连上60节」还是「两季各30节」，
 *   为新 multi-seasonal 规格的覆盖决策提供硬证据。
 *   ⚠️ 旧库只读，严禁任何写操作。
 *
 *   npx tsx scripts/migrate-legacy/06e_explore_60.ts
 */
import { getLegacyConn } from "../lib/etl";

async function main() {
  const c = await getLegacyConn();
  const db = process.env.LEGACY_DB_NAME!;
  console.log("✅ 已连接旧库（只读）\n");

  // 0. 旧库有哪些「排课/班级/课时/考勤」相关表（找跨季上课的证据源）
  console.log("===== 排课/班级/课时/考勤 相关表 =====");
  const [tables] = await c.query<any[]>(
    `SELECT table_name n, table_rows r, table_comment cc FROM information_schema.tables
     WHERE table_schema=? AND (table_name LIKE '%class%' OR table_name LIKE '%course%'
       OR table_name LIKE '%schedul%' OR table_name LIKE '%lesson%' OR table_name LIKE '%attend%'
       OR table_name LIKE '%sign%' OR table_name LIKE '%consum%' OR table_name LIKE '%charge%')
     ORDER BY table_name`, [db]);
  for (const t of tables) console.log(`  ${String(t.n).padEnd(34)} ~${t.r} 行  ${t.cc || ""}`);

  // 1. period=60 的 SKU 定义（名称/properties/季节标签/挂哪门 spu）
  console.log("\n===== period=60 的 product_sku 定义（前 40）=====");
  const [skus60] = await c.query<any[]>(
    `SELECT k.id sku_id, k.spu_id, k.name skuname, k.properties, k.period, k.price, k.market_price,
            s.name spuname, s.season_tag
     FROM product_sku k JOIN product_spu s ON k.spu_id=s.id
     WHERE k.deleted=0 AND k.period=60 ORDER BY s.name LIMIT 40`);
  for (const k of skus60) {
    console.log(`  spu[${k.spu_id}] season_tag=${String(k.season_tag||"null").padEnd(14)} 《${k.spuname}》`);
    console.log(`     sku[${k.sku_id}] "${k.skuname||""}" period=${k.period} 价${k.price}/${k.market_price} props=${k.properties||""}`);
  }
  console.log(`  ... period=60 SKU 共 ${skus60.length} 条（截前40）`);

  // 2. 60节 SKU 的 properties 维度名（芋道 SKU 规格属性，可能含"季节/期数"）
  console.log("\n===== product_property / value（SKU 规格维度，看是否有季节/期数维度）=====");
  const [props] = await c.query<any[]>(
    `SELECT table_name n FROM information_schema.tables WHERE table_schema=? AND table_name LIKE 'product_propert%'`, [db]);
  for (const pt of props) {
    const [rows] = await c.query<any[]>(`SELECT * FROM ${pt.n} WHERE deleted=0 LIMIT 30`);
    console.log(`  -- ${pt.n} (${rows.length}) --`);
    for (const r of rows) console.log(`     ${JSON.stringify(r)}`);
  }

  await c.end();
  console.log("\n✅ 完成（只读）");
}
main().catch((e) => { console.error("❌", e.message); process.exit(1); });
