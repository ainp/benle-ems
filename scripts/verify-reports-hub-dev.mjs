#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// /reports 枢纽页 dev 验证
// admin 登录 → /reports 渲染 4 个组 16 张报表卡片 + 老入口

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

  const sess = await page.evaluate(async () => ({ status: (await fetch("/api/campuses?simple=true")).status }));
  if (sess.status !== 200) { fail("session 未就绪"); await browser.close(); process.exit(1); }
  ok("admin 登录成功");

  await page.goto(`${BASE}/reports`, { waitUntil: "domcontentloaded", timeout: 15000 });
  await page.waitForTimeout(2000);

  const hasHubTitle = (await page.locator("h1:has-text('报表中心')").count()) > 0;
  if (!hasHubTitle) { fail("枢纽页缺标题"); await browser.close(); process.exit(1); }
  ok("枢纽页渲染");

  // 4 个组标题
  for (const group of ["财务报表", "销售报表", "教务报表", "高管报表"]) {
    const has = (await page.locator(`h2:has-text('${group}')`).count()) > 0;
    has ? ok(`${group} 组可见`) : fail(`${group} 组缺失`);
  }

  // 抽样 4 张卡片可点击 + URL 正确
  const samples = [
    { card: "营收日报", expected: "/reports/finance" },
    { card: "在途资金看板", expected: "/reports/finance/in-flight" },
    { card: "PDF 经营周报", expected: "/reports/exec/weekly-pdf" },
    { card: "出勤热力图", expected: "/reports/teaching/attendance" },
  ];
  for (const s of samples) {
    const href = await page.locator(`a:has(p:text("${s.card}"))`).first().getAttribute("href");
    if (href === s.expected) ok(`「${s.card}」→ ${s.expected}`);
    else fail(`「${s.card}」href 错误：${href}`);
  }

  // 老入口
  const legacyResp = await page.goto(`${BASE}/reports/legacy`, { waitUntil: "domcontentloaded", timeout: 15000 });
  if (legacyResp && legacyResp.status() >= 500) fail(`legacy ${legacyResp.status()}`);
  else ok("/reports/legacy 老页面可访问");
} catch (e) {
  fail(`验证异常：${e.message}`);
} finally {
  await browser.close();
}
