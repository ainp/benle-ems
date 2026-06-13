#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// W4.1-W4.4 高管报表 dev 端到端验证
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

  const sessionCheck = await page.evaluate(async () => ({ status: (await fetch("/api/campuses?simple=true")).status }));
  if (sessionCheck.status !== 200) { fail("session 未就绪"); await browser.close(); process.exit(1); }
  ok("admin 登录成功");

  // W4.1 dashboard
  const dash = await page.evaluate(async (qs) => (await fetch(`/api/reports/exec/dashboard?${qs}`)).json(), qs);
  if (!dash.success) fail(`dashboard 失败：${JSON.stringify(dash)}`);
  else {
    const d = dash.data;
    const req = ["reconciledRevenue", "inFlightAmount", "activeStudentCount", "monthPeriodsConsumed", "renewOrderRate", "trend"];
    const missing = req.filter((k) => !(k in d));
    if (missing.length) fail(`dashboard 缺：${missing.join(",")}`);
    else ok(`dashboard：营收 ¥${(d.reconciledRevenue / 100).toFixed(2)} / 在读 ${d.activeStudentCount} / 课消 ${d.monthPeriodsConsumed} / 续费率 ${d.renewOrderRate.toFixed(1)}% / 趋势 ${d.trend.length} 天`);
  }

  // W4.2 campus matrix
  const cm = await page.evaluate(async (qs) => (await fetch(`/api/reports/exec/campus-matrix?${qs}`)).json(), qs);
  if (!cm.success || !Array.isArray(cm.data)) fail(`campus-matrix 失败`);
  else ok(`campus-matrix：${cm.data.length} 校区在表`);

  // W4.3 revenue timeline
  const tl = await page.evaluate(async (qs) => (await fetch(`/api/reports/exec/revenue-timeline?${qs}`)).json(), qs);
  if (!tl.success || !Array.isArray(tl.data)) fail(`timeline 失败`);
  else ok(`timeline：${tl.data.length} 月数据点`);

  // W4.4 anomalies
  const an = await page.evaluate(async (qs) => (await fetch(`/api/reports/exec/anomalies?${qs}`)).json(), qs);
  if (!an.success) fail(`anomalies 失败：${JSON.stringify(an)}`);
  else {
    const d = an.data;
    ok(`anomalies：异常 ${d.anomalyPaymentCount} / 不符退 ${d.mismatchRefundCount} / 丢账 ${d.lostOrderCount}`);
  }

  // 4 个页面
  for (const [path, title] of [
    ["/reports/exec", "公司大盘"],
    ["/reports/exec/campus-matrix", "校区对比矩阵"],
    ["/reports/exec/revenue-timeline", "收入确认时间线"],
    ["/reports/exec/anomalies", "对账异常台账"],
  ]) {
    const r = await page.goto(`${BASE}${path}`, { waitUntil: "domcontentloaded", timeout: 15000 });
    if (r && r.status() >= 500) { fail(`${path} ${r.status()}`); continue; }
    await page.waitForTimeout(1500);
    const has = (await page.locator(`h1:has-text('${title}')`).count()) > 0;
    has ? ok(`${title} 页面渲染`) : fail(`${title} 缺标题`);
  }
} catch (e) {
  fail(`验证异常：${e.message}`);
} finally {
  await browser.close();
}
