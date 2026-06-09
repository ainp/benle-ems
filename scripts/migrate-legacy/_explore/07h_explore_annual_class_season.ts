/**
 * 07h - 全年班(_Y)与 season 口径探查（只读）
 *
 * 目的：厘清 08a 班级 season 映射 + 08f 回填匹配的口径。
 *   - 全年班 season_tag="YYYY_Y" 的 course_id 对应 spu.season_tag 是什么？
 *   - seasonal 班的 班级season vs spu season 是否一致？
 *   - 全年班学生的订单期(OrderItemPeriod) 实际 season/seasonYear 怎么存（已迁 dev）？
 *
 * ⚠️ 旧库只读。
 *   npx tsx scripts/migrate-legacy/_explore/07h_explore_annual_class_season.ts
 */
import { getLegacyConn } from "../lib/etl";

const DEPT = 114;

async function main() {
  const c = await getLegacyConn();
  console.log("✅ 已连接旧库（只读）\n");

  // 1. 全年班 vs 季节班 的 course_id → spu.season_tag 对照
  console.log("===== 班级 season_tag × 其 course_id 对应 spu.season_tag =====");
  const [rows] = await c.query<any[]>(`
    SELECT ci.season_tag class_season, sp.season_tag spu_season, COUNT(*) n
    FROM classes_info ci JOIN product_spu sp ON sp.id=ci.course_id
    WHERE ci.deleted=0 AND ci.dept_id=?
    GROUP BY ci.season_tag, sp.season_tag ORDER BY ci.season_tag`, [DEPT]);
  console.log("  班级season_tag    | spu.season_tag    | 班数");
  for (const r of rows) console.log(`  ${String(r.class_season).padEnd(16)} | ${String(r.spu_season).padEnd(16)} | ${r.n}`);

  // 2. 全年班(_Y)的样本：course_id / spu 名称
  console.log("\n===== 全年班(season_tag like '%_Y') 样本 spu 详情 =====");
  const [annual] = await c.query<any[]>(`
    SELECT ci.id, ci.name, ci.course_id, sp.name spu_name, sp.season_tag spu_season, ci.annual_tag
    FROM classes_info ci JOIN product_spu sp ON sp.id=ci.course_id
    WHERE ci.deleted=0 AND ci.dept_id=? AND ci.season_tag LIKE '%\\_Y' LIMIT 6`, [DEPT]);
  for (const r of annual) console.log(`  班=${r.name.slice(0,30)} | spu=${r.spu_name} | spu_season=${r.spu_season} | annual_tag=${r.annual_tag}`);

  // 3. 全年班学生在 classes_student 的 course_id → spu.season_tag
  console.log("\n===== 全年班学生 classes_student.course_id → spu.season_tag =====");
  const [csA] = await c.query<any[]>(`
    SELECT sp.season_tag spu_season, COUNT(*) n
    FROM classes_student cs
    JOIN classes_info ci ON ci.id=cs.classes_id
    JOIN product_spu sp ON sp.id=cs.course_id
    WHERE cs.deleted=0 AND ci.dept_id=? AND ci.season_tag LIKE '%\\_Y'
    GROUP BY sp.season_tag ORDER BY n DESC`, [DEPT]);
  for (const r of csA) console.log(`  spu_season=${String(r.spu_season).padEnd(14)}: ${r.n} 条班级学生`);

  await c.end();
  console.log("\n✅ 完成（只读，零写入）");
}
main().catch((e) => { console.error("❌", e.message); process.exit(1); });
