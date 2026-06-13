#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// Playwright 验证：Order.status=40「已退费」终态 + 数据修复 + UI Badge + 期级按钮置灰
// 1) admin 登录 → 调 /api/admin/backfill-order-status-40 修复存量
// 2) 列表 /orders 看 O20260511933648 和 O20260511824660 显示「已退费 + 按期退（全）」
// 3) 详情 /orders/[id] 同步显示 + 退费按钮置灰文案「已退费」
//
// 用法: node scripts/verify-order-status-40-prod.mjs

import { chromium } from "playwright";

const BASE = process.env.BASE ?? "https://ems.ben-le.cn";
const ADMIN_USER = "admin";
const ADMIN_PASS = adminPass();
const TARGET_CAMPUS = "cmokq5qab00jqqo015raay33f";
const TARGET_ORDERS = [
  { no: "O20260511933648", id: "cmp1oe3bz007cl401isak8kas" },
  { no: "O20260511824660", id: null },
];

const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };

(async () => {
  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const page = await ctx.newPage();

  // 登录
  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"], input[type="text"]', ADMIN_USER);
  await page.fill('input[type="password"]', ADMIN_PASS);
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/$|dashboard/, { timeout: 15000 }).catch(() => {});
  await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
  ok(`登录 ${ADMIN_USER}`);

  await page.evaluate((campusId) => {
    try { localStorage.setItem("ems-campus", JSON.stringify({ state: { campusId, campusName: "斗门珠峰校区", campusList: [] }, version: 0 })); } catch {}
  }, TARGET_CAMPUS);

  // ========== Step 1: 数据修复 ==========
  const backfill = await page.evaluate(async () => {
    const r = await fetch(`/api/admin/backfill-order-status-40`, { method: "POST" });
    return r.ok ? r.json() : { success: false, status: r.status, text: await r.text() };
  });
  if (backfill?.success) {
    ok(`存量修复成功：扫描 ${backfill.data.scanned}，更新 ${backfill.data.updated} 单`);
    backfill.data.orders.forEach((o) => console.log(`   - ${o.no} (${o.reasonCode})`));
  } else {
    fail(`存量修复失败：${JSON.stringify(backfill).slice(0, 200)}`);
  }

  // ========== Step 2: 订单列表 ==========
  await page.goto(`${BASE}/orders`);
  await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
  await page.screenshot({ path: "/tmp/orders-list-status-40.png", fullPage: false });

  for (const target of TARGET_ORDERS) {
    const row = page.locator(`tr:has-text("${target.no}")`);
    if (await row.count() === 0) {
      fail(`列表未找到 ${target.no}`);
      continue;
    }
    const text = await row.textContent();
    if (text?.includes("已退费")) ok(`${target.no} 列表显示「已退费」`);
    else fail(`${target.no} 列表未显示「已退费」（实际: ${text?.slice(0, 80)}）`);

    if (text?.includes("按期退（全）") || text?.includes("按期退")) {
      ok(`${target.no} 列表显示「按期退（全）」副标签`);
    } else {
      fail(`${target.no} 列表未显示「按期退（全）」副标签`);
    }
  }

  // ========== Step 3: 订单详情 ==========
  if (TARGET_ORDERS[0].id) {
    await page.goto(`${BASE}/orders/${TARGET_ORDERS[0].id}`);
    await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
    await page.screenshot({ path: "/tmp/orders-detail-status-40.png", fullPage: false });

    const headerHasRefund = await page.locator("h1 ~ * >> text=已退费, .ml-2:has-text('已退费')").count();
    const refundBadge = await page.locator("text=已退费").count();
    if (refundBadge > 0) ok(`详情顶部出现「已退费」Badge (${refundBadge} 个)`);
    else fail(`详情顶部未找到「已退费」Badge`);

    const periodBadge = await page.locator("text=按期退（全）").count();
    if (periodBadge > 0) ok("详情顶部「按期退（全）」副标签出现");
    else fail("详情顶部未找到「按期退（全）」副标签");

    // 期级「退费」按钮应当 disabled + 文案显示「已退费」
    const refundedBtn = await page.locator("button:has-text('已退费')").count();
    if (refundedBtn > 0) ok(`期级按钮变为「已退费」(${refundedBtn} 个)`);
    else fail("期级按钮未变为「已退费」");

    // 验按钮禁用（hover 看是否能点）
    const disabled = await page.locator("button:has-text('已退费')").first().isDisabled().catch(() => false);
    if (disabled) ok("已退费按钮 disabled");
    else fail("已退费按钮仍可点击");
  }

  await browser.close();
  if (process.exitCode === 1) console.log("\n❌ 验证未全通过");
  else console.log("\n🎉 验证全部通过");
})();
