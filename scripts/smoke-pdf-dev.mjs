#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// W1 #11 PDF skeleton 烟测（dev）
// 验证 chromium-claude 容器 + pdf-render.service + /api/admin/_pdf_smoke 全链路。
//
// 步骤：
//   1) admin 登录拿 session cookie
//   2) 调 GET /api/admin/_pdf_smoke 拿 PDF
//   3) 断言：HTTP 200 + Content-Type application/pdf + body 大小 > 1KB（避免空文件假阳）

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
    const r = await fetch("/api/admin/pdf-smoke");
    const ct = r.headers.get("content-type") ?? "";
    const buf = await r.arrayBuffer();
    return { status: r.status, contentType: ct, size: buf.byteLength };
  });

  if (smoke.status !== 200) {
    fail(`PDF smoke 失败：HTTP ${smoke.status}`);
  } else if (!smoke.contentType.includes("application/pdf")) {
    fail(`Content-Type 非 PDF：${smoke.contentType}`);
  } else if (smoke.size < 1024) {
    fail(`PDF 体积异常小（疑似空文件）：${smoke.size} bytes`);
  } else {
    ok(`PDF 渲染成功：${smoke.size} bytes, Content-Type=${smoke.contentType}`);
  }
} catch (e) {
  fail(`烟测异常：${e.message}`);
} finally {
  await browser.close();
}
