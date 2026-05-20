#!/usr/bin/env node
// M1.3 验证（prod）：PG RLS policy + ems_app role 端到端
//   类比 dev 版，psql 走 ssh + docker exec，BASE/PG_USER 走 prod
// 跑法：node scripts/verify-rls-prod.mjs

import { execSync } from "node:child_process";

const VPS_HOST = process.env.VPS_HOST ?? "ems.ben-le.cn";
const VPS_USER = process.env.VPS_USER ?? "deploy";
const VPS_PORT = process.env.VPS_PORT ?? "22";
const PG_USER = process.env.PG_USER ?? "ems_prod";
const PG_DB = process.env.PG_DB ?? "ems";

const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };

function psqlRemoteSimple(sql) {
  const dockerCmd = `docker exec postgres-claude psql -U ${PG_USER} -d ${PG_DB} -t -A -c ${JSON.stringify(sql)}`;
  return execSync(`ssh -p ${VPS_PORT} ${VPS_USER}@${VPS_HOST} ${JSON.stringify(dockerCmd)}`, { encoding: "utf8" }).trim();
}

function psqlRemoteScript(sql) {
  // 多行脚本通过 docker exec -i + stdin pipe；ssh 也用 -- 传 stdin
  const dockerCmd = `docker exec -i postgres-claude psql -U ${PG_USER} -d ${PG_DB} -t -A`;
  return execSync(`ssh -p ${VPS_PORT} ${VPS_USER}@${VPS_HOST} ${JSON.stringify(dockerCmd)}`, { input: sql, encoding: "utf8" });
}

const TABLES = ["leads", "visits", "students", "orders", "agreements", "payments", "refunds", "classes", "schedules", "class_hours", "attendances", "homeworks"];

// 1) ems_app role
const role = psqlRemoteSimple("SELECT (CASE WHEN rolsuper THEN '1' ELSE '0' END) || (CASE WHEN rolbypassrls THEN '1' ELSE '0' END) || (CASE WHEN rolcanlogin THEN '1' ELSE '0' END) FROM pg_roles WHERE rolname='ems_app'");
if (role !== "000") fail(`ems_app role 配置错误（应 000 实际 ${role}）`);
else ok("ems_app role: NOSUPERUSER NOBYPASSRLS NOLOGIN");

// 2) ENABLE + FORCE
const enabled = psqlRemoteSimple(`SELECT count(*) FROM pg_class WHERE relname IN (${TABLES.map((t) => `'${t}'`).join(",")}) AND relrowsecurity=true AND relforcerowsecurity=true`);
if (parseInt(enabled, 10) !== 12) fail(`12 表 ENABLE+FORCE 应 12 实际 ${enabled}`);
else ok("12 表均 ENABLE + FORCE row level security");

// 3) policy
const policies = psqlRemoteSimple(`SELECT count(*) FROM pg_policy p JOIN pg_class c ON p.polrelid=c.oid WHERE polname='org_isolation' AND c.relname IN (${TABLES.map((t) => `'${t}'`).join(",")})`);
if (parseInt(policies, 10) !== 12) fail(`policy 应 12 实际 ${policies}`);
else ok("12 表均挂 org_isolation policy");

// 4-8) 5 个场景
const script = `
BEGIN;
SET LOCAL ROLE ems_app;
SELECT count(*) AS s4 FROM leads;
SELECT set_config('app.enforce_rls', 'true', true);
SELECT count(*) AS s5 FROM leads;
SELECT set_config('app.current_org_id', (SELECT id FROM organizations WHERE code='HQ'), true);
SELECT count(*) AS s6 FROM leads;
SELECT set_config('app.current_org_id', 'fake_org_id_xxx', true);
SELECT count(*) AS s7 FROM leads;
SELECT set_config('app.bypass_rls', 'true', true);
SELECT count(*) AS s8 FROM leads;
ROLLBACK;
`;
const raw = psqlRemoteScript(script);
const numLines = raw.split("\n").map((l) => l.trim()).filter((l) => /^\d+$/.test(l));
if (numLines.length < 5) { fail(`5 场景解析失败：${raw}`); }
else {
  const [s4, s5, s6, s7, s8] = numLines.map((n) => parseInt(n, 10));
  if (s4 === 0) fail(`s4 fail-open 应见全行，实际 0`);
  else ok(`s4 fail-open: ${s4} 行可见`);
  if (s5 !== 0) fail(`s5 enforce_rls 无 org_id 应 0，实际 ${s5}`);
  else ok(`s5 enforce_rls 无 org_id: 0 行（policy 拒绝）`);
  if (s6 === 0) fail(`s6 HQ org_id 应 > 0`);
  else if (s6 !== s4) console.log(`ℹ️  s6=${s6} vs s4=${s4}（s6 < s4 是正常的，prod 可能未来出现多 org 行）`);
  else ok(`s6 enforce_rls + HQ org_id: ${s6} 行`);
  if (s7 !== 0) fail(`s7 假 org_id 应 0，实际 ${s7}`);
  else ok(`s7 enforce_rls + fake: 0 行`);
  if (s8 !== s4) fail(`s8 bypass 应 = s4=${s4}，实际 ${s8}`);
  else ok(`s8 enforce_rls + bypass: ${s8} 行`);
}

if (process.exitCode === 1) console.log("\n❌ 存在失败项");
else console.log("\n🎉 prod 全部断言通过");
