#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// 验证 hub PDF 卡：target=_blank + 描述含「生成需 1-2 秒」hint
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
  ok("admin 登录 prod");

  await page.goto(`${BASE}/reports`);
  await page.waitForLoadState("networkidle", { timeout: 10000 }).catch(() => {});

  // 3 个 PDF 链接都应是 target=_blank
  const apiLinks = await page.$$eval('a[href^="/api/reports/"]', (els) =>
    els.map((a) => ({ href: a.getAttribute("href"), target: a.getAttribute("target"), rel: a.getAttribute("rel") }))
  );
  if (apiLinks.length < 3) fail(`/api/ 卡数量不足：${apiLinks.length}`);
  else ok(`/api/ PDF 卡共 ${apiLinks.length} 张`);
  for (const l of apiLinks) {
    if (l.target !== "_blank") fail(`${l.href} target 错：${l.target}`);
    else ok(`${l.href} → target=_blank ✓`);
  }

  // 描述含「生成需 1-2 秒」
  const hintMonthly = await page.locator("text=PDF 经营月报").locator("xpath=ancestor::a").locator("text=生成需 1-2 秒").count();
  const hintYearly = await page.locator("text=PDF 经营年报").locator("xpath=ancestor::a").locator("text=生成需 1-2 秒").count();
  const hintWeekly = await page.locator("text=PDF 经营周报").locator("xpath=ancestor::a").locator("text=生成需 1-2 秒").count();
  if (hintWeekly > 0 && hintMonthly > 0 && hintYearly > 0) ok("3 张 PDF 卡描述均含「生成需 1-2 秒」hint");
  else fail(`hint 覆盖不全：周${hintWeekly} / 月${hintMonthly} / 年${hintYearly}`);

  // 非 API 卡仍是当前 tab（target 应为 null）
  const internalCount = await page.$$eval('a[href^="/reports/"]', (els) =>
    els.filter((a) => a.getAttribute("target") === "_blank").length
  );
  if (internalCount === 0) ok("内部 /reports/* 卡未误带 target=_blank");
  else fail(`${internalCount} 张内部卡误加 target=_blank`);
} catch (e) {
  fail(`验证异常：${e.message}`);
} finally {
  await browser.close();
}
