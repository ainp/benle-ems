import mysql from "mysql2/promise";
import fs from "node:fs";
import path from "node:path";
import { config } from "dotenv";
config({ path: ".env.development" });
config({ path: ".env.development.local" });
const DEPTS = "113,114,115,116,117,118,119,120,121,122,123,124,125,126,127";
const IDMAP = "scripts/migrate-legacy/_idmap";
const loadKeys = (phase, table) => {
  const re = new RegExp(`^${phase}\\.prod(\\.d\\d+)?\\.json$`);
  const keys = new Set();
  for (const f of fs.readdirSync(IDMAP)) {
    if (!re.test(f)) continue;
    for (const k of Object.keys(JSON.parse(fs.readFileSync(path.join(IDMAP, f), "utf8"))[table] ?? {})) keys.add(k);
  }
  return keys;
};
const legacy = await mysql.createConnection({
  host: process.env.LEGACY_DB_HOST, port: parseInt(process.env.LEGACY_DB_PORT || "3306"),
  user: process.env.LEGACY_DB_USER, password: process.env.LEGACY_DB_PASSWORD,
  database: process.env.LEGACY_DB_NAME, charset: "utf8mb4",
});
const q = async (sql) => (await legacy.query(sql))[0];

// 05 残留 298 单（快照前+学生未删）：学生是否已全局迁移 + dept 分布 + 金额
{
  const orders = await q(`SELECT o.id, o.no, o.student_id, o.dept_id, o.pay_price, o.create_time FROM trade_order o
    WHERE o.deleted=0 AND o.tenant_id=1 AND o.dept_id IN (${DEPTS})`);
  const keys = loadKeys("05_orders", "order");
  const stuKeys = loadKeys("03_students", "student");
  const miss = orders.filter((r) => !keys.has(String(r.id)) && new Date(r.create_time) < new Date("2026-06-01"));
  const stuIds = [...new Set(miss.map((r) => r.student_id))].filter(Boolean);
  const stu = stuIds.length ? await q(`SELECT id, name, (deleted+0) deleted FROM student_info WHERE id IN (${stuIds.join(",")})`) : [];
  const sinfo = new Map(stu.map((s) => [String(s.id), s]));
  const cats = { delStu: 0, stuMigrated: 0, stuNotMigrated: 0, noStu: 0 };
  const migratedSample = [];
  let migratedPay = 0;
  for (const m of miss) {
    const s = sinfo.get(String(m.student_id));
    if (!s) { cats.noStu++; continue; }
    if (s.deleted === 1) { cats.delStu++; continue; }
    if (stuKeys.has(String(m.student_id))) {
      cats.stuMigrated++; migratedPay += Number(m.pay_price) || 0;
      if (migratedSample.length < 10) migratedSample.push(`${m.no} dept${m.dept_id} ${s.name} ¥${(Number(m.pay_price) || 0) / 100}`);
    } else cats.stuNotMigrated++;
  }
  console.log(`05 快照前残留 ${miss.length}：学生已删 ${cats.delStu} / 学生记录不存在 ${cats.noStu} / 学生未迁 ${cats.stuNotMigrated} / ⚠️学生已迁但订单没迁 ${cats.stuMigrated}（实付合计 ¥${migratedPay / 100}）`);
  for (const s of migratedSample) console.log(`   - ${s}`);
}
// 08e 差值归因：挂已删排课的考勤
{
  const [{ n }] = await q(`SELECT count(*) n FROM classes_attendance ca
    JOIN classes_info ci ON ci.id=ca.classes_id
    LEFT JOIN classes_schedule sc ON sc.id=ca.schedule_id
    WHERE ca.deleted=0 AND ci.deleted=0 AND ci.dept_id IN (${DEPTS}) AND (sc.id IS NULL OR sc.deleted=1)`);
  console.log(`08e 挂「已删/不存在排课」的旧考勤: ${n}（旧系统自身孤儿，08e 不迁属预期）`);
}
await legacy.end();
