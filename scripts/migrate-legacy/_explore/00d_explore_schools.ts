/**
 * 00d_explore_schools - 旧库学校名脏数据抽样（Phase 0，只读）
 * 评估 student_detail 学校字段的规范程度，决定脏名→规范字典匹配器复杂度。
 * 仅看选定校区(默认斗门珠峰 114)的学生，贴近实际迁移子集。
 */
import "dotenv/config";
import { config } from "dotenv";
import mysql from "mysql2/promise";
config({ path: ".env.development.local" });

const DEPT = parseInt(process.env.EXPLORE_DEPT || "114"); // 斗门珠峰

async function main() {
  const conn = await mysql.createConnection({
    host: process.env.LEGACY_DB_HOST, port: parseInt(process.env.LEGACY_DB_PORT || "3306"),
    user: process.env.LEGACY_DB_USER, password: process.env.LEGACY_DB_PASSWORD,
    database: process.env.LEGACY_DB_NAME, charset: "utf8mb4", connectTimeout: 15000,
  });
  console.log(`✅ 已连接（探查 dept=${DEPT} 学生的学校字段）\n`);

  // 该校区学生 id 集合（student_student_dept）
  const fields = ["nursery_school", "primary_school", "middle_school", "high_school"];
  for (const f of fields) {
    console.log(`\n===== ${f} 非空 distinct top 25（dept=${DEPT}）=====`);
    try {
      const [rows] = await conn.query<any[]>(
        `SELECT sd.${f} AS s, COUNT(*) AS n
         FROM student_detail sd
         JOIN student_student_dept ssd ON ssd.student_id = sd.student_id AND ssd.deleted=0
         WHERE ssd.dept_id=? AND sd.deleted=0 AND sd.${f} IS NOT NULL AND sd.${f}<>''
         GROUP BY sd.${f} ORDER BY n DESC LIMIT 25`,
        [DEPT]
      );
      const [[tot]] = await conn.query<any[]>(
        `SELECT COUNT(DISTINCT sd.${f}) AS d
         FROM student_detail sd
         JOIN student_student_dept ssd ON ssd.student_id = sd.student_id AND ssd.deleted=0
         WHERE ssd.dept_id=? AND sd.deleted=0 AND sd.${f} IS NOT NULL AND sd.${f}<>''`,
        [DEPT]
      );
      console.log(`  (distinct 总数: ${tot.d})`);
      for (const r of rows) console.log(`  ${String(r.n).padStart(4)}  ${r.s}`);
    } catch (e: any) { console.log(`  (失败: ${e.message})`); }
  }
  await conn.end();
  console.log("\n✅ 完成（只读）");
}
main().catch((e) => { console.error("❌", e.message); process.exit(1); });
