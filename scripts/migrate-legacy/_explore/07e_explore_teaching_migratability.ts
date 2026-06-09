/**
 * 07e - 教务层（班级/排课/考勤）可迁移性深度探查（只读）
 *
 * 目的：重新核验「班级排课不可迁」的结论是否成立。
 *   重点验证 classes_student 的**内部关联键**（classes_id/student_id/course_id）填充率，
 *   与之前文档所述「order_id/order_item_id/total_period/period_remains 全空」区分开。
 *   新系统 ClassStudent 只需 classId+studentId+status，不依赖订单桥接键。
 *
 * ⚠️ 旧库严格只读（铁律 #1），全脚本仅 SELECT / information_schema。
 *
 *   npx tsx scripts/migrate-legacy/_explore/07e_explore_teaching_migratability.ts
 */
import { getLegacyConn } from "../lib/etl";

const DEPT = 114; // 斗门珠峰（项目历来 smoke 基准校区）

async function desc(c: any, db: string, t: string) {
  console.log(`\n===== DESCRIBE ${t} =====`);
  const [cols] = await c.query(
    `SELECT column_name n, column_type ty, is_nullable nl, column_comment cc
     FROM information_schema.columns
     WHERE table_schema=? AND table_name=? ORDER BY ordinal_position`, [db, t]);
  for (const x of cols as any[]) {
    console.log(`  ${String(x.n).padEnd(26)} ${String(x.ty).padEnd(18)} ${x.nl === "YES" ? "NULL" : "NOTNULL"}  ${x.cc || ""}`);
  }
}

