#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// 月报 + 年报 PDF prod 只读验证
import { chromium } from "playwright";

const BASE = process.env.BASE ?? "https://ems.ben-le.cn";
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
  await page.waitForURL(/\/$|dashboard/, { timeout: 20000 }).catch(() => {});
  await page.waitForLoadState("networkidle", { timeout: 12000 }).catch(() => {});
  const sessionCheck = await page.evaluate(async () => ({ status: (await fetch("/api/campuses?simple=true")).status }));
  if (sessionCheck.status !== 200) { fail("session 未就绪"); await browser.close(); process.exit(1); }
  ok("admin 登录 prod 成功");

  // 月报：默认 lastMonth
  const m = await page.evaluate(async () => {
    const r = await fetch("/api/reports/exec/monthly-pdf");
    const buf = await r.arrayBuffer();
    return { status: r.status, ct: r.headers.get("content-type") ?? "", size: buf.byteLength };
  });
  if (m.status !== 200) fail(`月报 HTTP ${m.status}`);
  else if (!m.ct.includes("application/pdf")) fail(`月报 Content-Type 错：${m.ct}`);
  else if (m.size < 20000) fail(`月报 PDF 体积异常小：${m.size}`);
  else ok(`月报 PDF prod 渲染成功：${(m.size / 1024).toFixed(1)} KB`);

  // 年报：默认 lastYear
  const y = await page.evaluate(async () => {
    const r = await fetch("/api/reports/exec/yearly-pdf");
    const buf = await r.arrayBuffer();
    return { status: r.status, ct: r.headers.get("content-type") ?? "", size: buf.byteLength };
  });
  if (y.status !== 200) fail(`年报 HTTP ${y.status}`);
  else if (!y.ct.includes("application/pdf")) fail(`年报 Content-Type 错：${y.ct}`);
  else if (y.size < 20000) fail(`年报 PDF 体积异常小：${y.size}`);
  else ok(`年报 PDF prod 渲染成功：${(y.size / 1024).toFixed(1)} KB`);

  // hub 入口卡
  await page.goto(`${BASE}/reports`);
  await page.waitForLoadState("networkidle", { timeout: 10000 }).catch(() => {});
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
