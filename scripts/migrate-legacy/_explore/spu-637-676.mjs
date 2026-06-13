import mysql from "mysql2/promise";
import { config } from "dotenv";
config({ path: ".env.development" });
config({ path: ".env.development.local" });
const conn = await mysql.createConnection({
  host: process.env.LEGACY_DB_HOST, port: parseInt(process.env.LEGACY_DB_PORT || "3306"),
  user: process.env.LEGACY_DB_USER, password: process.env.LEGACY_DB_PASSWORD,
  database: process.env.LEGACY_DB_NAME, charset: "utf8mb4",
});
const [rows] = await conn.query("SELECT * FROM product_spu WHERE id IN (637, 676)");
for (const r of rows) console.log(Object.fromEntries(Object.entries(r).filter(([k,v]) => v != null && k !== 'description' && k !== 'detail').map(([k,v]) => [k, String(v).slice(0,60)])));
// 全库 student_class_hour 的 course_id 在 product_spu 缺失情况
const [miss] = await conn.query(`
  SELECT sch.course_id, count(*) n FROM student_class_hour sch
  LEFT JOIN product_spu sp ON sp.id = sch.course_id
  WHERE sch.tenant_id=1 AND sch.deleted=0 AND sp.id IS NULL
  GROUP BY sch.course_id ORDER BY n DESC LIMIT 10`);
console.log("course_id 在 product_spu 不存在的:", miss);
await conn.end();
