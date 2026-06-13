#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// PDF 经营月报 + 经营年报 dev 端到端验证
// 1) GET /api/reports/exec/monthly-pdf 默认上月 + 显式 range 200 + application/pdf
// 2) GET /api/reports/exec/yearly-pdf 默认去年 + 显式 range 200 + application/pdf
// 3) /reports hub 含两张新卡入口
import { chromium } from "playwright";

const BASE = process.env.BASE ?? "http://localhost:20300";
const ADMIN_USER = process.env.ADMIN_USER ?? "admin";
const ADMIN_PASS = adminPass();

const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };

const now = new Date();
const lastMonthEnd = new Date(now.getFullYear(), now.getMonth(), 0, 23, 59, 59, 999);
const lastMonthStart = new Date(lastMonthEnd.getFullYear(), lastMonthEnd.getMonth(), 1);
const mFrom = lastMonthStart.toISOString();
const mTo = lastMonthEnd.toISOString();

const lastYear = now.getFullYear() - 1;
const yFrom = new Date(lastYear, 0, 1).toISOString();
const yTo = new Date(lastYear, 11, 31, 23, 59, 59, 999).toISOString();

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

  // ====== 月报 ======
  const mResp = await page.evaluate(async ({ from, to }) => {
    const r = await fetch(`/api/reports/exec/monthly-pdf?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`);
    const buf = await r.arrayBuffer();
    return { status: r.status, ct: r.headers.get("content-type") ?? "", size: buf.byteLength };
  }, { from: mFrom, to: mTo });
  if (mResp.status !== 200) fail(`月报 PDF HTTP ${mResp.status}`);
  else if (!mResp.ct.includes("application/pdf")) fail(`月报 Content-Type 错：${mResp.ct}`);
  else if (mResp.size < 20000) fail(`月报 PDF 体积异常小：${mResp.size}`);
  else ok(`月报 PDF 渲染成功：${mResp.size} bytes (${(mResp.size / 1024).toFixed(1)} KB)`);

  // 默认上月（不传 range）
  const mDefault = await page.evaluate(async () => {
    const r = await fetch("/api/reports/exec/monthly-pdf");
    return { status: r.status, ct: r.headers.get("content-type") ?? "" };
  });
  if (mDefault.status === 200 && mDefault.ct.includes("application/pdf")) ok("月报默认 lastMonth 命中");
  else fail(`月报默认 lastMonth 失败：HTTP ${mDefault.status} ct=${mDefault.ct}`);

  // ====== 年报 ======
  const yResp = await page.evaluate(async ({ from, to }) => {
    const r = await fetch(`/api/reports/exec/yearly-pdf?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`);
    const buf = await r.arrayBuffer();
    return { status: r.status, ct: r.headers.get("content-type") ?? "", size: buf.byteLength };
  }, { from: yFrom, to: yTo });
  if (yResp.status !== 200) fail(`年报 PDF HTTP ${yResp.status}`);
  else if (!yResp.ct.includes("application/pdf")) fail(`年报 Content-Type 错：${yResp.ct}`);
  else if (yResp.size < 20000) fail(`年报 PDF 体积异常小：${yResp.size}`);
  else ok(`年报 PDF 渲染成功：${yResp.size} bytes (${(yResp.size / 1024).toFixed(1)} KB)`);

  const yDefault = await page.evaluate(async () => {
    const r = await fetch("/api/reports/exec/yearly-pdf");
    return { status: r.status, ct: r.headers.get("content-type") ?? "" };
  });
  if (yDefault.status === 200 && yDefault.ct.includes("application/pdf")) ok("年报默认 lastYear 命中");
  else fail(`年报默认 lastYear 失败：HTTP ${yDefault.status} ct=${yDefault.ct}`);

  // ====== /reports hub 卡片入口 ======
  await page.goto(`${BASE}/reports`);
  await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
  const monthlyCard = await page.locator("text=PDF 经营月报").count();
  const yearlyCard = await page.locator("text=PDF 经营年报").count();
  if (monthlyCard > 0) ok("/reports hub 含「PDF 经营月报」卡");
  else fail("/reports hub 缺「PDF 经营月报」卡");
  if (yearlyCard > 0) ok("/reports hub 含「PDF 经营年报」卡");
  else fail("/reports hub 缺「PDF 经营年报」卡");
} catch (e) {
  fail(`验证异常：${e.message}`);
} finally {
  await browser.close();
}
