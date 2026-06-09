/**
 * 07f - 教务层迁移映射关系深度探查（只读）
 *
 * 目的：确认班级/排课/考勤迁入新系统所需的「外键映射可行性」+「状态枚举」。
 *   - classes_info.course_id / category_id 指向哪张旧表？能否复用 06_products idmap？
 *   - classes_schedule / classes_attendance 内部关联键命中率
 *   - 各状态枚举分布（旧→新映射）
 *
 * ⚠️ 旧库严格只读，全脚本仅 SELECT。
 *   npx tsx scripts/migrate-legacy/_explore/07f_explore_teaching_mapping.ts
 */
import { getLegacyConn } from "../lib/etl";

const DEPT = 114;

async function main() {
  const c = await getLegacyConn();
  console.log(`✅ 已连接旧库（只读）  dept=${DEPT}\n`);

  // ---------- 1. classes_info.course_id / category_id 指向探查 ----------
  console.log("===== classes_info.course_id (样本 655/637) 指向哪张表？=====");
  for (const tbl of ["product_spu", "product_sku", "classes_course_info"]) {
    const [hit] = await c.query<any[]>(`
      SELECT COUNT(*) matched FROM classes_info ci
      JOIN ${tbl} t ON t.id=ci.course_id
      WHERE ci.deleted=0 AND ci.dept_id=?`, [DEPT]).catch(() => [[{ matched: "ERR" }]] as any);
    console.log(`  classes_info.course_id ⋈ ${tbl}.id : ${hit[0].matched} / 143`);
  }
  console.log("\n===== classes_info.category_id (样本 65) 指向哪张表？=====");
  for (const tbl of ["product_category", "product_spu"]) {
    const [hit] = await c.query<any[]>(`
      SELECT COUNT(*) matched FROM classes_info ci
      JOIN ${tbl} t ON t.id=ci.category_id
      WHERE ci.deleted=0 AND ci.dept_id=?`, [DEPT]).catch(() => [[{ matched: "ERR" }]] as any);
    console.log(`  classes_info.category_id ⋈ ${tbl}.id : ${hit[0].matched} / 143`);
  }

  // ---------- 2. classes_student.course_id 指向 ----------
  console.log("\n===== classes_student.course_id (样本 637/655) 指向哪？=====");
  for (const tbl of ["product_spu", "product_sku", "classes_course_info"]) {
    const [hit] = await c.query<any[]>(`
      SELECT COUNT(*) matched FROM classes_student cs
      JOIN classes_info ci ON ci.id=cs.classes_id
      JOIN ${tbl} t ON t.id=cs.course_id
      WHERE cs.deleted=0 AND ci.dept_id=?`, [DEPT]).catch(() => [[{ matched: "ERR" }]] as any);
    console.log(`  classes_student.course_id ⋈ ${tbl}.id : ${hit[0].matched} / 1569`);
  }

  // ---------- 3. classes_info.status 枚举分布 ----------
  console.log("\n===== classes_info.status 分布（dept=114）=====");
  const [ciSt] = await c.query<any[]>(`
    SELECT status, COUNT(*) n FROM classes_info WHERE deleted=0 AND dept_id=? GROUP BY status ORDER BY status`, [DEPT]);
  for (const r of ciSt) console.log(`  status=${r.status}: ${r.n} 班`);

  // ---------- 4. classes_student.status / type 分布 ----------
  console.log("\n===== classes_student.status 分布 =====");
  const [csSt] = await c.query<any[]>(`
    SELECT cs.status, COUNT(*) n FROM classes_student cs JOIN classes_info ci ON ci.id=cs.classes_id
    WHERE cs.deleted=0 AND ci.dept_id=? GROUP BY cs.status ORDER BY cs.status`, [DEPT]);
  for (const r of csSt) console.log(`  status=${r.status}: ${r.n}`);
  console.log("===== classes_student.type 分布 =====");
  const [csTy] = await c.query<any[]>(`
    SELECT cs.type, COUNT(*) n FROM classes_student cs JOIN classes_info ci ON ci.id=cs.classes_id
    WHERE cs.deleted=0 AND ci.dept_id=? GROUP BY cs.type ORDER BY cs.type`, [DEPT]);
  for (const r of csTy) console.log(`  type=${r.type}: ${r.n}`);

  // ---------- 5. classes_schedule 关联率 + 状态 + 日期范围 ----------
  console.log("\n===== classes_schedule dept=114 关联率/状态/日期 =====");
  const [scF] = await c.query<any[]>(`
    SELECT COUNT(*) tot,
           SUM(sc.teacher_id IS NOT NULL AND sc.teacher_id>0) has_teacher,
           SUM(sc.classroom_id IS NOT NULL AND sc.classroom_id>0) has_room,
           MIN(sc.schedule_date) min_date, MAX(sc.schedule_date) max_date
    FROM classes_schedule sc JOIN classes_info ci ON ci.id=sc.classes_id
    WHERE sc.deleted=0 AND ci.dept_id=?`, [DEPT]);
  console.log("  " + JSON.stringify(scF[0], (k, v) => (typeof v === "bigint" ? Number(v) : v instanceof Date ? v.toISOString().slice(0, 10) : v)));
  const [scSt] = await c.query<any[]>(`
    SELECT sc.status, COUNT(*) n FROM classes_schedule sc JOIN classes_info ci ON ci.id=sc.classes_id
    WHERE sc.deleted=0 AND ci.dept_id=? GROUP BY sc.status ORDER BY sc.status`, [DEPT]);
  console.log("  status 分布: " + scSt.map((r) => `${r.status}:${r.n}`).join("  "));
  // DESCRIBE classes_schedule 剩余字段
  const db = process.env.LEGACY_DB_NAME!;
  const [scCols] = await c.query<any[]>(`
    SELECT column_name n, column_type ty, column_comment cc FROM information_schema.columns
    WHERE table_schema=? AND table_name='classes_schedule' ORDER BY ordinal_position`, [db]);
  console.log("  字段: " + scCols.map((x) => `${x.n}(${x.cc})`).join(", "));

  // ---------- 6. classes_attendance 关联率 + 状态 ----------
  console.log("\n===== classes_attendance dept=114 关联率/状态 =====");
  const [caF] = await c.query<any[]>(`
    SELECT COUNT(*) tot,
           SUM(ca.schedule_id IS NOT NULL AND ca.schedule_id>0) has_sched,
           SUM(ca.student_id IS NOT NULL AND ca.student_id>0) has_student
    FROM classes_attendance ca JOIN classes_info ci ON ci.id=ca.classes_id
    WHERE ca.deleted=0 AND ci.dept_id=?`, [DEPT]);
  console.log("  " + JSON.stringify(caF[0], (k, v) => (typeof v === "bigint" ? Number(v) : v)));
  // schedule_id 命中 classes_schedule 比率
  const [caJoin] = await c.query<any[]>(`
    SELECT COUNT(*) matched FROM classes_attendance ca
    JOIN classes_info ci ON ci.id=ca.classes_id
    JOIN classes_schedule sc ON sc.id=ca.schedule_id
    WHERE ca.deleted=0 AND ci.dept_id=?`, [DEPT]);
  console.log(`  schedule_id ⋈ classes_schedule: ${caJoin[0].matched}`);
  const [caSt] = await c.query<any[]>(`
    SELECT ca.status, ca.absent_type, COUNT(*) n FROM classes_attendance ca JOIN classes_info ci ON ci.id=ca.classes_id
    WHERE ca.deleted=0 AND ci.dept_id=? GROUP BY ca.status, ca.absent_type ORDER BY ca.status, ca.absent_type`, [DEPT]);
  console.log("  status×absent_type 分布:");
  for (const r of caSt) console.log(`    status=${r.status} absent_type=${r.absent_type}: ${r.n}`);

  // ---------- 7. classes_info 与 student_class_hour 的桥接（验证课时已迁可复用）----------
  console.log("\n===== 班级学生 ↔ 课时账户(已迁ClassHour) 可桥接性 =====");
  const [bridge] = await c.query<any[]>(`
    SELECT COUNT(DISTINCT cs.student_id) cs_students,
           COUNT(DISTINCT sch.student_id) sch_students
    FROM classes_student cs JOIN classes_info ci ON ci.id=cs.classes_id
    LEFT JOIN student_class_hour sch ON sch.student_id=cs.student_id AND sch.course_id=cs.course_id AND sch.deleted=0
    WHERE cs.deleted=0 AND ci.dept_id=?`, [DEPT]);
  console.log("  " + JSON.stringify(bridge[0], (k, v) => (typeof v === "bigint" ? Number(v) : v)));
  console.log("  （student_id+course_id 可把班级学生关到已迁课时账户，复算剩余/已耗）");

  await c.end();
  console.log("\n✅ 完成（只读，零写入）");
}
main().catch((e) => { console.error("❌", e.message); process.exit(1); });
