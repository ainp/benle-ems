#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// M2.6 阶段 1 — prod smoke（只读，不创建 prod 数据）
//
// 断言（flag-off 下全局认证入口包 ALS 后无回归）：
//   1. dev-test-rls-phase1 端点在 prod 被守卫拒绝（403 + prod DATABASE_URL 提示）
//   2. admin 登录 + GET /api/holidays 200 + data 数组（withAuth runWithRlsContext 包装无回归）
//   3. 带权限的列表 API 200（withAuth permission 分支 + ALS 协同无回归）
//
// 跑法：node scripts/verify-rls-phase1-prod.mjs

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

    // Case1: dev-test 端点在 prod 被拒
    const devTest = await page.evaluate(async () => {
      const r = await fetch("/api/admin/dev-test-rls-phase1", {
        method: "POST", headers: { "content-type": "application/json" }, body: "{}",
      });
      return { status: r.status, json: await r.json().catch(() => ({})) };
    });
    if (devTest.status === 403 && /prod DATABASE_URL/.test(JSON.stringify(devTest.json))) {
      ok("Case1 dev-test-rls-phase1 端点在 prod 被守卫拒绝（403 + prod DATABASE_URL）");
    } else {
      fail(`Case1 dev-test 端点未被正确守卫：${JSON.stringify(devTest)}`);
    }

    // Case2: GET /api/holidays（withAuth runWithRlsContext 包装无回归）
    const q1 = await page.evaluate(async () => {
      const r = await fetch("/api/holidays?year=2026");
      return { status: r.status, json: await r.json().catch(() => ({})) };
    });
    if (q1.status === 200 && Array.isArray(q1.json?.data)) {
      ok(`Case2 GET /api/holidays?year=2026 200 + data 数组（条数 ${q1.json.data.length}）— withAuth ALS 无回归`);
    } else {
      fail(`Case2 失败：${q1.status} ${JSON.stringify(q1.json).slice(0, 200)}`);
    }

    // Case3: 学员 simple 列表（withAuth 登录态 + service 调用 + ALS 协同无回归）
    const q2 = await page.evaluate(async () => {
      const r = await fetch("/api/students?simple=true");
      return { status: r.status, json: await r.json().catch(() => ({})) };
    });
    if (q2.status === 200 && q2.json?.success && Array.isArray(q2.json?.data)) {
      ok(`Case3 GET /api/students?simple=true 200 + success（条数 ${q2.json.data.length}）— withAuth+service+ALS 无回归`);
    } else {
      fail(`Case3 失败：${q2.status} ${JSON.stringify(q2.json).slice(0, 200)}`);
    }

    if (process.exitCode === 1) {
      console.log("\n❌ 存在失败项");
    } else {
      console.log("\n🎉 M2.6 阶段 1 prod smoke 全绿 — flag-off 下全局入口无回归");
    }
  } finally {
    await browser.close();
  }
})();
