import mysql from "mysql2/promise";
import fs from "node:fs";
import path from "node:path";
import { config } from "dotenv";
config({ path: ".env.development" });
config({ path: ".env.development.local" });
const DEPTS = "113,114,115,116,117,118,119,120,121,122,123,124,125,126,127";
const IDMAP = "scripts/migrate-legacy/_idmap";
const TARGET = process.env.TARGET ?? "prod";
// 学生 → 在哪个 dept 的 03 idmap 文件里
const stuDept = new Map();
for (const f of fs.readdirSync(IDMAP)) {
  const m = f.match(new RegExp(`^03_students\\.${TARGET}(?:\\.d(\\d+))?\\.json$`));
  if (!m) continue;
  const dept = m[1] ?? "114";
  for (const k of Object.keys(JSON.parse(fs.readFileSync(path.join(IDMAP, f), "utf8")).student ?? {})) {
    if (!stuDept.has(k)) stuDept.set(k, new Set());
    stuDept.get(k).add(dept);
  }
}
const orderKeys = new Set();
for (const f of fs.readdirSync(IDMAP)) {
  if (!new RegExp(`^05_orders\\.${TARGET}(\\.d\\d+)?\\.json$`).test(f)) continue;
  for (const k of Object.keys(JSON.parse(fs.readFileSync(path.join(IDMAP, f), "utf8")).order ?? {})) orderKeys.add(k);
}
const legacy = await mysql.createConnection({
  host: process.env.LEGACY_DB_HOST, port: parseInt(process.env.LEGACY_DB_PORT || "3306"),
  user: process.env.LEGACY_DB_USER, password: process.env.LEGACY_DB_PASSWORD,
  database: process.env.LEGACY_DB_NAME, charset: "utf8mb4",
});
const [orders] = await legacy.query(`SELECT o.id, o.no, o.student_id, o.dept_id, o.pay_price, o.create_time FROM trade_order o
  WHERE o.deleted=0 AND o.tenant_id=1 AND o.dept_id IN (${DEPTS})`);
const [stuRows] = await legacy.query(`SELECT id, (deleted+0) deleted FROM student_info`);
const stuDel = new Map(stuRows.map((s) => [String(s.id), s.deleted]));
let cross = 0, sameDept = 0;
const sameSample = [];
for (const o of orders) {
  if (orderKeys.has(String(o.id)) || new Date(o.create_time) >= new Date("2026-06-01")) continue;
  if (stuDel.get(String(o.student_id)) !== 0) continue;
  const depts = stuDept.get(String(o.student_id));
  if (!depts) continue; // 学生未迁
  if (depts.has(String(o.dept_id))) { sameDept++; if (sameSample.length < 8) sameSample.push(`${o.no} dept${o.dept_id}`); }
  else cross++;
}
console.log(`漏迁 256 单归因：跨校区（学生迁在别的 dept）${cross} / 同 dept 仍漏 ${sameDept}`);
if (sameSample.length) console.log("同 dept 漏迁样例:", sameSample.join("; "));
await legacy.end();
