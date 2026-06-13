#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// M2.2-i helper 验证（dev）：getOrgScope / withOrgScope / assertOrgAccess
//
// 跑法：node scripts/verify-org-scope-helper-dev.mjs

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
  await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
  const meCheck = await page.evaluate(async () => {
    const r = await fetch("/api/orders?status=5&page=1&pageSize=1");
    return { status: r.status };
  });
  if (meCheck.status !== 200) { fail(`session 未就绪：${JSON.stringify(meCheck)}`); await browser.close(); return; }
  ok("登录 admin");

  const res = await page.evaluate(async () => {
    const r = await fetch("/api/admin/dev-test-org-scope", {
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

  const { cases, total, passed, allOk, hqId } = res.json.data;
  note(`HQ.id=${hqId} / helper 用例 ${total} 通过 ${passed}`);
  for (const c of cases) {
    const tag = c.ok ? "✅" : "❌";
    console.log(`${tag} ${c.name}: expected=${c.expected} actual=${c.actual}`);
    if (!c.ok) process.exitCode = 1;
  }

  await browser.close();
  if (process.exitCode === 1 || !allOk) console.log("\n❌ 存在失败项");
  else console.log("\n🎉 M2.2-i helper dev 全部断言通过");
})();
