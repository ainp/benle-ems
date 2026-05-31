/**
 * 03_explore_students - 斗门珠峰学生数据质量探查（Phase 3，只读）
 */
import "dotenv/config";
import { config } from "dotenv";
import mysql from "mysql2/promise";
config({ path: ".env.development.local" });
const DEPT = 114;

async function main() {
  const c = await mysql.createConnection({
    host: process.env.LEGACY_DB_HOST, port: parseInt(process.env.LEGACY_DB_PORT || "3306"),
    user: process.env.LEGACY_DB_USER, password: process.env.LEGACY_DB_PASSWORD,
    database: process.env.LEGACY_DB_NAME, charset: "utf8mb4", connectTimeout: 15000,
  });
  console.log("✅ 已连接\n");

  // 斗门珠峰学生 id 集合
  const [[{ n: total }]] = await c.query<any[]>(
    `SELECT COUNT(*) n FROM student_student_dept WHERE dept_id=${DEPT} AND deleted=0`);
  console.log(`斗门珠峰关联学生数 = ${total}`);

  // gender 编码确认（全局）
  const [genders] = await c.query<any[]>(
    `SELECT gender g, COUNT(*) n FROM student_info WHERE tenant_id=1 AND deleted=0 GROUP BY gender`);
  console.log("gender 分布:", genders.map((r) => `${r.g}=${r.n}`).join("  "));

  // 斗门珠峰学生数据质量
  const sub = `SELECT student_id FROM student_student_dept WHERE dept_id=${DEPT} AND deleted=0`;
  const [[q]] = await c.query<any[]>(
    `SELECT
       COUNT(*) total,
       SUM(CASE WHEN name IS NULL OR name='' THEN 1 ELSE 0 END) no_name,
       SUM(CASE WHEN mobile IS NULL OR mobile='' THEN 1 ELSE 0 END) no_mobile,
       SUM(CASE WHEN day_of_birth IS NULL THEN 1 ELSE 0 END) no_birth,
       SUM(CASE WHEN user_id IS NULL OR user_id=0 THEN 1 ELSE 0 END) no_member,
       COUNT(DISTINCT id) distinct_id
     FROM student_info WHERE id IN (${sub}) AND deleted=0`);
  console.log(`\n学生主表(student_info)质量：`, JSON.stringify(q));

  // detail 填充
  const [[d]] = await c.query<any[]>(
    `SELECT
       COUNT(*) total,
       SUM(CASE WHEN grade IS NULL OR grade='' THEN 1 ELSE 0 END) no_grade,
       SUM(CASE WHEN classes IS NULL OR classes='' THEN 1 ELSE 0 END) no_class,
       SUM(CASE WHEN parent_name IS NULL OR parent_name='' THEN 1 ELSE 0 END) no_parent,
       SUM(CASE WHEN COALESCE(nursery_school,primary_school,middle_school,high_school) IS NOT NULL THEN 1 ELSE 0 END) has_school
     FROM student_detail WHERE student_id IN (${sub}) AND deleted=0`);
  console.log(`学生详情(student_detail)填充：`, JSON.stringify(d));

  // 脏学校名 distinct 规模（4 字段合一）
  const [[s]] = await c.query<any[]>(
    `SELECT COUNT(DISTINCT v) n FROM (
       SELECT nursery_school v FROM student_detail WHERE student_id IN (${sub}) AND deleted=0 AND nursery_school<>''
       UNION SELECT primary_school FROM student_detail WHERE student_id IN (${sub}) AND deleted=0 AND primary_school<>''
       UNION SELECT middle_school FROM student_detail WHERE student_id IN (${sub}) AND deleted=0 AND middle_school<>''
       UNION SELECT high_school FROM student_detail WHERE student_id IN (${sub}) AND deleted=0 AND high_school<>''
     ) t WHERE v IS NOT NULL`);
  console.log(`\n脏学校名 distinct 总数（4字段合一）= ${s.n}`);

  await c.end();
  console.log("\n✅ 完成（只读）");
}
main().catch((e) => { console.error("❌", e.message); process.exit(1); });
