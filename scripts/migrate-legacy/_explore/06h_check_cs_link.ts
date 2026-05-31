/** 06h - 验证 classes_student 的订单关联键（只读） */
import { getLegacyConn } from "../lib/etl";

async function main() {
  const c = await getLegacyConn();
  console.log("=== classes_student 前 8 行关键字段 ===");
  const [rows] = await c.query<any[]>(
    `SELECT id, student_id, classes_id, course_id, order_id, order_item_id, total_period, deducted_period, period_remains, status
     FROM classes_student WHERE deleted=0 LIMIT 8`);
  for (const r of rows) console.log("  " + JSON.stringify(r));

  console.log("\n=== order_item_id / order_id 非空比例 ===");
  const [a] = await c.query<any[]>(
    `SELECT COUNT(*) tot, SUM(order_item_id IS NOT NULL AND order_item_id>0) has_item,
            SUM(order_id IS NOT NULL AND order_id>0) has_order FROM classes_student WHERE deleted=0`);
  console.log("  " + JSON.stringify(a[0]));

  console.log("\n=== 关联交集 ===");
  const [b] = await c.query<any[]>(
    `SELECT COUNT(*) n FROM classes_student cs JOIN trade_order_item ti ON ti.id=cs.order_item_id
     WHERE cs.deleted=0 AND ti.deleted=0`);
  console.log("  classes_student.order_item_id ⋈ trade_order_item.id:", b[0].n);
  const [d] = await c.query<any[]>(
    `SELECT COUNT(*) n FROM classes_student cs JOIN trade_order o ON o.id=cs.order_id
     WHERE cs.deleted=0 AND o.deleted=0`);
  console.log("  classes_student.order_id ⋈ trade_order.id:", d[0].n);

  console.log("\n=== dept=114 班级学生记录数（按 classes_info.dept_id）===");
  const [e] = await c.query<any[]>(
    `SELECT COUNT(*) n FROM classes_student cs JOIN classes_info ci ON ci.id=cs.classes_id
     WHERE cs.deleted=0 AND ci.dept_id=114`);
  console.log("  dept=114:", e[0].n);

  await c.end();
  console.log("\n✅ 完成（只读）");
}
main().catch((e) => { console.error("❌", e.message); process.exit(1); });
