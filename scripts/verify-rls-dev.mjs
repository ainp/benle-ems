#!/usr/bin/env node
// M1.3 验证（dev）：PG RLS policy + ems_app role 端到端
//
//   1. ems_app role 配置正确（NOSUPERUSER + NOBYPASSRLS + NOLOGIN）
//   2. 12 张表 ENABLE + FORCE row level security
//   3. 12 张表均挂 org_isolation policy
//   4. fail-open 默认（无 set_config）业务可见全行
//   5. enforce_rls=true 但无 org_id → policy 拒绝 0 行
//   6. enforce_rls=true + current_org_id=HQ → 命中行
//   7. enforce_rls=true + current_org_id=fake → 0 行
//   8. enforce_rls=true + bypass_rls=true → 全行
//
// 跑法：node scripts/verify-rls-dev.mjs

import { execSync } from "node:child_process";

const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };

function psql(sql) {
  return execSync(`docker exec postgres-claude psql -U ems -d ems -t -A -c ${JSON.stringify(sql)}`, { encoding: "utf8" }).trim();
}

const TABLES = [
  "leads", "visits", "students", "orders", "agreements",
  "payments", "refunds", "classes", "schedules",
  "class_hours", "attendances", "homeworks",
];

// ===== 1) ems_app role =====
const role = psql("SELECT (CASE WHEN rolsuper THEN '1' ELSE '0' END) || (CASE WHEN rolbypassrls THEN '1' ELSE '0' END) || (CASE WHEN rolcanlogin THEN '1' ELSE '0' END) FROM pg_roles WHERE rolname='ems_app'");
if (role !== "000") fail(`ems_app role 配置错误（应 000 实际 ${role}）`);
else ok("ems_app role: NOSUPERUSER NOBYPASSRLS NOLOGIN");

// ===== 2) 12 表 ENABLE + FORCE =====
const enabled = psql(`SELECT count(*) FROM pg_class WHERE relname IN (${TABLES.map((t) => `'${t}'`).join(",")}) AND relrowsecurity=true AND relforcerowsecurity=true`);
if (parseInt(enabled, 10) !== 12) fail(`12 表 ENABLE+FORCE 应 12 实际 ${enabled}`);
else ok("12 表均 ENABLE + FORCE row level security");

// ===== 3) policy 已建 =====
const policies = psql(`SELECT count(*) FROM pg_policy p JOIN pg_class c ON p.polrelid=c.oid WHERE polname='org_isolation' AND c.relname IN (${TABLES.map((t) => `'${t}'`).join(",")})`);
if (parseInt(policies, 10) !== 12) fail(`org_isolation policy 应 12 实际 ${policies}`);
else ok("12 表均挂 org_isolation policy");

// ===== 4-8) 5 个场景 =====
// 用 superuser psql 直接跑业务行检查。
// 关键：SET LOCAL ROLE ems_app 让 policy 真正生效（superuser 自动 bypass）
const script = `
BEGIN;
SET LOCAL ROLE ems_app;
SELECT count(*) AS s4_failopen FROM leads;
SELECT set_config('app.enforce_rls', 'true', true);
SELECT count(*) AS s5_no_org FROM leads;
SELECT set_config('app.current_org_id', (SELECT id FROM organizations WHERE code='HQ'), true);
SELECT count(*) AS s6_hq FROM leads;
SELECT set_config('app.current_org_id', 'fake_org_id_xxx', true);
SELECT count(*) AS s7_fake FROM leads;
SELECT set_config('app.bypass_rls', 'true', true);
SELECT count(*) AS s8_bypass FROM leads;
ROLLBACK;
`;

const raw = execSync(`docker exec -i postgres-claude psql -U ems -d ems -t -A`, { input: script, encoding: "utf8" });
const numLines = raw.split("\n").map((l) => l.trim()).filter((l) => /^\d+$/.test(l));

if (numLines.length < 5) { fail(`5 场景 count 解析失败：${raw}`); }
else {
  const [s4, s5, s6, s7, s8] = numLines.map((n) => parseInt(n, 10));
  // fail-open（无 enforce_rls）：应 = 全行
  // s4 是 ems_app role 下默认（enforce_rls 未设），policy USING 第一段 != 'true' 通过 → 全行
  if (s4 === 0) fail(`s4 fail-open 应见全行，实际 0（policy 默认未通过）`);
  else ok(`s4 fail-open（默认）: ${s4} 行可见`);

  if (s5 !== 0) fail(`s5 enforce_rls=true 无 org_id 应 0，实际 ${s5}`);
  else ok(`s5 enforce_rls 无 org_id: 0 行（policy 正确拒绝）`);

  if (s6 === 0) fail(`s6 HQ org_id 应 = s4，实际 0`);
  else if (s6 !== s4) fail(`s6 HQ 应等于 s4 全行（${s4}），实际 ${s6}（说明并非所有行都 organizationId=HQ）`);
  else ok(`s6 enforce_rls + HQ org_id: ${s6} 行可见（dev 全部 leads 属 HQ）`);

  if (s7 !== 0) fail(`s7 假 org_id 应 0，实际 ${s7}`);
  else ok(`s7 enforce_rls + fake org_id: 0 行（policy 正确拒绝）`);

  if (s8 !== s4) fail(`s8 bypass 应 = s4 全行 ${s4}，实际 ${s8}`);
  else ok(`s8 enforce_rls + bypass: ${s8} 行（bypass 正确恢复全见）`);
}

// ===== 9) feature flag 默认 off =====
const envFlag = process.env.ENABLE_RLS;
if (envFlag === "true") {
  console.log("ℹ️  ENABLE_RLS=true（应用层 helper 会真正 wrap transaction）");
} else {
  ok(`ENABLE_RLS=${envFlag ?? "<未设>"}（默认 off，helper bypass 直跑业务）`);
}

if (process.exitCode === 1) console.log("\n❌ 存在失败项");
else console.log("\n🎉 dev 全部断言通过");
