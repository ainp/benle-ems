#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// W2.4 在途资金看板 dev 端到端验证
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

  const apiResp = await page.evaluate(async () => {
    const r = await fetch("/api/reports/finance/in-flight");
    return { status: r.status, body: await r.json() };
  });
  if (apiResp.status !== 200) fail(`JSON API 失败：${apiResp.status}`);
  else if (!apiResp.body.success) fail(`success=false: ${JSON.stringify(apiResp.body)}`);
  else {
    const s = apiResp.body.data.summary;
    if (!s || typeof s.total?.amount !== "number" || !s.byMethod || typeof s.alertCount !== "number") {
      fail(`summary 字段不全：${JSON.stringify(s)}`);
    } else {
      ok(`JSON API 通过：${s.total.count} 单 / ¥${(s.total.amount / 100).toFixed(2)} / ${s.alertCount} 告警`);
    }
  }

  const exportResp = await page.evaluate(async () => {
    const r = await fetch("/api/reports/finance/in-flight/export");
    const ct = r.headers.get("content-type") ?? "";
    const buf = await r.arrayBuffer();
    return { status: r.status, ct, size: buf.byteLength };
  });
  if (exportResp.status !== 200) fail(`xlsx 导出 HTTP ${exportResp.status}`);
  else if (!exportResp.ct.includes("spreadsheetml.sheet")) fail(`xlsx Content-Type 错`);
  else if (exportResp.size < 5000) fail(`xlsx 太小：${exportResp.size}`);
  else ok(`xlsx 导出通过：${exportResp.size} bytes`);

  const pageResp = await page.goto(`${BASE}/reports/finance/in-flight`, { waitUntil: "domcontentloaded", timeout: 15000 });
  if (pageResp && pageResp.status() >= 500) fail(`page HTTP ${pageResp.status()}`);
  else {
    await page.waitForTimeout(2000);
    const hasTitle = (await page.locator("h1:has-text('在途资金看板')").count()) > 0;
    const hasTab = (await page.locator("a:has-text('营收日报')").count()) > 0;
    if (hasTitle && hasTab) ok("页面渲染：标题 + Tab 导航可见");
    else fail(`页面元素缺失：title=${hasTitle} tab=${hasTab}`);
  }
} catch (e) {
  fail(`验证异常：${e.message}`);
} finally {
  await browser.close();
}
