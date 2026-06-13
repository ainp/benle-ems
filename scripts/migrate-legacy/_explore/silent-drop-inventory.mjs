// W4 全阶段静默丢弃盘点（只读）：旧库候选 vs 已迁（idmap / prod DB），残留给人类可读样例
// 用法：node scripts/migrate-legacy/_explore/silent-drop-inventory.mjs
import mysql from "mysql2/promise";
import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";
import { config } from "dotenv";
config({ path: ".env.development" });
config({ path: ".env.development.local" });

const DEPTS = [113, 114, 115, 116, 117, 118, 119, 120, 121, 122, 123, 124, 125, 126, 127];
const IDMAP = "scripts/migrate-legacy/_idmap";

function loadUnion(phase, table) {
  const re = new RegExp(`^${phase}\\.prod(\\.d\\d+)?\\.json$`);
  const keys = new Set(); const vals = new Set();
  for (const f of fs.readdirSync(IDMAP)) {
    if (!re.test(f)) continue;
    const m = JSON.parse(fs.readFileSync(path.join(IDMAP, f), "utf8"))[table] ?? {};
    for (const [k, v] of Object.entries(m)) { keys.add(k); vals.add(v); }
  }
  return { keys, vals };
}

function prodSql(sql) {
  return execSync(`ssh deploy@ems.ben-le.cn "docker exec -i postgres-claude psql -U ems_prod -d ems -tA"`,
    { encoding: "utf8", input: sql, maxBuffer: 64 * 1024 * 1024 }).trim();
}

const legacy = await mysql.createConnection({
  host: process.env.LEGACY_DB_HOST, port: parseInt(process.env.LEGACY_DB_PORT || "3306"),
  user: process.env.LEGACY_DB_USER, password: process.env.LEGACY_DB_PASSWORD,
  database: process.env.LEGACY_DB_NAME, charset: "utf8mb4",
});
const q = async (sql) => (await legacy.query(sql))[0];
const deptIn = DEPTS.join(",");
const out = [];
const section = (s) => { out.push(s); console.log(s); };

section(`# 迁移静默丢弃盘点（prod, ${new Date().toISOString().slice(0, 10)}）`);
section(`\n口径：旧库候选 = 各阶段迁移脚本同款 WHERE；已迁 = idmap 全 dept 合并（无 idmap 阶段用 prod DB 业务键比对）。`);

// ---------- 03 学生 ----------
{
  const cand = await q(`SELECT DISTINCT ssd.student_id id, si.name, si.mobile, ssd.dept_id
    FROM student_student_dept ssd JOIN student_info si ON si.id=ssd.student_id AND si.deleted=0
    WHERE ssd.deleted=0 AND ssd.dept_id IN (${deptIn})`);
  const { keys } = loadUnion("03_students", "student");
  const miss = cand.filter((r) => !keys.has(String(r.id)));
  section(`\n## 03 学生：候选 ${cand.length} / 已迁 ${keys.size} / 残留 ${miss.length}`);
  for (const m of miss.slice(0, 20)) section(`  - ${m.name}（${m.mobile ?? "无手机"}，dept ${m.dept_id}，旧ID ${m.id}）`);
}

// ---------- 04 线索 ----------
{
  const [{ n }] = await q(`SELECT count(*) n FROM marketing_leads WHERE deleted=0 AND campus_id IN (${deptIn})`);
  const { keys } = loadUnion("04_marketing", "lead");
  section(`\n## 04 线索：候选 ${n} / 已迁 ${keys.size} / 残留 ${n - keys.size}`);
}

// ---------- 05 订单 + 订单项 ----------
{
  const orders = await q(`SELECT id, no, student_id FROM trade_order WHERE deleted=0 AND tenant_id=1 AND dept_id IN (${deptIn})`);
  const { keys: orderKeys } = loadUnion("05_orders", "order");
  const missO = orders.filter((r) => !orderKeys.has(String(r.id)));
  section(`\n## 05 订单：候选 ${orders.length} / 已迁 ${orderKeys.size} / 残留 ${missO.length}`);
  if (missO.length) {
    const stuIds = [...new Set(missO.map((r) => r.student_id))].filter(Boolean);
    const names = stuIds.length ? await q(`SELECT id, name, mobile FROM student_info WHERE id IN (${stuIds.join(",")})`) : [];
    const nm = new Map(names.map((s) => [String(s.id), s]));
    for (const m of missO.slice(0, 20)) {
      const s = nm.get(String(m.student_id));
      section(`  - 订单 ${m.no}（学生 ${s?.name ?? m.student_id} ${s?.mobile ?? ""}）`);
    }
  }
  const migratedOrderIds = orders.filter((r) => orderKeys.has(String(r.id))).map((r) => r.id);
  let missItems = 0, candItems = 0;
  const { keys: itemKeys } = loadUnion("05_orders", "orderItem");
  for (let i = 0; i < migratedOrderIds.length; i += 5000) {
    const items = await q(`SELECT id FROM trade_order_item WHERE deleted=0 AND tenant_id=1 AND order_id IN (${migratedOrderIds.slice(i, i + 5000).join(",")})`);
    candItems += items.length;
    missItems += items.filter((r) => !itemKeys.has(String(r.id))).length;
  }
  section(`## 05 订单项（仅已迁订单的）：候选 ${candItems} / idmap ${itemKeys.size} / 残留 ${missItems}`);
}