async function main() {
  const c = await getLegacyConn();
  const db = process.env.LEGACY_DB_NAME!;
  console.log(`✅ 已连接旧库（只读）  基准校区 dept=${DEPT}\n`);

  // ---------- 0. 所有 classes_* 表名 + 全量行数 ----------
  console.log("===== 旧库所有 classes_* / 教务相关表 =====");
  const [tbls] = await c.query<any[]>(
    `SELECT table_name n, table_rows r, table_comment cc FROM information_schema.tables
     WHERE table_schema=? AND (table_name LIKE 'classes_%' OR table_name LIKE 'class_%')
     ORDER BY table_name`, [db]);
  for (const t of tbls) console.log(`  ${String(t.n).padEnd(30)} ~${t.r} 行   ${t.cc || ""}`);

  // ---------- 1. 五张核心教务表结构 ----------
  const coreTables = ["classes_info", "classes_student", "classes_teacher", "classes_schedule", "classes_attendance"];
  for (const t of coreTables) {
    const [exist] = await c.query<any[]>(
      `SELECT COUNT(*) n FROM information_schema.tables WHERE table_schema=? AND table_name=?`, [db, t]);
    if (exist[0].n > 0) await desc(c, db, t);
    else console.log(`\n⚠️ 表 ${t} 不存在（表名可能不同，见上方 classes_* 清单）`);
  }

  // ---------- 2. dept=114 各表行数（deleted=0）----------
  console.log(`\n\n===== dept=${DEPT} 教务数据规模（deleted=0）=====`);
  const [ci] = await c.query<any[]>(`SELECT COUNT(*) n FROM classes_info WHERE deleted=0 AND dept_id=?`, [DEPT]);
  console.log(`  classes_info（班级）:        ${ci[0].n}`);
  const [cs] = await c.query<any[]>(
    `SELECT COUNT(*) n FROM classes_student cs JOIN classes_info ci ON ci.id=cs.classes_id
     WHERE cs.deleted=0 AND ci.dept_id=?`, [DEPT]);
  console.log(`  classes_student（班级学生）: ${cs[0].n}`);
  const [ct] = await c.query<any[]>(
    `SELECT COUNT(*) n FROM classes_teacher ct JOIN classes_info ci ON ci.id=ct.classes_id
     WHERE ct.deleted=0 AND ci.dept_id=?`, [DEPT]).catch(() => [[{ n: "ERR" }]] as any);
  console.log(`  classes_teacher（班级教师）: ${ct[0].n}`);
  const [csch] = await c.query<any[]>(
    `SELECT COUNT(*) n FROM classes_schedule sc JOIN classes_info ci ON ci.id=sc.classes_id
     WHERE sc.deleted=0 AND ci.dept_id=?`, [DEPT]).catch(() => [[{ n: "ERR(表名待定)" }]] as any);
  console.log(`  classes_schedule（排课）:    ${csch[0].n}`);
  const [catt] = await c.query<any[]>(
    `SELECT COUNT(*) n FROM classes_attendance ca JOIN classes_info ci ON ci.id=ca.classes_id
     WHERE ca.deleted=0 AND ci.dept_id=?`, [DEPT]).catch(() => [[{ n: "ERR(无classes_id?)" }]] as any);
  console.log(`  classes_attendance（考勤）:  ${catt[0].n}`);

  // ---------- 3. classes_student 关键字段填充率（核心证据）----------
  console.log(`\n\n===== classes_student dept=${DEPT} 字段填充率（核心证据）=====`);
  const [fill] = await c.query<any[]>(`
    SELECT COUNT(*) tot,
           SUM(cs.classes_id  IS NOT NULL AND cs.classes_id>0)  has_classid,
           SUM(cs.student_id  IS NOT NULL AND cs.student_id>0)  has_student,
           SUM(cs.course_id   IS NOT NULL AND cs.course_id>0)   has_course,
           SUM(cs.order_id      IS NOT NULL AND cs.order_id>0)      has_order,
           SUM(cs.order_item_id IS NOT NULL AND cs.order_item_id>0) has_orderitem,
           SUM(cs.total_period   IS NOT NULL AND cs.total_period>0)   has_total,
           SUM(cs.deducted_period IS NOT NULL)                        has_deducted_notnull,
           SUM(cs.deducted_period>0)                                  has_deducted_gt0,
           SUM(cs.period_remains  IS NOT NULL)                        has_remains_notnull,
           SUM(cs.period_remains>0)                                   has_remains_gt0
    FROM classes_student cs JOIN classes_info ci ON ci.id=cs.classes_id
    WHERE cs.deleted=0 AND ci.dept_id=?`, [DEPT]);
  const f = fill[0];
  const pct = (v: any) => `${v}/${f.tot} (${(Number(v) / Number(f.tot) * 100).toFixed(1)}%)`;
  console.log(`  总行数:                ${f.tot}`);
  console.log(`  classes_id 有值:       ${pct(f.has_classid)}   ← 班级关联键`);
  console.log(`  student_id 有值:       ${pct(f.has_student)}   ← 学生关联键`);
  console.log(`  course_id 有值:        ${pct(f.has_course)}   ← 课程关联键`);
  console.log(`  ─────────（以下是之前判定"全空"的字段）─────────`);
  console.log(`  order_id 有值:         ${pct(f.has_order)}`);
  console.log(`  order_item_id 有值:    ${pct(f.has_orderitem)}`);
  console.log(`  total_period 有值:     ${pct(f.has_total)}`);
  console.log(`  deducted_period 非null: ${pct(f.has_deducted_notnull)}  >0: ${pct(f.has_deducted_gt0)}`);
  console.log(`  period_remains 非null:  ${pct(f.has_remains_notnull)}  >0: ${pct(f.has_remains_gt0)}`);

  // ---------- 4. classes_info dept=114 样本（看可迁字段）----------
  console.log(`\n\n===== classes_info dept=${DEPT} 样本（前 3）=====`);
  const [ciS] = await c.query<any[]>(`SELECT * FROM classes_info WHERE deleted=0 AND dept_id=? LIMIT 3`, [DEPT]);
  for (const r of ciS) console.log("  " + JSON.stringify(r, (k, v) => (v instanceof Date ? v.toISOString() : v)));

  // ---------- 5. classes_student 样本（前 5）----------
  console.log(`\n\n===== classes_student dept=${DEPT} 样本（前 5）=====`);
  const [csS] = await c.query<any[]>(
    `SELECT cs.* FROM classes_student cs JOIN classes_info ci ON ci.id=cs.classes_id
     WHERE cs.deleted=0 AND ci.dept_id=? LIMIT 5`, [DEPT]);
  for (const r of csS) console.log("  " + JSON.stringify(r, (k, v) => (v instanceof Date ? v.toISOString() : v)));

  // ---------- 6. classes_teacher 关联率 ----------
  console.log(`\n\n===== classes_teacher dept=${DEPT} 关联键 =====`);
  try {
    const [ctF] = await c.query<any[]>(`
      SELECT COUNT(*) tot,
             SUM(ct.user_id IS NOT NULL AND ct.user_id>0) has_user,
             COUNT(DISTINCT ct.user_id) distinct_users
      FROM classes_teacher ct JOIN classes_info ci ON ci.id=ct.classes_id
      WHERE ct.deleted=0 AND ci.dept_id=?`, [DEPT]);
    console.log(`  ${JSON.stringify(ctF[0], (k, v) => typeof v === "bigint" ? Number(v) : v)}`);
    const [ctS] = await c.query<any[]>(
      `SELECT ct.* FROM classes_teacher ct JOIN classes_info ci ON ci.id=ct.classes_id
       WHERE ct.deleted=0 AND ci.dept_id=? LIMIT 3`, [DEPT]);
    for (const r of ctS) console.log("  sample " + JSON.stringify(r, (k, v) => (v instanceof Date ? v.toISOString() : v)));
  } catch (e: any) { console.log("  ⚠️ " + e.message); }

  await c.end();
  console.log("\n✅ 完成（只读，零写入）");
}
main().catch((e) => { console.error("❌", e.message); process.exit(1); });
