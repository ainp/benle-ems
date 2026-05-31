/** 06i - 旧系统「一个季度班 = 多少课时」+ 学生跨季情况（只读，判断60节语义） */
import { getLegacyConn } from "../lib/etl";

async function main() {
  const c = await getLegacyConn();
  console.log("✅ 已连接旧库（只读）\n");

  // 1. dept=114 班级的季度标签 + 目标课时（一季班通常多少节）
  console.log("===== dept=114 班级：season_tag × 目标课时 =====");
  const [cls] = await c.query<any[]>(`
    SELECT season_tag, COUNT(*) classes,
           ROUND(AVG(full_targeted_class_hour),1) avg_full,
           MIN(full_targeted_class_hour) min_full, MAX(full_targeted_class_hour) max_full,
           GROUP_CONCAT(DISTINCT stage_tag) stages
    FROM classes_info WHERE deleted=0 AND dept_id=114
    GROUP BY season_tag ORDER BY season_tag`);
  for (const r of cls) console.log(`  ${String(r.season_tag||"null").padEnd(16)} ${r.classes}班 满班课时 avg=${r.avg_full} [${r.min_full}-${r.max_full}] 期=${r.stages||""}`);

  // 2. full_targeted_class_hour 分布（一季班课时的众数）
  console.log("\n===== dept=114 班级 full_targeted_class_hour 分布 =====");
  const [fh] = await c.query<any[]>(`
    SELECT full_targeted_class_hour h, COUNT(*) n FROM classes_info
    WHERE deleted=0 AND dept_id=114 GROUP BY full_targeted_class_hour ORDER BY h`);
  for (const r of fh) console.log(`  ${r.h} 课时: ${r.n} 班`);

  // 3. 一个班级学生最大消耗课时（一季实际能上多少节）
  console.log("\n===== dept=114 班级学生 deducted_period 分布（实际消耗课时）=====");
  const [dp] = await c.query<any[]>(`
    SELECT
      CASE WHEN cs.deducted_period<=15 THEN '0-15'
           WHEN cs.deducted_period<=30 THEN '16-30'
           WHEN cs.deducted_period<=45 THEN '31-45'
           WHEN cs.deducted_period<=60 THEN '46-60'
           ELSE '60+' END bucket,
      COUNT(*) n
    FROM classes_student cs JOIN classes_info ci ON ci.id=cs.classes_id
    WHERE cs.deleted=0 AND ci.dept_id=114
    GROUP BY bucket ORDER BY bucket`);
  for (const r of dp) console.log(`  消耗 ${r.bucket} 节: ${r.n} 条班记录`);

  // 4. 买过60节的学生，在 dept=114 进了几个不同 season_tag 的班（student 级跨季趋势）
  console.log("\n===== 买过60节的学生 → dept=114 班级 season_tag 跨度 =====");
  const [span] = await c.query<any[]>(`
    SELECT distinct_seasons, COUNT(*) students FROM (
      SELECT cs.student_id, COUNT(DISTINCT ci.season_tag) distinct_seasons
      FROM classes_student cs JOIN classes_info ci ON ci.id=cs.classes_id
      WHERE cs.deleted=0 AND ci.dept_id=114 AND cs.student_id IN (
        SELECT DISTINCT o.student_id FROM trade_order o
        JOIN trade_order_item ti ON ti.order_id=o.id AND ti.deleted=0
        JOIN product_sku k ON k.id=ti.sku_id AND k.period=60 AND k.deleted=0
        WHERE o.dept_id=114 AND o.deleted=0 AND o.tenant_id=1
      )
      GROUP BY cs.student_id
    ) x GROUP BY distinct_seasons ORDER BY distinct_seasons`);
  for (const r of span) console.log(`  进过 ${r.distinct_seasons} 个不同季度的班: ${r.students} 个学生`);

  await c.end();
  console.log("\n✅ 完成（只读）");
}
main().catch((e) => { console.error("❌", e.message); process.exit(1); });
