#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// W3.1-W3.4 销售报表 dev 端到端验证
import { chromium } from "playwright";

const BASE = process.env.BASE ?? "http://localhost:20300";
const ADMIN_USER = process.env.ADMIN_USER ?? "admin";
const ADMIN_PASS = adminPass();

const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };

const now = new Date();
const from = new Date(now.getFullYear(), now.getMonth(), 1).toISOString();
const to = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59).toISOString();
const qs = `from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`;

const browser = await chromium.launch({ headless: true });
const ctx = await browser.newContext({ ignoreHTTPSErrors: true });
const page = await ctx.newPage();

try {
  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"], input[type="text"]', ADMIN_USER);
  await page.fill('input[type="password"]', ADMIN_PASS);
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/$|dashboard/, { timeout: 15000 }).catch(() => {});
  await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});

  const sessionCheck = await page.evaluate(async () => {
    const r = await fetch("/api/campuses?simple=true");
    return { status: r.status };
  });
  if (sessionCheck.status !== 200) { fail(`session 未就绪`); await browser.close(); process.exit(1); }
  ok("admin 登录成功");

  // W3.1 dashboard
  const dash = await page.evaluate(async () => (await fetch("/api/reports/sales/dashboard")).json());
  if (!dash.success) fail(`dashboard 失败：${JSON.stringify(dash)}`);
  else {
    const d = dash.data;
    const req = ["unfollowedTotal", "newLeadsToday", "visitsToday", "visitsThisMonth", "monthRevenue"];
    const missing = req.filter((k) => !(k in d));
    if (missing.length) fail(`dashboard 字段缺：${missing.join(",")}`);
    else ok(`dashboard：未跟进 ${d.unfollowedTotal} / 今日新增 ${d.newLeadsToday} / 今日到访 ${d.visitsToday} / 本月业绩 ¥${((d.monthRevenue.newAmount + d.monthRevenue.renewAmount) / 100).toFixed(2)}`);
  }

  // W3.2 funnel
  const fn = await page.evaluate(async () => (await fetch("/api/reports/sales/funnel")).json());
  if (!fn.success || !Array.isArray(fn.data) || fn.data.length !== 8) fail(`funnel 应有 8 阶段：${JSON.stringify(fn).slice(0, 150)}`);
  else ok(`funnel 8 阶段齐：${fn.data.map((s) => s.count).join("/")}`);

  // W3.2 leaderboard
  const lb = await page.evaluate(async (qs) => (await fetch(`/api/reports/sales/leaderboard?${qs}`)).json(), qs);
  if (!lb.success || !Array.isArray(lb.data)) fail(`leaderboard 失败：${JSON.stringify(lb).slice(0, 150)}`);
  else ok(`leaderboard：${lb.data.length} 销售在榜`);
  const lbExp = await page.evaluate(async (qs) => {
    const r = await fetch(`/api/reports/sales/leaderboard/export?${qs}`);
    return { status: r.status, ct: r.headers.get("content-type") ?? "", size: (await r.arrayBuffer()).byteLength };
  }, qs);
  if (lbExp.status !== 200 || !lbExp.ct.includes("spreadsheetml") || lbExp.size < 5000) fail(`leaderboard 导出失败：${JSON.stringify(lbExp)}`);
  else ok(`leaderboard xlsx：${lbExp.size} bytes`);

  // W3.3 renew
  const rn = await page.evaluate(async (qs) => (await fetch(`/api/reports/sales/renew?${qs}`)).json(), qs);
  if (!rn.success) fail(`renew 失败：${JSON.stringify(rn)}`);
  else {
    const d = rn.data;
    if (typeof d.renewOrderRate !== "number" || typeof d.renewStudentRate !== "number") fail(`renew 字段缺`);
    else ok(`renew：订单续费率 ${d.renewOrderRate.toFixed(1)}% / 学生续费率 ${d.renewStudentRate.toFixed(1)}%`);
  }

  // W3.4 visit-conversion
  const vc = await page.evaluate(async (qs) => (await fetch(`/api/reports/sales/visit-conversion?${qs}`)).json(), qs);
  if (!vc.success) fail(`visit-conversion 失败：${JSON.stringify(vc)}`);
  else {
    const d = vc.data;
    if (typeof d.conversionRate !== "number") fail(`visit-conversion 字段缺`);
    else ok(`visit-conversion：到访 ${d.visitCount} / 转化 ${d.convertedCount} / 率 ${d.conversionRate.toFixed(1)}%`);
  }

  // 页面渲染
  const dashPage = await page.goto(`${BASE}/reports/sales`, { waitUntil: "domcontentloaded", timeout: 15000 });
  if (dashPage && dashPage.status() >= 500) fail(`/reports/sales ${dashPage.status()}`);
  else {
    await page.waitForTimeout(1500);
    const has = (await page.locator("h1:has-text('销售工作台')").count()) > 0;
    has ? ok("销售工作台页面渲染") : fail("销售工作台缺标题");
  }
} catch (e) {
  fail(`验证异常：${e.message}`);
} finally {
  await browser.close();
}
