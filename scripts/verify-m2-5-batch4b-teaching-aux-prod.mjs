#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// M2.5 批 4B 教学辅助线 withOrgScope 接入验证（prod smoke，只读）
//
// 不创建任何 prod 数据，仅断言：
//   1. dev-test 端点在 prod 被守卫拒绝（403 + prod DATABASE_URL 提示）
//   2. admin (orgScopeAll=true) 视角下各教学辅助线 GET API 返回 200 + 字段契约（无回归）
//
// 跑法：node scripts/verify-m2-5-batch4b-teaching-aux-prod.mjs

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
      const r = await fetch("/api/orders?status=5&page=1&pageSize=1");
      return { status: r.status };
    });
    if (meCheck.status !== 200) { fail(`session 未就绪：${JSON.stringify(meCheck)}`); return; }
    ok("admin 登录（session ok）");

    // Case1: dev-test 端点在 prod 被拒绝
    const devTest = await page.evaluate(async () => {
      const r = await fetch("/api/admin/dev-test-m2-5-batch4b-teaching-aux", {
        method: "POST", headers: { "content-type": "application/json" }, body: "{}",
      });
      return { status: r.status, json: await r.json().catch(() => ({})) };
    });
    if (devTest.status === 403 && /prod DATABASE_URL/.test(JSON.stringify(devTest.json))) {
      ok("Case1 dev-test 端点在 prod 被守卫拒绝（403 + prod DATABASE_URL 提示）");
    } else {
      fail(`Case1 dev-test 端点未被正确守卫：${JSON.stringify(devTest)}`);
    }

    // 通用 GET 断言器
    const checkArray = async (label, url) => {
      const r = await page.evaluate(async (u) => {
        const res = await fetch(u);
        return { status: res.status, json: await res.json().catch(() => ({})) };
      }, url);
      if (r.status === 200 && Array.isArray(r.json?.data)) {
        ok(`${label} 返回 200 + data 数组（条数 ${r.json.data.length}）`);
      } else {
        fail(`${label} 失败：${r.status} ${JSON.stringify(r.json).slice(0, 200)}`);
      }
    };

    // Case2: 课时余额列表
    await checkArray("Case2 GET /api/class-hours", "/api/class-hours?page=1&pageSize=5");
    // Case3: 待审核课时调整（queryPendingAdjusts → success(data 数组)）
    await checkArray("Case3 GET /api/class-hour-adjusts", "/api/class-hour-adjusts");
    // Case4: 组合优惠列表
    await checkArray("Case4 GET /api/combinations", "/api/combinations?page=1&pageSize=5");
    // Case5: 补课列表
    await checkArray("Case5 GET /api/remedials", "/api/remedials?page=1&pageSize=5");
    // Case6: 待安排补课 countOnly（success({count})）
    const cnt = await page.evaluate(async () => {
      const res = await fetch("/api/remedials/pending?countOnly=1");
      return { status: res.status, json: await res.json().catch(() => ({})) };
    });
    if (cnt.status === 200 && typeof cnt.json?.data?.count === "number") {
      ok(`Case6 GET /api/remedials/pending?countOnly=1 返回 200 + count（${cnt.json.data.count}）`);
    } else {
      fail(`Case6 待安排补课 countOnly 失败：${cnt.status} ${JSON.stringify(cnt.json).slice(0, 200)}`);
    }
    // Case7: 假期冲突扫描（success(items 数组)）
    const hc = await page.evaluate(async () => {
      const res = await fetch("/api/schedule-holiday-conflicts?year=2026");
      return { status: res.status, json: await res.json().catch(() => ({})) };
    });
    if (hc.status === 200 && Array.isArray(hc.json?.data)) {
      ok(`Case7 GET /api/schedule-holiday-conflicts?year=2026 返回 200 + data 数组（条数 ${hc.json.data.length}）`);
    } else {
      fail(`Case7 假期冲突扫描失败：${hc.status} ${JSON.stringify(hc.json).slice(0, 200)}`);
    }

    if (process.exitCode === 1) {
      console.log("\n❌ 存在失败项");
    } else {
      console.log("\n🎉 M2.5 批 4B（教学辅助）prod smoke 全部断言通过");
    }
  } finally {
    await browser.close();
  }
})();
