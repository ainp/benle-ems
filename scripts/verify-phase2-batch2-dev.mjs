#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// Phase 2 batch 2 dev 端到端验证（P2.4-P2.7）

import { chromium } from "playwright";

const BASE = process.env.BASE ?? "http://localhost:20300";
const ADMIN_USER = process.env.ADMIN_USER ?? "admin";
const ADMIN_PASS = adminPass();

const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };

const now = new Date();
const from = new Date(now.getFullYear(), now.getMonth() - 3, 1).toISOString();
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

  const sess = await page.evaluate(async () => ({ status: (await fetch("/api/campuses?simple=true")).status }));
  if (sess.status !== 200) { fail("session 未就绪"); await browser.close(); process.exit(1); }
  ok("admin 登录成功");

  // P2.4 校区同比环比
  console.log("\n=== P2.4 校区同比环比 ===");
  const cmYoy = await page.evaluate(async (qs) => (await fetch(`/api/reports/exec/campus-matrix?${qs}&compare=yoy`)).json(), qs);
  if (!cmYoy.success || !Array.isArray(cmYoy.data)) fail(`yoy 失败：${JSON.stringify(cmYoy).slice(0, 150)}`);
  else {
    const withDelta = cmYoy.data.filter((r) => r.delta).length;
    ok(`yoy：${cmYoy.data.length} 校区，${withDelta} 个含 delta`);
  }
  const cmNone = await page.evaluate(async (qs) => (await fetch(`/api/reports/exec/campus-matrix?${qs}`)).json(), qs);
  if (!cmNone.success) fail(`none 失败`);
  else {
    const withDelta = (cmNone.data ?? []).filter((r) => r.delta).length;
    if (withDelta === 0) ok(`none：无 delta 字段（符合预期）`);
    else fail(`none 不应有 delta：${withDelta} 行`);
  }

  // P2.5 到访转化拆分
  console.log("\n=== P2.5 到访转化拆分 ===");
  const vc = await page.evaluate(async (qs) => (await fetch(`/api/reports/sales/visit-conversion?${qs}`)).json(), qs);
  if (!vc.success) fail(`vc 失败`);
  else {
    if (!Array.isArray(vc.data.bySource)) fail("bySource 非数组");
    else if (!Array.isArray(vc.data.bySales)) fail("bySales 非数组");
    else ok(`bySource ${vc.data.bySource.length} 项 / bySales ${vc.data.bySales.length} 项`);
  }

  // P2.6 教师人效
  console.log("\n=== P2.6 教师人效 ===");
  const eff = await page.evaluate(async (qs) => (await fetch(`/api/reports/teaching/efficiency?${qs}`)).json(), qs);
  if (!eff.success || !Array.isArray(eff.data)) fail(`eff 失败：${JSON.stringify(eff).slice(0, 150)}`);
  else ok(`教师人效：${eff.data.length} 教师`);
  const effExp = await page.evaluate(async (qs) => {
    const r = await fetch(`/api/reports/teaching/efficiency/export?${qs}`);
    return { status: r.status, size: (await r.arrayBuffer()).byteLength };
  }, qs);
  if (effExp.status !== 200 || effExp.size < 4000) fail(`eff xlsx 失败：${JSON.stringify(effExp)}`);
  else ok(`教师人效 xlsx：${effExp.size} bytes`);

  // P2.7 资产负债表
  console.log("\n=== P2.7 学员资产负债表 ===");
  const bs = await page.evaluate(async () => (await fetch("/api/reports/exec/balance-sheet")).json());
  if (!bs.success || !Array.isArray(bs.data)) fail(`balance-sheet 失败：${JSON.stringify(bs).slice(0, 150)}`);
  else {
    const totalDeferred = bs.data.reduce((s, r) => s + r.deferredRevenue, 0);
    ok(`资产负债表：${bs.data.length} 校区 / 总预收余额 ¥${(totalDeferred / 100).toFixed(0)}`);
  }
  const bsExp = await page.evaluate(async () => {
    const r = await fetch("/api/reports/exec/balance-sheet/export");
    return { status: r.status, size: (await r.arrayBuffer()).byteLength };
  });
  if (bsExp.status !== 200 || bsExp.size < 4000) fail(`balance-sheet xlsx 失败：${JSON.stringify(bsExp)}`);
  else ok(`资产负债表 xlsx：${bsExp.size} bytes`);

  // 枢纽页含新入口
  console.log("\n=== 枢纽页含 2 个新入口 ===");
  await page.goto(`${BASE}/reports`, { waitUntil: "domcontentloaded", timeout: 15000 });
  await page.waitForTimeout(1500);
  const eff2 = (await page.locator("a:has(p:text('教师人效'))").count()) > 0;
  const bs2 = (await page.locator("a:has(p:text('学员资产负债表'))").count()) > 0;
  eff2 ? ok("枢纽页含「教师人效」入口") : fail("教师人效入口缺失");
  bs2 ? ok("枢纽页含「学员资产负债表」入口") : fail("资产负债表入口缺失");
} catch (e) {
  fail(`验证异常：${e.message}`);
} finally {
  await browser.close();
}
