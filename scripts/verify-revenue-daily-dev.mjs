#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// W2.1 营收日报 dev 端到端验证
// 1) JSON API 返回 KPI 7 字段 + byCampus 数组
// 2) xlsx 导出 200 + Content-Type 正确 + body > 5KB
// 3) 页面 /reports/finance 200（不报 500）

import { chromium } from "playwright";

const BASE = process.env.BASE ?? "http://localhost:20300";
const ADMIN_USER = process.env.ADMIN_USER ?? "admin";
const ADMIN_PASS = adminPass();

const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };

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

  // 构造本月范围
  const now = new Date();
  const from = new Date(now.getFullYear(), now.getMonth(), 1).toISOString();
  const to = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59).toISOString();

  // 1) JSON API
  const apiResp = await page.evaluate(async ({ from, to }) => {
    const r = await fetch(`/api/reports/finance/revenue?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`);
    return { status: r.status, body: await r.json() };
  }, { from, to });

  if (apiResp.status !== 200) {
    fail(`JSON API 失败：HTTP ${apiResp.status} ${JSON.stringify(apiResp.body).slice(0, 200)}`);
  } else if (!apiResp.body.success) {
    fail(`JSON API 返回 success=false：${JSON.stringify(apiResp.body)}`);
  } else {
    const kpi = apiResp.body.data.kpi;
    const required = ["reconciledRevenue", "reconciledCount", "inFlightAmount", "inFlightCount", "deferredRevenue", "earnedRevenue", "goodsRevenue"];
    const missing = required.filter((k) => !(k in kpi));
    if (missing.length) fail(`KPI 缺字段：${missing.join(",")}`);
    else if (!Array.isArray(apiResp.body.data.byCampus)) fail("byCampus 非数组");
    else ok(`JSON API 通过，KPI 7 字段齐 + byCampus ${apiResp.body.data.byCampus.length} 行`);
  }

  // 2) xlsx 导出
  const exportResp = await page.evaluate(async ({ from, to }) => {
    const r = await fetch(`/api/reports/finance/revenue/export?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`);
    const ct = r.headers.get("content-type") ?? "";
    const cd = r.headers.get("content-disposition") ?? "";
    const buf = await r.arrayBuffer();
    return { status: r.status, ct, cd, size: buf.byteLength };
  }, { from, to });

  if (exportResp.status !== 200) fail(`xlsx 导出 HTTP ${exportResp.status}`);
  else if (!exportResp.ct.includes("spreadsheetml.sheet")) fail(`xlsx Content-Type 错：${exportResp.ct}`);
  else if (exportResp.size < 5000) fail(`xlsx 太小：${exportResp.size}`);
  else ok(`xlsx 导出通过：${exportResp.size} bytes`);

  // 3) 页面访问
  const pageResp = await page.goto(`${BASE}/reports/finance`, { waitUntil: "networkidle", timeout: 15000 });
  if (pageResp && pageResp.status() >= 500) fail(`/reports/finance HTTP ${pageResp.status()}`);
  else {
    await page.waitForTimeout(2000);
    const hasTitle = (await page.locator("h1:has-text('营收日报')").count()) > 0;
    const hasKpi = (await page.locator("text=已对账营收").count()) > 0;
    if (hasTitle && hasKpi) ok("页面渲染：标题 + KPI 卡片可见");
    else fail(`页面元素缺失：title=${hasTitle} kpi=${hasKpi}`);
  }
} catch (e) {
  fail(`验证异常：${e.message}`);
} finally {
  await browser.close();
}
