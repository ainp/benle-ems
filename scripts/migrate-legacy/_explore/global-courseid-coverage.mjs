// 全局：legacy student_class_hour.course_id 经 spu idmap 的覆盖率 + 未覆盖 spu 明细
import mysql from "mysql2/promise";
import fs from "node:fs";
import { config } from "dotenv";
config({ path: ".env.development" });
config({ path: ".env.development.local" });
const spuMap = JSON.parse(fs.readFileSync("scripts/migrate-legacy/_idmap/06_products.prod.json", "utf8")).spu ?? {};
const conn = await mysql.createConnection({
  host: process.env.LEGACY_DB_HOST, port: parseInt(process.env.LEGACY_DB_PORT || "3306"),
  user: process.env.LEGACY_DB_USER, password: process.env.LEGACY_DB_PASSWORD,
  database: process.env.LEGACY_DB_NAME, charset: "utf8mb4",
});
const [agg] = await conn.query(`
  SELECT sch.course_id, sp.name, sp.status, sp.category_id, pc.name AS cat_name, count(*) n, sum(sch.period_remains) remains
  FROM student_class_hour sch
  LEFT JOIN product_spu sp ON sp.id = sch.course_id
  LEFT JOIN product_category pc ON pc.id = sp.category_id
  WHERE sch.tenant_id = 1 AND sch.deleted = 0
  GROUP BY sch.course_id, sp.name, sp.status, sp.category_id, pc.name`);
let hit = 0, miss = 0;
const missing = [];
for (const r of agg) {
  if (spuMap[String(r.course_id)]) hit += r.n;
  else { miss += r.n; missing.push(r); }
}
console.log(`全库 student_class_hour: spu idmap 命中 ${hit} 行 / 未命中 ${miss} 行`);
console.log("\n未命中 spu 明细（按行数排序）:");
for (const r of missing.sort((a, b) => b.n - a.n)) {
  console.log(`  spu=${r.course_id} 「${r.name}」 status=${r.status} 分类=${r.cat_name}(${r.category_id}) → ${r.n} 行 / 剩余 ${r.remains}`);
}
await conn.end();
