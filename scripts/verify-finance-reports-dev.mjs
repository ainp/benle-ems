#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// W2.2 + W2.3 月度对账 + 退款分析 dev 端到端验证
import { chromium } from "playwright";

const BASE = process.env.BASE ?? "http://localhost:20300";
const ADMIN_USER = process.env.ADMIN_USER ?? "admin";
const ADMIN_PASS = adminPass();

const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };

const browser = await chromium.launch({ headless: true });
const ctx = await browser.newContext({ ignoreHTTPSErrors: true });
const page = await ctx.newPage();

const now = new Date();
const from = new Date(now.getFullYear(), now.getMonth(), 1).toISOString();
const to = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59).toISOString();
const qs = `from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`;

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

  // ===== W2.2 月度对账 =====
  const monthlyApi = await page.evaluate(async (qs) => {
    const r = await fetch(`/api/reports/finance/monthly?${qs}`);
    return { status: r.status, body: await r.json() };
  }, qs);
  if (monthlyApi.status !== 200 || !monthlyApi.body.success) fail(`monthly API: ${monthlyApi.status}`);
  else {
    const d = monthlyApi.body.data;
    if (!Array.isArray(d.byMethod) || !Array.isArray(d.byDay) || !d.total) fail("monthly 字段缺");
    else ok(`monthly API：${d.total.count} 笔 / ¥${(d.total.amount / 100).toFixed(2)} / ${d.byMethod.length} 个 method`);
  }
  const monthlyExp = await page.evaluate(async (qs) => {
    const r = await fetch(`/api/reports/finance/monthly/export?${qs}`);
    const buf = await r.arrayBuffer();
    return { status: r.status, ct: r.headers.get("content-type") ?? "", size: buf.byteLength };
  }, qs);
  if (monthlyExp.status !== 200 || !monthlyExp.ct.includes("spreadsheetml") || monthlyExp.size < 5000) {
    fail(`monthly 导出失败: ${JSON.stringify(monthlyExp)}`);
  } else ok(`monthly xlsx：${monthlyExp.size} bytes`);
  const monthlyPage = await page.goto(`${BASE}/reports/finance/monthly`, { waitUntil: "domcontentloaded", timeout: 15000 });
  if (monthlyPage && monthlyPage.status() >= 500) fail(`/reports/finance/monthly ${monthlyPage.status()}`);
  else {
    await page.waitForTimeout(2000);
    const has = (await page.locator("h1:has-text('月度对账')").count()) > 0;
    has ? ok("monthly 页面渲染") : fail("monthly 页面缺标题");
  }

  // ===== W2.3 退款分析 =====
  const refundApi = await page.evaluate(async (qs) => {
    const r = await fetch(`/api/reports/finance/refund?${qs}`);
    return { status: r.status, body: await r.json() };
  }, qs);
  if (refundApi.status !== 200 || !refundApi.body.success) fail(`refund API: ${refundApi.status}`);
  else {
    const d = refundApi.body.data;
    if (!Array.isArray(d.byType) || !d.funnel || !d.total) fail("refund 字段缺");
    else ok(`refund API：${d.total.count} 单 / 漏斗 ${d.funnel.applied}→${d.funnel.approved}→${d.funnel.executed}`);
  }
  const refundExp = await page.evaluate(async (qs) => {
    const r = await fetch(`/api/reports/finance/refund/export?${qs}`);
    const buf = await r.arrayBuffer();
    return { status: r.status, ct: r.headers.get("content-type") ?? "", size: buf.byteLength };
  }, qs);
  if (refundExp.status !== 200 || !refundExp.ct.includes("spreadsheetml") || refundExp.size < 5000) {
    fail(`refund 导出失败: ${JSON.stringify(refundExp)}`);
  } else ok(`refund xlsx：${refundExp.size} bytes`);
  const refundPage = await page.goto(`${BASE}/reports/finance/refund`, { waitUntil: "domcontentloaded", timeout: 15000 });
  if (refundPage && refundPage.status() >= 500) fail(`/reports/finance/refund ${refundPage.status()}`);
  else {
    await page.waitForTimeout(2000);
    const has = (await page.locator("h1:has-text('退款分析')").count()) > 0;
    has ? ok("refund 页面渲染") : fail("refund 页面缺标题");
  }
} catch (e) {
  fail(`验证异常：${e.message}`);
} finally {
  await browser.close();
}
