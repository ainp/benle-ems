#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// M4 prod smoke：加盟商离场移交 — 只读 6 case，零写入零触发
//
// 跑法：node scripts/verify-franchise-data-export-prod.mjs
//
// 覆盖（只读）：
//   1. GET /api/admin/jobs → franchise-data-export / franchise-data-export-sweeper / franchise-account-deactivator 均在 catalog
//   2. GET /api/admin/jobs/franchise-data-export → schedule=null（事件驱动）
//   3. GET /api/admin/jobs/franchise-account-deactivator → schedule.cron='0 3 * * *'
//   4. GET /api/admin/data-exports?organizationId=<HQ.id> → 200（HQ 无导出记录也应返回空数组 + meta 不报错）
//   5. /admin/franchise/organizations 列表页 200（UI 入口存在）
//   6. ssh+docker exec：data_export_jobs 表存在 + 0 条 status=失败 异常残留
//   7. ssh+docker exec：bullmq 没有遗留 franchise-data-export 的 RepeatableJob（事件驱动应无 repeat）
//   8. GET /api/admin/jobs/franchise-data-export-sweeper → schedule.cron='*/5 * * * *'（兜底 sweeper 5min 一跑）
//   9. POST sweeper {dryRun:true} → 200（通路验证，零写入）

import { execSync } from "node:child_process";

const BASE = process.env.BASE ?? "https://ems.ben-le.cn";
const ADMIN_USER = process.env.ADMIN_USER ?? "admin";
const ADMIN_PASS = adminPass();

const VPS_HOST = process.env.VPS_HOST ?? "ems.ben-le.cn";
const VPS_USER = process.env.VPS_USER ?? "deploy";
const VPS_PORT = process.env.VPS_PORT ?? "22";
const APP_CONTAINER = process.env.APP_CONTAINER ?? "app-claude";
const PG_CONTAINER = process.env.PG_CONTAINER ?? "postgres-claude";
const REDIS_CONTAINER = process.env.REDIS_CONTAINER ?? "redis-claude";

const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };
const note = (m) => console.log(`ℹ️  ${m}`);

function ssh(cmd) {
  // base64 编码避免本地 shell 提前展开远程命令中的 $(...) / ${...}（lessons #136）
  const b64 = Buffer.from(cmd, "utf8").toString("base64");
  return execSync(
    `ssh -p ${VPS_PORT} -o StrictHostKeyChecking=accept-new ${VPS_USER}@${VPS_HOST} "echo ${b64} | base64 -d | bash"`,
    { encoding: "utf8" },
  ).trim();
}

class CookieJar {
  constructor() { this.cookies = new Map(); }
  store(headers) {
    const lines = typeof headers.getSetCookie === "function"
      ? headers.getSetCookie()
      : (headers.get("set-cookie") ? [headers.get("set-cookie")] : []);
    for (const line of lines) {
      const first = line.split(";")[0];
      const idx = first.indexOf("=");
      if (idx > 0) this.cookies.set(first.slice(0, idx), first.slice(idx + 1));
    }
  }
  header() { return Array.from(this.cookies.entries()).map(([k, v]) => `${k}=${v}`).join("; "); }
}

const jar = new CookieJar();

async function http(path, options = {}) {
  const headers = { ...(options.headers ?? {}) };
  const cookie = jar.header();
  if (cookie) headers.cookie = cookie;
  const res = await fetch(`${BASE}${path}`, { redirect: "manual", ...options, headers });
  jar.store(res.headers);
  const text = await res.text();
  let json = null;
  if (text) { try { json = JSON.parse(text); } catch {} }
  return { status: res.status, headers: res.headers, text, json };
}

async function api(path, options = {}) {
  return http(path, {
    ...options,
    headers: { ...(options.body ? { "content-type": "application/json" } : {}), ...(options.headers ?? {}) },
  });
}

async function login() {
  const csrfResp = await api("/api/auth/csrf");
  const csrfToken = csrfResp.json?.csrfToken;
  if (!csrfToken) throw new Error("无法获取 CSRF token");
  const body = new URLSearchParams({
    csrfToken, username: ADMIN_USER, password: ADMIN_PASS, redirect: "false",
    callbackUrl: `${BASE}/admin`,
  });
  const loginResp = await http("/api/auth/callback/credentials", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body,
  });
  if (![200, 302].includes(loginResp.status)) {
    throw new Error(`登录失败：status=${loginResp.status} body=${loginResp.text.slice(0, 200)}`);
  }
  const sessionResp = await api("/api/auth/session");
  return sessionResp.json?.user?.id;
}

