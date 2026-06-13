#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// W3.5 + W3.6 教师报表 dev 端到端验证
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

  // W3.5 dashboard
  const dash = await page.evaluate(async () => (await fetch("/api/reports/teaching/dashboard")).json());
  if (!dash.success) fail(`dashboard 失败：${JSON.stringify(dash)}`);
  else {
    const d = dash.data;
    const req = ["todaySchedulesTotal", "todaySchedulesDone", "weekSchedulesTotal", "pendingHomeworkCount"];
    const missing = req.filter((k) => !(k in d));
    if (missing.length) fail(`dashboard 字段缺：${missing.join(",")}`);
    else ok(`dashboard：今日 ${d.todaySchedulesDone}/${d.todaySchedulesTotal} 点名 / 本周 ${d.weekSchedulesTotal} 课次 / ${d.pendingHomeworkCount} 待批作业`);
  }

  // W3.6 attendance heatmap
  const hm = await page.evaluate(async (qs) => (await fetch(`/api/reports/teaching/attendance-heatmap?${qs}`)).json(), qs);
  if (!hm.success || !Array.isArray(hm.data)) fail(`heatmap 失败：${JSON.stringify(hm).slice(0, 150)}`);
  else if (hm.data.length === 0) ok(`heatmap：当月无考勤数据（${hm.data.length} 天）`);
  else {
    const totalAttend = hm.data.reduce((a, c) => a + c.total, 0);
    const avgRate = hm.data.reduce((a, c) => a + c.attendanceRate, 0) / hm.data.length;
    ok(`heatmap：${hm.data.length} 天 / ${totalAttend} 人次 / 平均出勤率 ${avgRate.toFixed(1)}%`);
  }

  // 页面渲染
  const dashPage = await page.goto(`${BASE}/reports/teaching`, { waitUntil: "domcontentloaded", timeout: 15000 });
  if (dashPage && dashPage.status() >= 500) fail(`/reports/teaching ${dashPage.status()}`);
  else {
    await page.waitForTimeout(1500);
    const has = (await page.locator("h1:has-text('教师工作台')").count()) > 0;
    has ? ok("教师工作台页面渲染") : fail("教师工作台缺标题");
  }

  const hmPage = await page.goto(`${BASE}/reports/teaching/attendance`, { waitUntil: "domcontentloaded", timeout: 15000 });
  if (hmPage && hmPage.status() >= 500) fail(`/reports/teaching/attendance ${hmPage.status()}`);
  else {
    await page.waitForTimeout(1500);
    const has = (await page.locator("h1:has-text('出勤热力图')").count()) > 0;
    has ? ok("出勤热力图页面渲染") : fail("出勤热力图缺标题");
  }
} catch (e) {
  fail(`验证异常：${e.message}`);
} finally {
  await browser.close();
}
