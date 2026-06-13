// 量化 02 各 dept 漏迁员工：现在代码 idSet（dept全员∪业务引用, tenant=1）vs prod 02 idmap
// 用法：node scripts/migrate-legacy/_explore/quantify-02-unmigrated.mjs
import mysql from "mysql2/promise";
import fs from "node:fs";
import path from "node:path";
import { config } from "dotenv";
config({ path: ".env.development" });
config({ path: ".env.development.local" });

const DEPTS = [113, 114, 115, 116, 117, 118, 119, 120, 121, 122, 123, 124, 125, 126, 127];
const IDMAP = "scripts/migrate-legacy/_idmap";
const TARGET = process.env.TARGET ?? "prod";

function deptUserKeys(dept) {
  const suffix = dept === 114 ? "" : `.d${dept}`;
  const f = path.join(IDMAP, `02_users.${TARGET}${suffix}.json`);
  if (!fs.existsSync(f)) return new Set();
  return new Set(Object.keys(JSON.parse(fs.readFileSync(f, "utf8")).user ?? {}));
}
// 全局 02 idmap（跨 dept 复用：员工可能在别的 dept 迁了）
const globalUser = new Set();
for (const f of fs.readdirSync(IDMAP)) {
  if (!new RegExp(`^02_users\\.${TARGET}(\\.d\\d+)?\\.json$`).test(f)) continue;
  for (const k of Object.keys(JSON.parse(fs.readFileSync(path.join(IDMAP, f), "utf8")).user ?? {})) globalUser.add(k);
}

const legacy = await mysql.createConnection({
  host: process.env.LEGACY_DB_HOST, port: parseInt(process.env.LEGACY_DB_PORT || "3306"),
  user: process.env.LEGACY_DB_USER, password: process.env.LEGACY_DB_PASSWORD,
  database: process.env.LEGACY_DB_NAME, charset: "utf8mb4",
});
const q = async (sql) => (await legacy.query(sql))[0];

let grandTotal = 0;
const allMissing = new Set();
for (const dept of DEPTS) {
  // 现在代码的 idSet 第一层 + 业务引用
  const rows = await q(`
    SELECT id FROM system_users WHERE dept_id=${dept} AND tenant_id=1
    UNION SELECT DISTINCT ct.user_id FROM classes_teacher ct JOIN classes_info ci ON ci.id=ct.classes_id WHERE ci.dept_id=${dept} AND ct.deleted=0
    UNION SELECT DISTINCT seller_id FROM trade_order WHERE dept_id=${dept} AND deleted=0
    UNION SELECT DISTINCT sales_user_id FROM marketing_leads WHERE campus_id=${dept} AND deleted=0
    UNION SELECT DISTINCT sales_sub_user_id FROM marketing_leads WHERE campus_id=${dept} AND deleted=0
    UNION SELECT DISTINCT telemarketing_user_id FROM marketing_leads WHERE campus_id=${dept} AND deleted=0
    UNION SELECT DISTINCT marketer_user_id FROM marketing_leads WHERE campus_id=${dept} AND deleted=0
    UNION SELECT DISTINCT receptionist_user_id FROM marketing_leads WHERE campus_id=${dept} AND deleted=0`);
  const idSet = rows.map((r) => r.id).filter((x) => x != null).map(String);
  // 漏迁 = idSet 中不在全局 02 idmap 的（跨 dept 复用也算已迁）
  const missing = idSet.filter((id) => !globalUser.has(id));
  if (missing.length) {
    grandTotal += missing.length;
    missing.forEach((m) => allMissing.add(m));
    console.log(`dept${dept}: idSet ${idSet.length} / 漏迁 ${missing.length}`);
  }
}
console.log(`\n全 dept 漏迁员工合计(去重): ${allMissing.size}（含跨 dept 重复计 ${grandTotal}）`);

// 漏迁员工明细 + 业务影响（订单 seller + 线索 sales）
if (allMissing.size) {
  const ids = [...allMissing].join(",");
  const us = await q(`SELECT id, nickname, mobile, status, (deleted+0) deleted, dept_id FROM system_users WHERE id IN (${ids}) AND tenant_id=1`);
  console.log(`\n漏迁员工明细（旧库存在 ${us.length}）:`);
  for (const u of us) {
    const [[o]] = await legacy.query(`SELECT count(*) n FROM trade_order WHERE seller_id=${u.id} AND deleted=0 AND tenant_id=1`);
    const [[l]] = await legacy.query(`SELECT count(*) n FROM marketing_leads WHERE sales_user_id=${u.id} AND deleted=0`);
    const flag = (o.n > 0 || l.n > 0) ? "⚠️有业务引用" : "无引用";
    console.log(`  ${flag} ${u.nickname}（${u.mobile ?? "无"}，dept${u.dept_id}，st${u.status} del${u.deleted}）订单seller=${o.n} 线索sales=${l.n} 旧ID=${u.id}`);
  }
}
await legacy.end();
