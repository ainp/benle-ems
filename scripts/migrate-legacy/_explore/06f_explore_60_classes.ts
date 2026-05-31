/**
 * 06f_explore_60_classes - 探查 60节订单学生的实际上课跨季情况（只读）
 *
 * 思路：60节订单 → student_id → 班级(classes_student→classes_info) → 看班级季节/时间跨度，
 *   统计「买60节的学生实际进了几个班、跨几个季度」，从而判断 60节=单季还是两季各30。
 *   ⚠️ 旧库只读，严禁写。
 *
 *   npx tsx scripts/migrate-legacy/06f_explore_60_classes.ts
 */
import { getLegacyConn } from "../lib/etl";

async function desc(c: any, db: string, t: string) {
  console.log(`\n===== DESCRIBE ${t} =====`);
  const [cols] = await c.query(
    `SELECT column_name n, column_type ty, column_comment cc FROM information_schema.columns
     WHERE table_schema=? AND table_name=? ORDER BY ordinal_position`, [db, t]);
  for (const x of cols as any[]) console.log(`  ${String(x.n).padEnd(24)} ${String(x.ty).padEnd(16)} ${x.cc || ""}`);
}

async function main() {
  const c = await getLegacyConn();
  const db = process.env.LEGACY_DB_NAME!;
  console.log("✅ 已连接旧库（只读）");

  for (const t of ["classes_info", "classes_student", "classes_course_info", "student_class_hour"]) {
    await desc(c, db, t);
  }

  // 样本：classes_info 前 5（看季节/时间字段实际值）
  console.log("\n===== classes_info 样本（前 5）=====");
  const [ci] = await c.query<any[]>(`SELECT * FROM classes_info WHERE deleted=0 LIMIT 5`);
  for (const r of ci) console.log("  " + JSON.stringify(r));

  // 样本：student_class_hour 前 5（看课时账户结构）
  console.log("\n===== student_class_hour 样本（前 5）=====");
  const [sch] = await c.query<any[]>(`SELECT * FROM student_class_hour LIMIT 5`);
  for (const r of sch) console.log("  " + JSON.stringify(r));

  await c.end();
  console.log("\n✅ 完成（只读）");
}
main().catch((e) => { console.error("❌", e.message); process.exit(1); });
