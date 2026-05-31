/** 07b - 探查 student_class_hour（课时账户）结构+珠峰数据+关联键（只读） */
import { getLegacyConn, IdMapStore } from "../lib/etl";

async function main() {
  const c = await getLegacyConn();
  const db = process.env.LEGACY_DB_NAME!;
  console.log("✅ 已连接旧库（只读）\n");

  // 完整字段
  console.log("===== DESCRIBE student_class_hour =====");
  const [cols] = await c.query<any[]>(
    `SELECT column_name n, column_type ty, column_comment cc FROM information_schema.columns
     WHERE table_schema=? AND table_name=? ORDER BY ordinal_position`, [db, "student_class_hour"]);
  for (const x of cols) console.log(`  ${String(x.n).padEnd(22)} ${String(x.ty).padEnd(16)} ${x.cc || ""}`);

  // 样本
  console.log("\n===== 样本（前 5）=====");
  const [sample] = await c.query<any[]>(`SELECT * FROM student_class_hour WHERE tenant_id=1 LIMIT 5`);
  for (const r of sample) console.log("  " + JSON.stringify(r));

  // 全量计数
  const [tot] = await c.query<any[]>(`SELECT COUNT(*) n FROM student_class_hour WHERE tenant_id=1`);
  console.log(`\n全租户 student_class_hour: ${tot[0].n} 行`);

  // 珠峰学生过滤（用 03_students idmap 的旧 student_id）
  let stuMap: Record<string, string> = {};
  try {
    const idmap = new IdMapStore("07b_explore_class_hours", "prod").load();
    stuMap = idmap.loadFrom("03_students").student ?? {};
  } catch { /* dev 兜底 */ }
  if (Object.keys(stuMap).length === 0) {
    try { const im = new IdMapStore("07b_explore_class_hours", "dev").load(); stuMap = im.loadFrom("03_students").student ?? {}; } catch {}
  }
  const oldStuIds = Object.keys(stuMap);
  console.log(`\nidmap 珠峰学生数: ${oldStuIds.length}`);
  // 05_orders idmap 的 orderItem 旧 id（验证 order_item_id 关联率）
  let oiMap: Record<string, string> = {};
  try { const im = new IdMapStore("07b_explore_class_hours", "prod").load(); oiMap = im.loadFrom("05_orders").orderItem ?? {}; } catch {}
  if (Object.keys(oiMap).length === 0) { try { const im = new IdMapStore("07b_explore_class_hours", "dev").load(); oiMap = im.loadFrom("05_orders").orderItem ?? {}; } catch {} }
  console.log(`idmap 已迁 orderItem 数: ${Object.keys(oiMap).length}`);
  if (oldStuIds.length) {
    const inIds = oldStuIds.join(",");
    const [pk] = await c.query<any[]>(
      `SELECT COUNT(*) cnt, COUNT(DISTINCT student_id) students,
              SUM(period) sum_period, SUM(period_remains) sum_remains,
              SUM(CASE WHEN period_remains>0 THEN 1 ELSE 0 END) rows_with_remains,
              SUM(CASE WHEN order_item_id>0 THEN 1 ELSE 0 END) rows_with_oi
       FROM student_class_hour WHERE tenant_id=1 AND deleted=0 AND student_id IN (${inIds})`);
    console.log("珠峰学生课时账户(deleted=0):", JSON.stringify(pk[0], (k,v)=>typeof v==="bigint"?Number(v):v));
    // order_item_id 命中已迁 orderItem 的比率
    const [allCh] = await c.query<any[]>(
      `SELECT order_item_id FROM student_class_hour WHERE tenant_id=1 AND deleted=0 AND student_id IN (${inIds})`);
    const hit = allCh.filter((r) => r.order_item_id != null && oiMap[String(r.order_item_id)]).length;
    console.log(`order_item_id 命中已迁 orderItem: ${hit}/${allCh.length}（${(hit/allCh.length*100).toFixed(1)}%）`);
    // period_remains 分布
    const [dist] = await c.query<any[]>(
      `SELECT CASE WHEN period_remains<=0 THEN '0' WHEN period_remains<=10 THEN '1-10'
                   WHEN period_remains<=30 THEN '11-30' WHEN period_remains<=60 THEN '31-60' ELSE '60+' END bucket,
              COUNT(*) n
       FROM student_class_hour WHERE tenant_id=1 AND student_id IN (${inIds}) GROUP BY bucket ORDER BY bucket`);
    console.log("period_remains 分布:");
    for (const r of dist) console.log(`  ${r.bucket}: ${r.n} 行`);
    // course_id 关联探查：旧 course_id 指向 classes_course_info 还是 product_spu?
    const [crs] = await c.query<any[]>(
      `SELECT DISTINCT sch.course_id, cci.name cci_name
       FROM student_class_hour sch LEFT JOIN classes_course_info cci ON cci.id=sch.course_id
       WHERE sch.tenant_id=1 AND sch.student_id IN (${inIds}) LIMIT 15`);
    console.log("\ncourse_id → classes_course_info 关联样本:");
    for (const r of crs) console.log(`  course_id=${r.course_id} → ${r.cci_name || "(未匹配 classes_course_info)"}`);
  }

  await c.end();
  console.log("\n✅ 完成（只读）");
}
main().catch((e) => { console.error("❌", e.message); process.exit(1); });
