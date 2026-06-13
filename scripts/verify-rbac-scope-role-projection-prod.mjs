#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// M2.3d 验证（prod smoke）：scopeRole 投影 + franchise:* 权限点
//
// 不动 prod 用户数据。仅 admin（super_admin）经新链路访问 franchise:* → 200，
// 证明 RBAC 重构未破坏现有 super_admin 通路。投影到 hq_admin 的端到端验证已在 dev 完成。
//
// 跑法：node scripts/verify-rbac-scope-role-projection-prod.mjs

import { chromium } from "playwright";

const BASE = process.env.BASE ?? "https://ems.ben-le.cn";
const ADMIN_USER = process.env.ADMIN_USER ?? "admin";
const ADMIN_PASS = adminPass();

const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };

const browser = await chromium.launch({ headless: true });
try {
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 }, ignoreHTTPSErrors: true });
  const page = await ctx.newPage();
  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"], input[type="text"]', ADMIN_USER);
  await page.fill('input[type="password"]', ADMIN_PASS);
  await page.click('button[type="submit"]');
  await page.waitForLoadState("networkidle", { timeout: 10000 }).catch(() => {});

  const a1 = await page.evaluate(async () => {
    const r = await fetch("/api/organizations");
    return { status: r.status, json: await r.json() };
  });
  if (a1.status === 200 && a1.json?.success) ok("prod A1 admin GET /api/organizations → 200（franchise:read 通过）");
  else fail(`prod A1 admin GET 期望 200，实际 ${a1.status}: ${JSON.stringify(a1.json)}`);

  const a2 = await page.evaluate(async () => {
    const r = await fetch("/api/user-organizations");
    return { status: r.status, json: await r.json() };
  });
  if (a2.status === 200 && a2.json?.success) ok("prod A2 admin GET /api/user-organizations → 200（franchise:write 通过）");
  else fail(`prod A2 admin GET 期望 200，实际 ${a2.status}: ${JSON.stringify(a2.json)}`);

  // 端到端 POST + DELETE 通路（验证 franchise:write 完整链路）
  const testCode = `T_PROD_RBAC_${Date.now()}`;
  const a3 = await page.evaluate(async (code) => {
    const r = await fetch("/api/organizations", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ code, name: `prod RBAC 烟测-${code}`, type: "franchisee" }),
    });
    return { status: r.status, json: await r.json() };
  }, testCode);
  if (a3.status === 200 && a3.json?.success && a3.json.data?.id) {
    ok("prod A3 admin POST /api/organizations → 200（franchise:write 通过）");
    const cleanupId = a3.json.data.id;
    const a4 = await page.evaluate(async (id) => {
      const r = await fetch(`/api/organizations?id=${id}`, { method: "DELETE" });
      return { status: r.status, json: await r.json() };
    }, cleanupId);
    if (a4.status === 200 && a4.json?.success) ok("prod A4 admin DELETE /api/organizations → 200（franchise:write 通过 + cleanup）");
    else fail(`prod A4 DELETE 失败：${JSON.stringify(a4)}`);
  } else {
    fail(`prod A3 admin POST 期望 200，实际 ${a3.status}: ${JSON.stringify(a3.json)}`);
  }

} finally {
  await browser.close();
}

if (process.exitCode === 1) console.log("\n❌ prod 存在失败项");
else console.log("\n🎉 M2.3d RBAC scopeRole 投影 prod smoke 全部断言通过");
