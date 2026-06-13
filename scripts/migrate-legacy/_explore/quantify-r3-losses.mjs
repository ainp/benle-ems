// R3 量化：04 nullSales（销售置 null）+ 05 skipNoStudent（真未迁学生订单）的真实损失规模
// 关键验证：global user map 能否像 05 学生那样兜底救回跨 dept 销售
// 用法：node scripts/migrate-legacy/_explore/quantify-r3-losses.mjs
import mysql from "mysql2/promise";
import fs from "node:fs";
import path from "node:path";
import { config } from "dotenv";
config({ path: ".env.development" });
config({ path: ".env.development.local" });

const DEPTS = [113, 114, 115, 116, 117, 118, 119, 120, 121, 122, 123, 124, 125, 126, 127];
const IDMAP = "scripts/migrate-legacy/_idmap";
const TARGET = process.env.TARGET ?? "prod";

function mergeTable(phase, table) {
  const re = new RegExp(`^${phase}\\.${TARGET}(\\.d\\d+)?\\.json$`);
  const keys = new Set();
  for (const f of fs.readdirSync(IDMAP)) {
    if (!re.test(f)) continue;
    for (const k of Object.keys(JSON.parse(fs.readFileSync(path.join(IDMAP, f), "utf8"))[table] ?? {})) keys.add(k);
  }
  return keys;
}
// 按 dept 分别加载（区分「本 dept idmap」vs「全局」）
function perDept(phase, table) {
  const m = new Map(); // dept → Set(legacyKey)
  for (const f of fs.readdirSync(IDMAP)) {
    const mt = f.match(new RegExp(`^${phase}\\.${TARGET}(?:\\.d(\\d+))?\\.json$`));
    if (!mt) continue;
    const dept = mt[1] ?? "114";
    const set = m.get(dept) ?? new Set();
    for (const k of Object.keys(JSON.parse(fs.readFileSync(path.join(IDMAP, f), "utf8"))[table] ?? {})) set.add(k);
    m.set(dept, set);
  }
  return m;
}

const globalUser = mergeTable("02_users", "user");
const globalStudent = mergeTable("03_students", "student");
const userByDept = perDept("02_users", "user");
console.log(`global user idmap: ${globalUser.size} | global student idmap: ${globalStudent.size}\n`);

const legacy = await mysql.createConnection({
  host: process.env.LEGACY_DB_HOST, port: parseInt(process.env.LEGACY_DB_PORT || "3306"),
  user: process.env.LEGACY_DB_USER, password: process.env.LEGACY_DB_PASSWORD,
  database: process.env.LEGACY_DB_NAME, charset: "utf8mb4",
});
const q = async (sql) => (await legacy.query(sql))[0];
const deptIn = DEPTS.join(",");

// ---------- 04 nullSales：销售归属置 null 的全局分解 ----------
{
  const leads = await q(`SELECT id, campus_id, sales_user_id FROM marketing_leads
    WHERE deleted=0 AND campus_id IN (${deptIn}) AND sales_user_id IS NOT NULL AND sales_user_id<>0`);
  let localHit = 0, crossDeptRescuable = 0, trueLoss = 0;
  const lossUsers = new Set();
  for (const l of leads) {
    const sid = String(l.sales_user_id);
    const localSet = userByDept.get(String(l.campus_id));
    if (localSet?.has(sid)) { localHit++; continue; }          // 本 dept 命中（当前已正确）
    if (globalUser.has(sid)) { crossDeptRescuable++; continue; } // 跨 dept 销售：global 可救回（当前置 null）
    trueLoss++; lossUsers.add(sid);                              // 真损失：global 也无（员工未迁/已删未纳入）
  }
  console.log(`## 04 nullSales 分解（leads 有销售归属 ${leads.length}）`);
  console.log(`  本 dept 命中(已正确): ${localHit}`);
  console.log(`  ⚠️ 跨 dept 销售可被 global 救回(当前置null): ${crossDeptRescuable}`);
  console.log(`  真损失(global 也无): ${trueLoss}（涉及 ${lossUsers.size} 个旧 user）`);
  if (lossUsers.size) {
    const ids = [...lossUsers].join(",");
    const us = await q(`SELECT id, nickname, mobile, status, (deleted+0) deleted, dept_id FROM system_users WHERE id IN (${ids})`);
    const seen = new Set(us.map((u) => String(u.id)));
    console.log(`  真损失 user 明细（旧库存在 ${us.length}/${lossUsers.size}）:`);
    for (const u of us.slice(0, 20)) console.log(`    - ${u.nickname}（${u.mobile ?? "无"}，dept${u.dept_id}，status=${u.status} deleted=${u.deleted}，旧ID ${u.id}）`);
    const ghost = [...lossUsers].filter((x) => !seen.has(x));
    if (ghost.length) console.log(`    + ${ghost.length} 个旧 user 记录不存在（脏引用）: ${ghost.slice(0, 10).join(",")}`);
  }
}

// ---------- 05 skipNoStudent：真未迁学生的订单（已排除 R1 跨校区） ----------
{
  const orders = await q(`SELECT o.id, o.no, o.student_id, o.dept_id, o.pay_price, o.status, o.create_time
    FROM trade_order o WHERE o.deleted=0 AND o.tenant_id=1 AND o.dept_id IN (${deptIn})`);
  const skip = orders.filter((o) => !globalStudent.has(String(o.student_id)));
  const stuIds = [...new Set(skip.map((o) => o.student_id))].filter(Boolean);
  const stu = stuIds.length ? await q(`SELECT id, name, mobile, (deleted+0) deleted FROM student_info WHERE id IN (${stuIds.join(",")})`) : [];
  const sinfo = new Map(stu.map((s) => [String(s.id), s]));
  const cat = { delStu: 0, aliveStu: 0, noStu: 0, afterSnapshot: 0 };
  for (const o of skip) {
    const s = sinfo.get(String(o.student_id));
    if (!s) { cat.noStu++; continue; }
    if (new Date(o.create_time) >= new Date("2026-06-01")) { cat.afterSnapshot++; continue; }
    if (s.deleted === 1) cat.delStu++; else cat.aliveStu++;
  }
  console.log(`\n## 05 skipNoStudent 分解（学生 global 未迁的订单 ${skip.length}）`);
  console.log(`  学生已删(测试/废弃): ${cat.delStu}`);
  console.log(`  ⚠️ 学生在职但未迁: ${cat.aliveStu}`);
  console.log(`  快照后新单(漂移→R2): ${cat.afterSnapshot}`);
  console.log(`  学生记录不存在: ${cat.noStu}`);
  const alive = skip.filter((o) => { const s = sinfo.get(String(o.student_id)); return s && s.deleted !== 1 && new Date(o.create_time) < new Date("2026-06-01"); });
  for (const o of alive.slice(0, 15)) {
    const s = sinfo.get(String(o.student_id));
    console.log(`    - 订单 ${o.no} dept${o.dept_id} 学生「${s.name}」${s.mobile ?? ""} ¥${(Number(o.pay_price) || 0) / 100} status=${o.status}`);
  }
}

await legacy.end();
