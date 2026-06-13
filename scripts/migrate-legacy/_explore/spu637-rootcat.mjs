import mysql from "mysql2/promise";
import { config } from "dotenv";
config({ path: ".env.development" });
config({ path: ".env.development.local" });
const conn = await mysql.createConnection({
  host: process.env.LEGACY_DB_HOST, port: parseInt(process.env.LEGACY_DB_PORT || "3306"),
  user: process.env.LEGACY_DB_USER, password: process.env.LEGACY_DB_PASSWORD,
  database: process.env.LEGACY_DB_NAME, charset: "utf8mb4",
});
// 1. 637 空 tag 行的 root_category_id 分布
const [r1] = await conn.query(`
  SELECT sch.root_category_id, pc.name, count(*) n, sum(sch.period_remains) remains
  FROM student_class_hour sch LEFT JOIN product_category pc ON pc.id = sch.root_category_id
  WHERE sch.tenant_id=1 AND sch.deleted=0 AND sch.course_id=637 AND (sch.course_tag IS NULL OR sch.course_tag='')
  GROUP BY sch.root_category_id, pc.name ORDER BY n DESC`);
console.log("637 + 空tag 行的 root_category_id 分布:");
for (const r of r1) console.log(`  cat=${r.root_category_id} 「${r.name}」 ${r.n} 行 / 剩余 ${r.remains}`);
// 2. 全表 root_category_id 分布
const [r2] = await conn.query(`
  SELECT sch.root_category_id, pc.name, count(*) n
  FROM student_class_hour sch LEFT JOIN product_category pc ON pc.id = sch.root_category_id
  WHERE sch.tenant_id=1 AND sch.deleted=0
  GROUP BY sch.root_category_id, pc.name ORDER BY n DESC LIMIT 15`);
console.log("\n全表 root_category_id 分布(top15):");
for (const r of r2) console.log(`  cat=${r.root_category_id} 「${r.name}」 ${r.n} 行`);
await conn.end();
