import mysql from "mysql2/promise";
import { config } from "dotenv";
config({ path: ".env.development" });
config({ path: ".env.development.local" });
const conn = await mysql.createConnection({
  host: process.env.LEGACY_DB_HOST, port: parseInt(process.env.LEGACY_DB_PORT || "3306"),
  user: process.env.LEGACY_DB_USER, password: process.env.LEGACY_DB_PASSWORD,
  database: process.env.LEGACY_DB_NAME, charset: "utf8mb4",
});
const [rows] = await conn.query(`
  SELECT course_tag, count(*) n, sum(period_remains) remains
  FROM student_class_hour WHERE tenant_id=1 AND deleted=0 AND course_id=637
  GROUP BY course_tag ORDER BY n DESC`);
console.log("spu 637 行的 course_tag 分布:");
for (const r of rows) console.log(`  ${String(r.course_tag || "(空)").padEnd(14)} ${r.n} 行 / 剩余 ${r.remains}`);
await conn.end();
