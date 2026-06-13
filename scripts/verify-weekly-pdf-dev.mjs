#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// W6 PDF 周报 dev 端到端验证
import { chromium } from "playwright";

const BASE = process.env.BASE ?? "http://localhost:20300";
const ADMIN_USER = process.env.ADMIN_USER ?? "admin";
const ADMIN_PASS = adminPass();

const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };

const now = new Date();
const monday = new Date(now);
const dow = monday.getDay();
monday.setDate(monday.getDate() - (dow === 0 ? 6 : dow - 1) - 7);
const sunday = new Date(monday);
sunday.setDate(sunday.getDate() + 6);
const from = monday.toISOString();
const to = new Date(sunday.getTime() + 86399999).toISOString();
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

  const resp = await page.evaluate(async (qs) => {
    const r = await fetch(`/api/reports/exec/weekly-pdf?${qs}`);
    const buf = await r.arrayBuffer();
    return { status: r.status, ct: r.headers.get("content-type") ?? "", size: buf.byteLength };
  }, qs);

  if (resp.status !== 200) fail(`周报 PDF HTTP ${resp.status}`);
  else if (!resp.ct.includes("application/pdf")) fail(`Content-Type 错：${resp.ct}`);
  else if (resp.size < 20000) fail(`PDF 体积异常小：${resp.size}`);
  else ok(`周报 PDF 渲染成功：${resp.size} bytes (${(resp.size / 1024).toFixed(1)} KB)`);
} catch (e) {
  fail(`验证异常：${e.message}`);
} finally {
  await browser.close();
}
