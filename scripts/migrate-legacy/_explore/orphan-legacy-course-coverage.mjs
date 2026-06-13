// 探查：807 条人工清单孤儿行，旧库 course_id 能否经 06_products spu idmap 精确解析
import mysql from "mysql2/promise";
import fs from "node:fs";
import path from "node:path";
import { config } from "dotenv";
config({ path: ".env.development" });
config({ path: ".env.development.local" });

const DIR = "scripts/migrate-legacy/_idmap";
// 反向 map：新 ClassHour.id → 旧 student_class_hour.id（合并所有 prod dept 文件）
const newToOld = new Map();
for (const f of fs.readdirSync(DIR)) {
  if (!/^06m_class_hours\.prod(\.d\d+)?\.json$/.test(f)) continue;
  const m = JSON.parse(fs.readFileSync(path.join(DIR, f), "utf8")).classHour ?? {};
  for (const [oldId, newId] of Object.entries(m)) newToOld.set(newId, oldId);
}
console.log(`classHour idmap 反向映射: ${newToOld.size} 条`);

// spu → 新 courseId
const spuMap = JSON.parse(fs.readFileSync(path.join(DIR, "06_products.prod.json"), "utf8")).spu ?? {};
console.log(`06_products spu 映射: ${Object.keys(spuMap).length} 条`);

// 人工清单
const csv = fs.readFileSync("scripts/migrate-legacy/_data/orphan_classhour_manual_prod.csv", "utf8").trim().split("\n").slice(1);
const manual = csv.map((l) => l.split(",")[0]);
console.log(`人工清单: ${manual.length} 条`);

const oldIds = manual.map((id) => newToOld.get(id)).filter(Boolean);
console.log(`命中 idmap（可反查旧行）: ${oldIds.length} 条`);

const conn = await mysql.createConnection({
  host: process.env.LEGACY_DB_HOST, port: parseInt(process.env.LEGACY_DB_PORT || "3306"),
  user: process.env.LEGACY_DB_USER, password: process.env.LEGACY_DB_PASSWORD,
  database: process.env.LEGACY_DB_NAME, charset: "utf8mb4",
});
const [rows] = await conn.query(
  `SELECT id, course_id, course_tag, order_id, order_item_id FROM student_class_hour WHERE id IN (${oldIds.join(",")})`);
await conn.end();

let hasCourseId = 0, spuHit = 0, noCourse = 0;
const unmappedSpu = new Map();
for (const r of rows) {
  if (r.course_id == null || Number(r.course_id) === 0) { noCourse++; continue; }
  hasCourseId++;
  if (spuMap[String(r.course_id)]) spuHit++;
  else unmappedSpu.set(String(r.course_id), (unmappedSpu.get(String(r.course_id)) ?? 0) + 1);
}
console.log(`\n旧行 ${rows.length} 条：course_id 非空 ${hasCourseId}，其中 spu idmap 命中 ${spuHit}，未命中 spu 种类 ${unmappedSpu.size}，course_id 为空 ${noCourse}`);
if (unmappedSpu.size) {
  console.log("未命中 spu Top10:", [...unmappedSpu.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10));
}
