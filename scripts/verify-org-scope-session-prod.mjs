#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// M2.2-i auth chain smoke（prod）：登录后验证 session.user 新字段注入正确
//
// 跑法：node scripts/verify-org-scope-session-prod.mjs

import { chromium } from "playwright";
import { execSync } from "node:child_process";

const BASE = process.env.BASE ?? "https://ems.ben-le.cn";
const ADMIN_USER = process.env.ADMIN_USER ?? "admin";
const ADMIN_PASS = adminPass();
const VPS_HOST = process.env.VPS_HOST ?? "ems.ben-le.cn";
const VPS_USER = process.env.VPS_USER ?? "deploy";
const VPS_PORT = process.env.VPS_PORT ?? "22";
const PG_USER = process.env.PG_USER ?? "ems_prod";
const PG_DB = process.env.PG_DB ?? "ems";

const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };
const note = (m) => console.log(`ℹ️  ${m}`);

function psqlRemote(sql) {
  const dockerCmd = `docker exec postgres-claude psql -U ${PG_USER} -d ${PG_DB} -t -A -c ${JSON.stringify(sql)}`;
  return execSync(`ssh -p ${VPS_PORT} ${VPS_USER}@${VPS_HOST} ${JSON.stringify(dockerCmd)}`, { encoding: "utf8" }).trim();
}

(async () => {
  const hqId = psqlRemote(`SELECT id FROM organizations WHERE code = 'HQ'`);
  if (!hqId) { fail("HQ 不存在"); return; }
  note(`prod HQ.id = ${hqId}`);

  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 }, ignoreHTTPSErrors: true });
  const page = await ctx.newPage();
  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"], input[type="text"]', ADMIN_USER);
  await page.fill('input[type="password"]', ADMIN_PASS);
  await page.click('button[type="submit"]');
  await page.waitForLoadState("networkidle", { timeout: 10000 }).catch(() => {});

  // ===== Session check =====
  const session = await page.evaluate(async () => {
    const r = await fetch("/api/auth/session");
    return await r.json();
  });
  note(`session.user keys: ${Object.keys(session.user ?? {}).join(",")}`);

  if (!session.user) { fail("无 session.user"); await browser.close(); return; }
  if (!Array.isArray(session.user.orgIds)) fail(`orgIds 应是数组：${typeof session.user.orgIds}`);
  else ok(`orgIds 是数组（length=${session.user.orgIds.length}）`);

  if (typeof session.user.orgScopeAll !== "boolean") fail(`orgScopeAll 应是 boolean：${typeof session.user.orgScopeAll}`);
  else ok(`orgScopeAll 是 boolean = ${session.user.orgScopeAll}`);

  if (!Array.isArray(session.user.scopeRoles)) fail(`scopeRoles 应是数组：${typeof session.user.scopeRoles}`);
  else ok(`scopeRoles 是数组（${JSON.stringify(session.user.scopeRoles)}）`);

  // admin = super_admin 应 orgScopeAll=true
  if (session.user.orgScopeAll !== true) fail(`admin(super_admin) orgScopeAll 应=true，实际 ${session.user.orgScopeAll}`);
  else ok("admin orgScopeAll=true（hq_admin / super_admin 自动 scope=all）");

  if (!session.user.orgIds.includes(hqId)) fail(`admin orgIds 应含 HQ.id=${hqId}，实际 ${JSON.stringify(session.user.orgIds)}`);
  else ok("admin orgIds 含 HQ.id（backfill 生效）");

  if (!session.user.scopeRoles.includes("hq_admin")) fail(`admin scopeRoles 应含 hq_admin，实际 ${JSON.stringify(session.user.scopeRoles)}`);
  else ok("admin scopeRoles 含 hq_admin（backfill 生效）");

  // ===== 既有 API 不应回归 =====
  const orders = await page.evaluate(async () => {
    const r = await fetch("/api/orders?status=5&page=1&pageSize=1");
    return { status: r.status };
  });
  if (orders.status !== 200) fail(`既有 /api/orders 回归：${orders.status}`);
  else ok("既有 /api/orders 200（auth chain 不破坏现有 API）");

  await browser.close();
  if (process.exitCode === 1) console.log("\n❌ 存在失败项");
  else console.log("\n🎉 M2.2-i auth chain prod smoke 全部断言通过");
})();
