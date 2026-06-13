#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// Playwright 验证（prod）：首页 M1-M6 全角色只读验证
//
// 验证项（仅读操作，不触发数据变更）：
//   1) admin 登录 → / redirect 到 /home/admin
//   2) admin /api/home/summary?role=admin 200 + 4 KPI + 跨校区对比 + 7 天趋势
//   3) admin /api/home/summary?role=finance 200 + 4 件套 + KPI
//   4) admin /api/home/summary?role=sales 200
//   5) admin /api/home/summary?role=teacher 200
//   6) admin /api/home/summary?role=campus 200
//   7) admin /api/home/summary?role=reception 200
//   8) /home/admin 页面关键 widget 渲染（BarComparison + TrendChart）

import { chromium } from "playwright";

const BASE = process.env.BASE ?? "https://ems.ben-le.cn";
const ADMIN_USER = process.env.ADMIN_USER ?? "admin";
const ADMIN_PASS = adminPass(); // prod admin 密码

const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };
const note = (m) => console.log(`ℹ️  ${m}`);

async function login(page, user, pass) {
  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"], input[type="text"]', user);
  await page.fill('input[type="password"]', pass);
  await page.click('button[type="submit"]');
  await page.waitForURL((url) => !url.toString().includes("/login"), { timeout: 20000 }).catch(() => {});
  await page.waitForLoadState("networkidle", { timeout: 10000 }).catch(() => {});
}

(async () => {
  note(`BASE=${BASE}`);
  const browser = await chromium.launch({ headless: true });
  try {
    const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
    const page = await ctx.newPage();
    await login(page, ADMIN_USER, ADMIN_PASS);

    // ====== 1) 访问 / redirect 到 /home/admin ======
    await page.goto(`${BASE}/`);
    await page.waitForURL(/\/home\/admin$/, { timeout: 10000 }).catch(() => {});
    if (page.url().endsWith("/home/admin")) ok(`admin 访问 / → redirect 到 /home/admin`);
    else fail(`admin 访问 / 期望 /home/admin，实际 ${page.url()}`);

    // ====== 2-7) 6 角色 summary API 都返回 200 + role 字段匹配 ======
    const roles = ["admin", "campus", "finance", "sales", "teacher", "reception"];
    for (const role of roles) {
      const r = await page.evaluate(async (r) => {
        const res = await fetch(`/api/home/summary?role=${r}`);
        return { status: res.status, body: await res.json().catch(() => null) };
      }, role);
      if (r.status === 200 && r.body?.success && r.body.data?.role === role) {
        const data = r.body.data.data;
        let detail = "";
        if (role === "admin") detail = `kpi=${data.kpis.length} 直营=${data.directCampusComparison.length} 加盟=${data.franchiseComparison.length} trend=${data.revenueTrend.length}`;
        else if (role === "finance") detail = `todos=${data.todos.length} kpi=${data.kpis.length}`;
        else if (role === "sales") detail = `progress=${data.progress.achievedYuan}元 leadBuckets=${JSON.stringify(data.leadBuckets)}`;
        else if (role === "teacher") detail = `today=${data.todaySchedule.length} kpi=${data.kpis.length}`;
        else if (role === "campus") detail = `kpi=${data.kpis.length} today=${data.todaySchedule.length}`;
        else if (role === "reception") detail = `today=${data.todaySchedule.length}`;
        ok(`${role} summary API 200 (${detail})`);
      } else {
        fail(`${role} summary API 异常：${JSON.stringify(r).slice(0, 200)}`);
      }
    }

    // ====== 8) /home/admin 页面关键 widget 渲染 ======
    await page.goto(`${BASE}/home/admin`);
    await page.waitForLoadState("networkidle", { timeout: 10000 }).catch(() => {});
    const directBar = await page.locator('text="直营校区营收对比"').count();
    const franchiseBar = await page.locator('text="加盟商营收对比"').count();
    const bar = directBar > 0 && franchiseBar > 0 ? 1 : 0;
    const trend = await page.locator(':text-matches("近.*7.*天营收趋势", "i")').count();
    const reconcile = await page.locator('text="对账异常"').count();
    if (bar > 0 && trend > 0 && reconcile > 0) {
      ok(`/home/admin 渲染 直营+加盟 BarComparison + TrendChart + 异常监控`);
    } else {
      fail(`/home/admin 渲染异常 direct=${directBar} franchise=${franchiseBar} trend=${trend} reconcile=${reconcile}`);
    }

    // ====== 9) /home/finance 页面渲染 ======
    await page.goto(`${BASE}/home/finance`);
    await page.waitForLoadState("networkidle", { timeout: 10000 }).catch(() => {});
    const voucher = await page.locator('text="凭证待审"').count();
    const incoming = await page.locator('text="本月入账"').count();
    if (voucher > 0 && incoming > 0) ok(`/home/finance 渲染 凭证待审 + 本月入账`);
    else fail(`/home/finance 渲染异常 voucher=${voucher} incoming=${incoming}`);

    // ====== 10) 30s 缓存 ======
    await page.evaluate(async () => { await fetch(`/api/home/summary?role=admin`); });
    const second = await page.evaluate(async () => {
      const r = await fetch(`/api/home/summary?role=admin`);
      return await r.json();
    });
    if (second?.data?.meta?.cached === true) ok(`prod 30s 缓存命中正常`);
    else fail(`prod 缓存异常 meta=${JSON.stringify(second?.data?.meta)}`);

    await ctx.close();
    console.log("\n===== 总结 =====");
    if (process.exitCode) console.log("❌ prod 验证部分失败"); else console.log("✅ 所有 prod 验证通过");
  } finally {
    await browser.close();
  }
})();
