#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// holiday CRUD org 隔离 prod smoke（只读，不创建 prod 数据）
//
// 断言：
//   1. dev-test 端点在 prod 被守卫拒绝（403 + prod DATABASE_URL 提示）
//   2. admin (orgScopeAll=true) GET /api/holidays 返回 200 + data 数组（无回归）
//   3. 带 campusId 的 GET 路径不崩（200 + data 数组）
//
// 跑法：node scripts/verify-holiday-crud-org-prod.mjs

import { chromium } from "playwright";

const BASE = process.env.BASE ?? "https://ems.ben-le.cn";
const ADMIN_USER = "admin";
const ADMIN_PASS = adminPass();

const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };

(async () => {
  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 }, ignoreHTTPSErrors: true });
  const page = await ctx.newPage();
  try {
    await page.goto(`${BASE}/login`);
    await page.fill('input[name="username"], input[type="text"]', ADMIN_USER);
    await page.fill('input[type="password"]', ADMIN_PASS);
    await page.click('button[type="submit"]');
    await page.waitForLoadState("networkidle", { timeout: 15000 }).catch(() => {});

    const meCheck = await page.evaluate(async () => {
      const r = await fetch("/api/holidays?year=2026");
      return { status: r.status };
    });
    if (meCheck.status !== 200) { fail(`session 未就绪：${JSON.stringify(meCheck)}`); return; }
    ok("admin 登录（session ok）");

    // Case1: dev-test 端点在 prod 被拒绝
    const devTest = await page.evaluate(async () => {
      const r = await fetch("/api/admin/dev-test-holiday-crud-org", {
        method: "POST", headers: { "content-type": "application/json" }, body: "{}",
      });
      return { status: r.status, json: await r.json().catch(() => ({})) };
    });
    if (devTest.status === 403 && /prod DATABASE_URL/.test(JSON.stringify(devTest.json))) {
      ok("Case1 dev-test 端点在 prod 被守卫拒绝（403 + prod DATABASE_URL 提示）");
    } else {
      fail(`Case1 dev-test 端点未被正确守卫：${JSON.stringify(devTest)}`);
    }

    // Case2: GET /api/holidays（admin orgScopeAll）
    const q1 = await page.evaluate(async () => {
      const r = await fetch("/api/holidays?year=2026");
      return { status: r.status, json: await r.json().catch(() => ({})) };
    });
    if (q1.status === 200 && Array.isArray(q1.json?.data)) {
      ok(`Case2 GET /api/holidays?year=2026 返回 200 + data 数组（条数 ${q1.json.data.length}）`);
    } else {
      fail(`Case2 失败：${q1.status} ${JSON.stringify(q1.json).slice(0, 200)}`);
    }

    // Case3: 带 campusId 的 GET 路径（AND 数组拼装不崩）
    const q2 = await page.evaluate(async () => {
      const r = await fetch("/api/holidays?year=2026&campusId=__smoke_nonexistent__");
      return { status: r.status, json: await r.json().catch(() => ({})) };
    });
    if (q2.status === 200 && Array.isArray(q2.json?.data)) {
      ok(`Case3 GET /api/holidays?campusId=... 返回 200 + data 数组（条数 ${q2.json.data.length}）`);
    } else {
      fail(`Case3 失败：${q2.status} ${JSON.stringify(q2.json).slice(0, 200)}`);
    }

    if (process.exitCode === 1) {
      console.log("\n❌ 存在失败项");
    } else {
      console.log("\n🎉 holiday CRUD org 隔离 prod smoke 全部断言通过");
    }
  } finally {
    await browser.close();
  }
})();
