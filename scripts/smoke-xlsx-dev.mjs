#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// W2.5 xlsx 导出烟测（dev）
// 验证 streamWorkbookToResponse + xlsx-smoke API + downloadFromUrl 全链路。
// 断言：HTTP 200 + Content-Type=xlsx + body > 5KB + Content-Disposition 含 filename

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
  if (sessionCheck.status !== 200) {
    fail(`session 未就绪：${JSON.stringify(sessionCheck)}`);
    await browser.close();
    process.exit(1);
  }
  ok(`admin 登录成功 (session 200)`);

  const smoke = await page.evaluate(async () => {
    const r = await fetch("/api/admin/xlsx-smoke");
    const ct = r.headers.get("content-type") ?? "";
    const cd = r.headers.get("content-disposition") ?? "";
    const buf = await r.arrayBuffer();
    return { status: r.status, contentType: ct, contentDisposition: cd, size: buf.byteLength };
  });

  if (smoke.status !== 200) {
    fail(`xlsx smoke 失败：HTTP ${smoke.status}`);
  } else if (!smoke.contentType.includes("spreadsheetml.sheet")) {
    fail(`Content-Type 非 xlsx：${smoke.contentType}`);
  } else if (!smoke.contentDisposition.includes("xlsx-smoke")) {
    fail(`Content-Disposition 未含 filename：${smoke.contentDisposition}`);
  } else if (smoke.size < 5000) {
    fail(`xlsx 体积异常小：${smoke.size} bytes`);
  } else {
    ok(`xlsx 渲染成功：${smoke.size} bytes, Content-Disposition=${smoke.contentDisposition.slice(0, 60)}...`);
  }
} catch (e) {
  fail(`烟测异常：${e.message}`);
} finally {
  await browser.close();
}
