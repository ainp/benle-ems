/**
 * 04_explore_marketing - 营销表探查（Phase 3b，只读）
 */
import "dotenv/config";
import { config } from "dotenv";
import mysql from "mysql2/promise";
config({ path: ".env.development.local" });
const DEPT = 114;

async function desc(c: mysql.Connection, db: string, t: string) {
  console.log(`\n===== DESCRIBE ${t} =====`);
  const [cols] = await c.query<any[]>(
    `SELECT column_name n, column_type ty, column_comment cc FROM information_schema.columns
     WHERE table_schema=? AND table_name=? ORDER BY ordinal_position`, [db, t]);
  for (const x of cols) console.log(`  ${String(x.n).padEnd(22)} ${String(x.ty).padEnd(16)} ${x.cc || ""}`);
}

async function main() {
  const c = await mysql.createConnection({
    host: process.env.LEGACY_DB_HOST, port: parseInt(process.env.LEGACY_DB_PORT || "3306"),
    user: process.env.LEGACY_DB_USER, password: process.env.LEGACY_DB_PASSWORD,
    database: process.env.LEGACY_DB_NAME, charset: "utf8mb4", connectTimeout: 15000,
  });
  const db = process.env.LEGACY_DB_NAME!;
  console.log("✅ 已连接");

  // 1. leads 一对一性 + 范围
  const [[lc]] = await c.query<any[]>(
    `SELECT COUNT(*) total, COUNT(DISTINCT student_id) distinct_stu,
            SUM(CASE WHEN student_id IS NULL OR student_id=0 THEN 1 ELSE 0 END) no_stu
     FROM marketing_leads WHERE campus_id=${DEPT} AND deleted=0`);
  console.log(`\nmarketing_leads(campus=${DEPT}): 总 ${lc.total} / distinct student ${lc.distinct_stu} / 无student ${lc.no_stu}`);
  console.log(`  → ${lc.total === lc.distinct_stu ? "一对一✓" : "一对多（需合并/取最新）⚠"}`);

  await desc(c, db, "marketing_follow");
  await desc(c, db, "marketing_visit");

  // follow / visit 关联与范围（先看是否有 campus_id / leads_id / student_id）
  for (const t of ["marketing_follow", "marketing_visit"]) {
    const [cols] = await c.query<any[]>(
      `SELECT column_name n FROM information_schema.columns WHERE table_schema=? AND table_name=?`, [db, t]);
    const names = cols.map((x: any) => x.n);
    const keyCol = names.includes("campus_id") ? "campus_id" : names.includes("leads_id") ? "leads_id" : names.includes("student_id") ? "student_id" : null;
    console.log(`\n${t} 关联字段候选: ${["campus_id", "leads_id", "student_id"].filter((k) => names.includes(k)).join(", ") || "无"}`);
    if (names.includes("campus_id")) {
      const [[r]] = await c.query<any[]>(`SELECT COUNT(*) n FROM ${t} WHERE campus_id=${DEPT} AND deleted=0`);
      console.log(`  ${t}(campus=${DEPT}) = ${r.n}`);
    } else if (names.includes("leads_id")) {
      const [[r]] = await c.query<any[]>(
        `SELECT COUNT(*) n FROM ${t} WHERE deleted=0 AND leads_id IN (SELECT id FROM marketing_leads WHERE campus_id=${DEPT} AND deleted=0)`);
      console.log(`  ${t}(via leads campus=${DEPT}) = ${r.n}`);
    }
  }

  await c.end();
  console.log("\n✅ 完成（只读）");
}
main().catch((e) => { console.error("❌", e.message); process.exit(1); });
