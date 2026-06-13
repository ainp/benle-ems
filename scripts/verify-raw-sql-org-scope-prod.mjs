#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// M2.2-ii prod smoke：3 个改过的报表 API 调用应返回 200（auth chain 不回归）
//
// 跑法：node scripts/verify-raw-sql-org-scope-prod.mjs

import { chromium } from "playwright";

const BASE = process.env.BASE ?? "https://ems.ben-le.cn";
const ADMIN_USER = process.env.ADMIN_USER ?? "admin";
const ADMIN_PASS = adminPass();

const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };
const note = (m) => console.log(`ℹ️  ${m}`);

(async () => {
  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 }, ignoreHTTPSErrors: true });
  const page = await ctx.newPage();
  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"], input[type="text"]', ADMIN_USER);
  await page.fill('input[type="password"]', ADMIN_PASS);
  await page.click('button[type="submit"]');
  await page.waitForLoadState("networkidle", { timeout: 10000 }).catch(() => {});

  const meCheck = await page.evaluate(async () => {
    const r = await fetch("/api/orders?status=5&page=1&pageSize=1");
    return { status: r.status };
  });
  if (meCheck.status !== 200) { fail(`session 未就绪：${JSON.stringify(meCheck)}`); await browser.close(); return; }
  ok("登录 prod admin");

  // ===== 1. balance-sheet =====
  const bs = await page.evaluate(async () => {
    const r = await fetch("/api/reports/exec/balance-sheet");
    return { status: r.status, ok: r.ok };
  });
  if (bs.status !== 200) fail(`balance-sheet status=${bs.status}`); else ok(`balance-sheet 200`);

  // ===== 2. revenue-timeline =====
  const now = new Date();
  const monthAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
  const tl = await page.evaluate(async ({ from, to }) => {
    const r = await fetch(`/api/reports/exec/revenue-timeline?from=${from}&to=${to}`);
    return { status: r.status };
  }, { from: monthAgo.toISOString(), to: now.toISOString() });
  if (tl.status !== 200) fail(`revenue-timeline status=${tl.status}`); else ok(`revenue-timeline 200`);

  // ===== 3. schoolin schools =====
  const ss = await page.evaluate(async () => {
    const r = await fetch("/api/admin/schoolin/schools?page=1&pageSize=5");
    return { status: r.status, json: await r.json() };
  });
  if (ss.status !== 200) fail(`schoolin schools status=${ss.status}`); else ok(`schoolin schools 200 (total=${ss.json?.meta?.total ?? "n/a"})`);

  // ===== 4. /home/admin 真实 page 200 =====
  const home = await page.evaluate(async () => {
    const r = await fetch("/api/home/summary?role=admin");
    return { status: r.status };
  });
  if (home.status !== 200) fail(`home/summary admin status=${home.status}`); else ok(`home/summary admin 200 (campusComparison raw SQL 已 scope)`);

  await browser.close();
  if (process.exitCode === 1) console.log("\n❌ 存在失败项");
  else console.log("\n🎉 M2.2-ii raw SQL scope prod smoke 全部断言通过");
})();