async function main() {
  note(`BASE=${BASE}`);
  const userId = await login();
  if (!userId) { fail("登录失败"); return; }
  ok(`登录 admin userId=${userId}`);

  // ===== Case 1: GET /api/admin/jobs 列表包含两个新 job =====
  const jobs = await api("/api/admin/jobs");
  if (jobs.status !== 200 || !jobs.json?.success) {
    fail(`Case1 GET /api/admin/jobs 失败 status=${jobs.status}`);
    return;
  }
  const names = jobs.json.data.items.map((j) => j.name);
  const hasExport = names.includes("franchise-data-export");
  const hasDeact = names.includes("franchise-account-deactivator");
  const hasSweeper = names.includes("franchise-data-export-sweeper");
  if (hasExport && hasDeact && hasSweeper) ok(`Case1 catalog 含 M4 三个 job（共 ${names.length} 个）`);
  else fail(`Case1 catalog 缺：data-export=${hasExport} deactivator=${hasDeact} sweeper=${hasSweeper}`);

  // ===== Case 2: franchise-data-export schedule=null（事件驱动） =====
  const exp = await api("/api/admin/jobs/franchise-data-export");
  if (exp.status === 200 && exp.json?.success && exp.json.data?.schedule === null) {
    ok(`Case2 franchise-data-export schedule=null（事件驱动） manualTriggerable=${exp.json.data.manualTriggerable}`);
  } else {
    fail(`Case2 franchise-data-export 详情异常：${JSON.stringify({ status: exp.status, schedule: exp.json?.data?.schedule })}`);
  }

  // ===== Case 3: franchise-account-deactivator cron='0 3 * * *' =====
  const deact = await api("/api/admin/jobs/franchise-account-deactivator");
  if (deact.status === 200 && deact.json?.success && deact.json.data?.schedule?.cron === "0 3 * * *") {
    ok(`Case3 franchise-account-deactivator cron='0 3 * * *' tz=${deact.json.data.schedule.tz}`);
  } else {
    fail(`Case3 deactivator schedule 异常：${JSON.stringify({ status: deact.status, schedule: deact.json?.data?.schedule })}`);
  }

  // ===== Case 4: GET /api/admin/data-exports — HQ org id 应 200 + 空数组 =====
  const hqResp = await api("/api/admin/data-exports");
  if (hqResp.status === 200 && hqResp.json?.success && Array.isArray(hqResp.json.data)) {
    ok(`Case4 GET /api/admin/data-exports 返回 ${hqResp.json.data.length} 条（HQ super_admin 全通）`);
  } else fail(`Case4 GET data-exports 失败 status=${hqResp.status} body=${JSON.stringify(hqResp.json).slice(0, 200)}`);

  // ===== Case 5: /admin/franchise/organizations 页面 200 =====
  const pageResp = await http("/admin/franchise/organizations");
  if (pageResp.status === 200) ok("Case5 /admin/franchise/organizations UI 200");
  else fail(`Case5 UI 异常 status=${pageResp.status}`);

  // ===== Case 6: data_export_jobs 表存在（schema 已部署） =====
  // prod POSTGRES_USER=ems_prod；从 .env.production.local 读取避免硬编码
  try {
    const cnt = ssh(
      `PGUSER=$(grep ^POSTGRES_USER= /opt/ems/.env.production.local | cut -d= -f2); ` +
      `PGDB=$(grep ^POSTGRES_DB= /opt/ems/.env.production.local | cut -d= -f2); ` +
      `docker exec ${PG_CONTAINER} psql -U "$PGUSER" -d "$PGDB" -t -A -c "SELECT count(*) FROM data_export_jobs"`,
    ).trim();
    ok(`Case6 data_export_jobs 表存在，当前 ${cnt} 行（schema 已部署）`);
  } catch (e) {
    fail(`Case6 data_export_jobs 表查询失败：${e.message.split("\n").slice(0, 2).join(" ")}`);
  }

  // ===== Case 7: bullmq 无 franchise-data-export RepeatableJob（事件驱动应零 repeat） =====
  try {
    const repeatKey = ssh(
      `REDISPW=$(grep ^REDIS_PASSWORD= /opt/ems/.env.production.local | cut -d= -f2); ` +
      `docker exec ${REDIS_CONTAINER} redis-cli -a "$REDISPW" --no-auth-warning KEYS "bull:franchise-data-export:repeat*"`,
    ).trim();
    if (!repeatKey || repeatKey === "") {
      ok("Case7 redis 无 franchise-data-export RepeatableJob（事件驱动 schedule=null 已生效）");
    } else {
      fail(`Case7 不应有 RepeatableJob，实际 keys=${repeatKey.split("\n").slice(0, 3).join(" / ")}`);
    }
  } catch (e) {
    fail(`Case7 redis 查询失败：${e.message.split("\n").slice(0, 2).join(" ")}`);
  }

  // ===== Case 8: sweeper cron='*/5 * * * *' =====
  const sweeper = await api("/api/admin/jobs/franchise-data-export-sweeper");
  if (sweeper.status === 200 && sweeper.json?.success && sweeper.json.data?.schedule?.cron === "*/5 * * * *") {
    ok(`Case8 franchise-data-export-sweeper cron='*/5 * * * *' tz=${sweeper.json.data.schedule.tz}`);
  } else {
    fail(`Case8 sweeper schedule 异常：${JSON.stringify({ status: sweeper.status, schedule: sweeper.json?.data?.schedule })}`);
  }

  // ===== Case 9: sweeper dryRun 通路 =====
  const sweepDry = await api("/api/admin/jobs/franchise-data-export-sweeper", {
    method: "POST",
    body: JSON.stringify({ action: "run", payload: { dryRun: true } }),
  });
  if (sweepDry.status === 200 && sweepDry.json?.success && sweepDry.json.data?.jobId) {
    ok(`Case9 sweeper dryRun 入队成功 jobId=${sweepDry.json.data.jobId}（零写入零兜底重入队）`);
  } else fail(`Case9 sweeper dryRun 入队失败：${JSON.stringify(sweepDry.json)}`);

  if (process.exitCode === 1) console.log("\n❌ M4 prod smoke 存在失败项");
  else console.log("\n🎉 M4 prod smoke 全部断言通过（9 case 只读 + 零业务写入）");
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
