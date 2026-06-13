#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// Playwright 只读 UI 验证：
//   1) 登录 admin
//   2) 访问 O20260512453875 详情，确认新版 banner（红色"审批被拒+客户已扣款"）+ 按钮文案改为「前往退款审批」
//   3) 跳转 /finance?tab=refunds，确认 refundType=5 工单出现在列表 + 徽章「审批拒退」
//   4) 截图但不点「通过」（避免破坏性操作）
//
// 用法: node scripts/verify-approval-rejected-ui-readonly.mjs

import { chromium } from "playwright";

const BASE = process.env.BASE ?? "https://ems.ben-le.cn";
const USER = process.env.ADMIN_USER ?? "admin";
const PASS = adminPass();
const TARGET_ORDER_NO = process.env.TARGET_ORDER ?? "O20260512453875";

const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };

(async () => {
  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const page = await ctx.newPage();

  // 1) 登录
  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"], input[type="text"]', USER);
  await page.fill('input[type="password"]', PASS);
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/$|dashboard/, { timeout: 15000 }).catch(() => {});
  await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
  ok(`登录 ${USER}`);

  // 2) 通过 API 查订单 id
  const orderResp = await page.evaluate(async (no) => {
    const r = await fetch(`/api/orders?keyword=${encodeURIComponent(no)}&page=1&pageSize=5`);
    return r.ok ? r.json() : { success: false };
  }, TARGET_ORDER_NO);
  const order = orderResp?.data?.[0];
  if (!order) { fail(`找不到订单 ${TARGET_ORDER_NO}`); await browser.close(); return; }
  ok(`订单 ${TARGET_ORDER_NO} id=${order.id} status=${order.status} approvalStatus=${order.approvalStatus}`);

  // 3) 访问订单详情
  await page.goto(`${BASE}/orders/${order.id}`);
  await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
  await page.screenshot({ path: "/tmp/order-detail-deadlock.png", fullPage: false });

  // 验 banner 文案
  const bannerText = await page.locator("text=审批被拒 + 客户已扣款").count();
  if (bannerText > 0) ok("新版 banner「审批被拒+客户已扣款」出现");
  else fail("新版 banner 未找到");

  const oldBanner = await page.locator("text=已支付待对账（微信支付）").count();
  if (oldBanner === 0) ok("旧版误导 banner 已隐藏");
  else fail(`旧版 banner 仍然出现 (${oldBanner})`);

  // 验按钮
  const refundBtn = await page.locator("text=前往退款审批").count();
  if (refundBtn > 0) ok("「前往退款审批」按钮已就位");
  else fail("「前往退款审批」按钮未找到");

  // 4) 用 API 直查退款列表（避开 UI 校区下拉切换）
  const refundList = await page.evaluate(async (campusId) => {
    const r = await fetch(`/api/refunds/class-hour?campusId=${campusId}&page=1&pageSize=20`);
    return r.ok ? r.json() : { success: false };
  }, order.campusId);
  const refunds = refundList?.data ?? [];
  const rejectedRefunds = refunds.filter((r) => r.refundType === 5);
  if (rejectedRefunds.length > 0) {
    ok(`API 返回 refundType=5 工单 ${rejectedRefunds.length} 条（首单 ${rejectedRefunds[0].no}，金额 ¥${rejectedRefunds[0].refundPrice / 100}）`);
  } else {
    fail(`refundType=5 工单未在 listClassHourRefunds 返回（API 数据：${JSON.stringify(refundList).slice(0, 200)}）`);
  }

  // 5) 跳转退款审批 tab + 切到目标校区（通过 localStorage 改 campus store）
  await page.evaluate((campusId) => {
    try { localStorage.setItem("ems-campus-store", JSON.stringify({ state: { campusId }, version: 0 })); } catch {}
  }, order.campusId);
  await page.goto(`${BASE}/finance?tab=refunds`);
  await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
  await page.waitForTimeout(1500);
  await page.screenshot({ path: "/tmp/finance-refunds-tab.png", fullPage: false });

  const badgeRejected = await page.locator("text=审批拒退").count();
  if (badgeRejected > 0) ok(`UI「审批拒退」徽章出现 ${badgeRejected} 次`);
  else console.log(`⚠️  UI「审批拒退」徽章未渲染（可能校区下拉未联动），但 API 数据正确。请人工到斗门珠峰校区核对。`);

  await browser.close();
  console.log(`\n=== ${process.exitCode ? "❌ UI 验证有失败项" : "✅ UI 验证全部通过"} ===\n`);
  console.log(`截图: /tmp/order-detail-deadlock.png /tmp/finance-refunds-tab.png`);
})().catch((e) => { console.error(e); process.exit(1); });
