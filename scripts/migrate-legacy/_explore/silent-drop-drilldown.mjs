// 残留定性：增量漂移（迁移快照后旧系统新增） vs 真·静默丢失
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

// 03 残留学生：create_time 分布
{
  const cand = await q(`SELECT DISTINCT ssd.student_id id, si.create_time FROM student_student_dept ssd
    JOIN student_info si ON si.id=ssd.student_id AND si.deleted=0
    WHERE ssd.deleted=0 AND ssd.dept_id IN (${DEPTS})`);
  const keys = loadKeys("03_students", "student");
  const miss = cand.filter((r) => !keys.has(String(r.id)));
  const after = miss.filter((r) => new Date(r.create_time) >= new Date("2026-06-01")).length;
  console.log(`03 残留 ${miss.length}：2026-06-01 后创建 ${after}，之前 ${miss.length - after}`);
  const before = miss.filter((r) => new Date(r.create_time) < new Date("2026-06-01"));
  if (before.length) console.log(`   迁移快照前创建的残留样例 id: ${before.slice(0, 10).map((r) => r.id).join(",")}`);
}
// 05 残留订单：学生 deleted 标记 + 订单时间
{
  const orders = await q(`SELECT o.id, o.no, o.student_id, o.create_time FROM trade_order o
    WHERE o.deleted=0 AND o.tenant_id=1 AND o.dept_id IN (${DEPTS})`);
  const keys = loadKeys("05_orders", "order");
  const miss = orders.filter((r) => !keys.has(String(r.id)));
  const stuIds = [...new Set(miss.map((r) => r.student_id))].filter(Boolean);
  const stu = stuIds.length ? await q(`SELECT id, name, (deleted+0) deleted FROM student_info WHERE id IN (${stuIds.join(",")})`) : [];
  const del = new Map(stu.map((s) => [String(s.id), s.deleted]));
  const ofDeleted = miss.filter((r) => del.get(String(r.student_id)) === 1).length;
  const after = miss.filter((r) => new Date(r.create_time) >= new Date("2026-06-01")).length;
  const other = miss.length - ofDeleted - miss.filter((r) => del.get(String(r.student_id)) !== 1 && new Date(r.create_time) >= new Date("2026-06-01")).length;
  console.log(`05 残留 ${miss.length}：学生已删(测试号等) ${ofDeleted}，6-01 后新订单 ${after}，其余 ${other - ofDeleted < 0 ? 0 : miss.length - ofDeleted - after}`);
  const real = miss.filter((r) => del.get(String(r.student_id)) !== 1 && new Date(r.create_time) < new Date("2026-06-01"));
  if (real.length) console.log(`   ⚠️ 快照前+学生未删的残留订单: ${real.slice(0, 10).map((r) => r.no).join(",")}（共 ${real.length}）`);
}
// 08a/08d/08e 残留时间分布
{
  const ck = loadKeys("08a_classes", "class");
  const cls = await q(`SELECT id, name, create_time FROM classes_info WHERE deleted=0 AND dept_id IN (${DEPTS})`);
  const cm = cls.filter((r) => !ck.has(String(r.id)));
  console.log(`08a 残留 ${cm.length}: ${cm.map((r) => `${r.name}(${String(r.create_time).slice(0, 24)})`).join("; ")}`);
  const sk = loadKeys("08d_schedules", "schedule");
  const sch = await q(`SELECT sc.id, sc.create_time FROM classes_schedule sc JOIN classes_info ci ON ci.id=sc.classes_id
    WHERE sc.deleted=0 AND ci.deleted=0 AND ci.dept_id IN (${DEPTS})`);
  const sm = sch.filter((r) => !sk.has(String(r.id)));
  const sAfter = sm.filter((r) => new Date(r.create_time) >= new Date("2026-06-01")).length;
  console.log(`08d 残留 ${sm.length}：6-01 后创建 ${sAfter}，之前 ${sm.length - sAfter}`);
  const att = await q(`SELECT ca.id, ca.create_time, ca.schedule_id FROM classes_attendance ca
    JOIN classes_info ci ON ci.id=ca.classes_id WHERE ca.deleted=0 AND ci.deleted=0 AND ci.dept_id IN (${DEPTS})`);
  const schKeys = sk;
  const attOnMigSch = att.filter((r) => schKeys.has(String(r.schedule_id)));
  const aAfter = att.filter((r) => new Date(r.create_time) >= new Date("2026-06-08")).length;
  console.log(`08e 旧库考勤 ${att.length}（挂已迁排课 ${attOnMigSch.length}）：6-08 后新增 ${aAfter}`);
}
await legacy.end();
