#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// M1.1 验证（dev）：Prisma Client Extension 自动派生 organizationId
//
//   1. 登录 admin
//   2. POST /api/admin/dev-test-org-derivation
//      端点内部：12 model smoke + 4 edge case，LIFO cleanup
//   3. 断言所有 case ok
//
// 跑法：node scripts/verify-org-derivation-dev.mjs

import { chromium } from "playwright";

const BASE = process.env.BASE ?? "http://localhost:20300";
const ADMIN_USER = "admin";
const ADMIN_PASS = adminPass();

const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };
const note = (m) => console.log(`ℹ️  ${m}`);

(async () => {
  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const page = await ctx.newPage();
  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"], input[type="text"]', ADMIN_USER);
  await page.fill('input[type="password"]', ADMIN_PASS);
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/$|dashboard|home/, { timeout: 15000 }).catch(() => {});
  await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
  const meCheck = await page.evaluate(async () => {
    const r = await fetch("/api/orders?status=5&page=1&pageSize=1");
    return { status: r.status };
  });
  if (meCheck.status !== 200) { fail(`session 未就绪：${JSON.stringify(meCheck)}`); await browser.close(); return; }
  ok("登录 admin（session ok）");

  const res = await page.evaluate(async () => {
    const r = await fetch("/api/admin/dev-test-org-derivation", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    });
    return { status: r.status, json: await r.json() };
  });

  if (res.status !== 200 || !res.json?.success) {
    fail(`端点调用失败: ${JSON.stringify(res)}`);
    await browser.close();
    return;
  }

  const { cases, total, passed, allOk } = res.json.data;
  note(`总用例 ${total} 条；通过 ${passed} 条`);
  for (const c of cases) {
    const tag = c.ok ? "✅" : "❌";
    console.log(`${tag} ${c.name}: expected=${c.expectedOrgId} actual=${c.actualOrgId}${c.error ? ` err=${c.error}` : ""}`);
    if (!c.ok) process.exitCode = 1;
  }

  await browser.close();

  if (process.exitCode === 1 || !allOk) {
    console.log("\n❌ 存在失败项");
  } else {
    console.log("\n🎉 dev 全部断言通过");
  }
})();
