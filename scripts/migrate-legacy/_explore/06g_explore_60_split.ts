/**
 * 06g_explore_60_split - 用班级记录铁证判断「60节=单季60 还是 两季各30」（只读）
 *
 * classes_student 直接挂 order_item_id + total_period + classes_id；classes_info 有 season_tag。
 * → 一个 60节订单项拆成几条班级记录、各多少课时、跨哪些季节，一目了然。
 *   ⚠️ 旧库只读，严禁写。
 *
 *   npx tsx scripts/migrate-legacy/06g_explore_60_split.ts
 */
import { getLegacyConn } from "../lib/etl";

async function main() {
  const c = await getLegacyConn();
  console.log("✅ 已连接旧库（只读）\n");

  // 60节成交订单项（dept=114）
  const subq = `
    SELECT ti.id FROM trade_order_item ti
    JOIN product_sku k ON ti.sku_id=k.id AND k.deleted=0 AND k.period=60
    JOIN trade_order o ON ti.order_id=o.id AND o.dept_id=114 AND o.deleted=0 AND o.tenant_id=1
    WHERE ti.deleted=0`;

  const [tot] = await c.query<any[]>(`SELECT COUNT(*) n FROM (${subq}) x`);
  console.log(`60节成交订单项（dept=114）: ${tot[0].n} 个\n`);

  // 1. 每个60节订单项拆成几条班级记录
  console.log("===== 每个60节订单项 → 拆成几条 classes_student 记录 =====");
  const [splitDist] = await c.query<any[]>(`
    SELECT cnt AS class_records, COUNT(*) n FROM (
      SELECT order_item_id, COUNT(*) cnt FROM classes_student
      WHERE deleted=0 AND order_item_id IN (${subq})
      GROUP BY order_item_id
    ) x GROUP BY cnt ORDER BY cnt`);
  for (const r of splitDist) console.log(`  拆成 ${r.class_records} 条班记录: ${r.n} 个订单项`);
  const [noClass] = await c.query<any[]>(`
    SELECT COUNT(*) n FROM (${subq}) ti
    WHERE ti.id NOT IN (SELECT order_item_id FROM classes_student WHERE deleted=0 AND order_item_id IS NOT NULL)`);
  console.log(`  未进任何班（无 classes_student）: ${noClass[0].n} 个订单项`);

  // 2. 班记录的 total_period 分布（60节是整包60，还是30+30两条）
  console.log("\n===== 60节订单项下 classes_student.total_period 分布 =====");
  const [tpDist] = await c.query<any[]>(`
    SELECT total_period, COUNT(*) n FROM classes_student
    WHERE deleted=0 AND order_item_id IN (${subq})
    GROUP BY total_period ORDER BY total_period`);
  for (const r of tpDist) console.log(`  total_period=${r.total_period}: ${r.n} 条班记录`);

  // 3. 拆成2条的订单项，看两个班的季节组合（铁证）
  console.log("\n===== 拆成≥2条班记录的订单项：季节组合（前 25）=====");
  const [multi] = await c.query<any[]>(`
    SELECT cs.order_item_id,
           GROUP_CONCAT(ci.season_tag ORDER BY ci.start_time SEPARATOR ' + ') seasons,
           GROUP_CONCAT(cs.total_period ORDER BY ci.start_time SEPARATOR '+') periods,
           COUNT(*) cnt
    FROM classes_student cs
    JOIN classes_info ci ON ci.id=cs.classes_id
    WHERE cs.deleted=0 AND cs.order_item_id IN (${subq})
    GROUP BY cs.order_item_id
    HAVING cnt >= 2
    ORDER BY cnt DESC LIMIT 25`);
  for (const r of multi) console.log(`  item[${r.order_item_id}] ${r.cnt}班: 季节[${r.seasons}] 课时[${r.periods}]`);

  // 4. 季节组合归类统计（跨季 vs 同季）
  console.log("\n===== 多班订单项的季节跨度归类 =====");
  const [spanStat] = await c.query<any[]>(`
    SELECT distinct_seasons, COUNT(*) n FROM (
      SELECT cs.order_item_id, COUNT(DISTINCT ci.season_tag) distinct_seasons
      FROM classes_student cs JOIN classes_info ci ON ci.id=cs.classes_id
      WHERE cs.deleted=0 AND cs.order_item_id IN (${subq})
      GROUP BY cs.order_item_id HAVING COUNT(*) >= 2
    ) x GROUP BY distinct_seasons ORDER BY distinct_seasons`);
  for (const r of spanStat) console.log(`  跨 ${r.distinct_seasons} 个不同季度: ${r.n} 个订单项`);

  await c.end();
  console.log("\n✅ 完成（只读）");
}
main().catch((e) => { console.error("❌", e.message); process.exit(1); });
