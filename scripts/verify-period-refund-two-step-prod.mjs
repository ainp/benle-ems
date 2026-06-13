#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// Playwright 只读验证：按期退费两步审批流改造（prod）
//   1) sales 登录 → 进订单 O20260511933648 → 点退费 → dialog 显示「提交申请」按钮（不点击）
//   2) admin 登录 → /finance?tab=refunds → 看到 refundType=2 工单 + 「按期退」Badge + 明细表格（不审批）
//
// 用法: node scripts/verify-period-refund-two-step-prod.mjs

import { chromium } from "playwright";

const BASE = process.env.BASE ?? "https://ems.ben-le.cn";
const ADMIN_USER = "admin";
const ADMIN_PASS = adminPass();
const TARGET_ORDER_NO = "O20260511933648";
const TARGET_ORDER_ID = "cmp1oe3bz007cl401isak8kas";
const TARGET_CAMPUS = "cmokq5qab00jqqo015raay33f";

const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };

(async () => {
  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const page = await ctx.newPage();

  // ============ Part 1: admin 视角，订单详情按期退 dialog 文案 ============
  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"], input[type="text"]', ADMIN_USER);
  await page.fill('input[type="password"]', ADMIN_PASS);
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/$|dashboard/, { timeout: 15000 }).catch(() => {});
  await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
  ok(`登录 ${ADMIN_USER}`);

  // 切到目标校区
  await page.evaluate((campusId) => {
    try { localStorage.setItem("ems-campus", JSON.stringify({ state: { campusId, campusName: "斗门珠峰校区", campusList: [] }, version: 0 })); } catch {}
  }, TARGET_CAMPUS);

  await page.goto(`${BASE}/orders/${TARGET_ORDER_ID}`);
  await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
  await page.screenshot({ path: "/tmp/order-detail-after-fix.png", fullPage: false });

  // 点退费按钮
  const refundBtn = page.locator("button:has-text('退费'), a:has-text('退费')").first();
  if (await refundBtn.count() === 0) {
    fail("订单详情页未找到「退费」按钮");
  } else {
    await refundBtn.click();
    await page.waitForTimeout(800);
    await page.screenshot({ path: "/tmp/period-refund-dialog-after-fix.png", fullPage: false });

    // 验文案
    const submitBtn = await page.locator("button:has-text('提交申请')").count();
    if (submitBtn > 0) ok("Dialog 按钮文案改为「提交申请」");
    else fail("Dialog 按钮未改为「提交申请」（仍是「确认退费」？）");

    const hint = await page.locator("text=提交后由财务审批").count();
    if (hint > 0) ok("Dialog 提示文案「提交后由财务审批」出现");
    else fail("Dialog 未显示新版提示文案");

    // 关 dialog
    await page.locator("button:has-text('取消')").first().click().catch(() => {});
    await page.waitForTimeout(300);
  }

  // ============ Part 2: 财务页 /finance?tab=refunds ============
  // 再次写入 campus（finance 页可能用了不同的 store key 或挂载时点）
  await page.evaluate((campusId) => {
    try { localStorage.setItem("ems-campus", JSON.stringify({ state: { campusId, campusName: "斗门珠峰校区", campusList: [] }, version: 0 })); } catch {}
  }, TARGET_CAMPUS);
  await page.goto(`${BASE}/finance?tab=refunds`);
  await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
  // 确认 campus 切换 — 若未切到，从顶部下拉切换
  const currentCampusText = await page.locator(".w-\\[180px\\], button:has-text('校区')").first().textContent().catch(() => "");
  if (currentCampusText && !currentCampusText.includes("斗门")) {
    // 顶部校区下拉切换
    await page.locator("button").filter({ hasText: /校区$/ }).first().click().catch(() => {});
    await page.waitForTimeout(300);
    await page.locator("text=斗门珠峰校区").first().click().catch(() => {});
    await page.waitForTimeout(800);
  }
  await page.screenshot({ path: "/tmp/finance-refunds-after-fix.png", fullPage: false });

  // API 校验：直接调列表 API 看 refundType=2 是否返回
  const apiResult = await page.evaluate(async (campusId) => {
    const r = await fetch(`/api/refunds/class-hour?campusId=${campusId}&page=1&pageSize=20&approvalStatus=0`);
    return r.ok ? r.json() : { success: false };
  }, TARGET_CAMPUS);
  const refunds = apiResult?.data ?? [];
  const periodRefunds = refunds.filter((r) => r.refundType === 2);
  if (periodRefunds.length > 0) {
    ok(`API 返回 refundType=2 待审工单 ${periodRefunds.length} 条（首条 ${periodRefunds[0].no}，¥${periodRefunds[0].refundPrice / 100}）`);
  } else {
    fail(`refundType=2 工单未在 /api/refunds/class-hour 返回（首页数据：${JSON.stringify(apiResult).slice(0, 200)}）`);
  }

  // UI 校验：按期退 Badge
  const periodBadge = await page.locator("text=按期退").count();
  if (periodBadge > 0) ok(`UI 显示「按期退」Badge ${periodBadge} 个`);
  else fail("财务页未显示「按期退」Badge");

  // 打开一条 refundType=2 工单 dialog
  if (periodRefunds.length > 0) {
    const targetNo = periodRefunds[0].no;
    const row = page.locator(`tr:has-text("${targetNo}")`);
    if (await row.count() === 0) {
      fail(`UI 列表未找到工单 ${targetNo}`);
    } else {
      await row.locator("button:has-text('审批'), button:has-text('查看')").first().click();
      await page.waitForTimeout(600);
      await page.screenshot({ path: "/tmp/finance-refund-approval-dialog.png", fullPage: false });

      const detailTitle = await page.locator("text=按期退费明细").count();
      if (detailTitle > 0) ok("审批 dialog 显示「按期退费明细」标题");
      else fail("审批 dialog 未显示「按期退费明细」");

      const approveHint = await page.locator("text=通过后将整期退费").count();
      if (approveHint > 0) ok("审批提示「通过后将整期退费」出现");
      else fail("审批提示文案缺失");

      // 不点通过/拒绝，关闭即可
      await page.locator("button:has-text('取消'), button:has-text('关闭')").first().click().catch(() => {});
      await page.waitForTimeout(300);
    }
  }

  await browser.close();
  if (process.exitCode === 1) console.log("\n❌ 验证未全部通过，详见上方");
  else console.log("\n🎉 验证全部通过");
})();