// ---------- 06 支付 ----------
{
  const [{ n }] = await q(`SELECT count(*) n FROM trade_order WHERE deleted=0 AND tenant_id=1 AND dept_id IN (${deptIn}) AND pay_order_id IS NOT NULL`);
  const { keys } = loadUnion("06_payments", "payment");
  section(`\n## 06 支付：候选(带 pay_order 的订单) ${n} / payment idmap ${keys.size}（keyed by 旧订单，差值=未带支付迁移的订单）`);
}

// ---------- 02 用户 ----------
{
  const users = await q(`SELECT id, nickname, mobile, dept_id FROM system_users WHERE (deleted+0)=0 AND status=0 AND dept_id IN (${deptIn})`);
  const { keys } = loadUnion("02_users", "user");
  const miss = users.filter((r) => !keys.has(String(r.id)));
  section(`\n## 02 员工账号：旧库在职 ${users.length} / 已迁 ${keys.size} / 未迁 ${miss.length}（02 按角色选迁，未迁≠错误，列出供核对）`);
  for (const m of miss.slice(0, 25)) section(`  - ${m.nickname}（${m.mobile ?? "无手机"}，dept ${m.dept_id}，旧ID ${m.id}）`);
}

// ---------- 08a 班级 / 08d 排课 ----------
{
  const [{ n: nc }] = await q(`SELECT count(*) n FROM classes_info WHERE deleted=0 AND dept_id IN (${deptIn})`);
  const { keys: ck } = loadUnion("08a_classes", "class");
  section(`\n## 08a 班级：候选 ${nc} / 已迁 ${ck.size} / 残留 ${nc - ck.size}`);
  const [{ n: ns }] = await q(`SELECT count(*) n FROM classes_schedule sc JOIN classes_info ci ON ci.id=sc.classes_id
    WHERE sc.deleted=0 AND ci.deleted=0 AND ci.dept_id IN (${deptIn})`);
  const { keys: sk } = loadUnion("08d_schedules", "schedule");
  section(`## 08d 排课：候选 ${ns} / 已迁 ${sk.size} / 残留 ${ns - sk.size}`);
}

// ---------- 08b 班级学生（业务键比对：旧 pair → 新 pair） ----------
{
  const pairs = await q(`SELECT cs.classes_id, cs.student_id FROM classes_student cs
    JOIN classes_info ci ON ci.id=cs.classes_id WHERE cs.deleted=0 AND ci.deleted=0 AND ci.dept_id IN (${deptIn})`);
  const cls = loadUnion("08a_classes", "class");
  const clsMap = new Map(); // 旧 class id → 新 id
  for (const f of fs.readdirSync(IDMAP)) {
    if (!/^08a_classes\.prod(\.d\d+)?\.json$/.test(f)) continue;
    for (const [k, v] of Object.entries(JSON.parse(fs.readFileSync(path.join(IDMAP, f), "utf8")).class ?? {})) clsMap.set(k, v);
  }
  const stuMap = new Map();
  for (const f of fs.readdirSync(IDMAP)) {
    if (!/^03_students\.prod(\.d\d+)?\.json$/.test(f)) continue;
    for (const [k, v] of Object.entries(JSON.parse(fs.readFileSync(path.join(IDMAP, f), "utf8")).student ?? {})) stuMap.set(k, v);
  }
  const expected = new Set();
  let unmappable = 0;
  for (const p of pairs) {
    const c = clsMap.get(String(p.classes_id)), s = stuMap.get(String(p.student_id));
    if (c && s) expected.add(`${c}|${s}`); else unmappable++;
  }
  const have = new Set(prodSql(`SELECT "classId"||'|'||"studentId" FROM class_students;`).split("\n").filter(Boolean));
  let missing = 0; const missSample = [];
  for (const e of expected) if (!have.has(e)) { missing++; if (missSample.length < 10) missSample.push(e); }
  section(`\n## 08b 班级学生：旧 pair ${pairs.length} / 可映射 ${expected.size}（键缺失 ${unmappable}） / 新库缺失 ${missing}`);
  for (const m of missSample) section(`  - 缺失 pair: ${m}`);
}

// ---------- 08e 考勤（数量级比对） ----------
{
  const [{ n }] = await q(`SELECT count(*) n FROM classes_attendance ca JOIN classes_info ci ON ci.id=ca.classes_id
    WHERE ca.deleted=0 AND ci.deleted=0 AND ci.dept_id IN (${deptIn})`);
  const schIds = [...loadUnion("08d_schedules", "schedule").vals];
  let have = 0;
  for (let i = 0; i < schIds.length; i += 10000) {
    have += Number(prodSql(`SELECT count(*) FROM attendances WHERE "scheduleId" IN (${schIds.slice(i, i + 10000).map((x) => `'${x}'`).join(",")});`));
  }
  section(`\n## 08e 考勤：旧库候选 ${n} / 新库(迁移排课上的) ${have} / 差值 ${n - have}（新库含上线后新点名，差值为下限估计）`);
}

// ---------- 07 家长账号（语义近似） ----------
{
  const [{ n }] = await q(`SELECT count(DISTINCT si.user_id) n FROM student_info si
    JOIN student_student_dept ssd ON ssd.student_id=si.id AND ssd.deleted=0 AND ssd.dept_id IN (${deptIn})
    WHERE si.deleted=0 AND si.user_id IS NOT NULL AND si.user_id<>0`);
  const have = prodSql(`SELECT count(*) FROM member_users;`);
  section(`\n## 07 家长账号：旧库关联 member ${n} / 新库 member_users ${have}（07 按 mobile 合并去重，数量差≠丢失，仅供量级核对）`);
}

await legacy.end();
fs.writeFileSync("tasks/review_migration_silent_drops.md", out.join("\n") + "\n");
console.log("\n报告已写入 tasks/review_migration_silent_drops.md");
