#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// Playwright 验证：按期退提交后期级按钮变「待审批」disabled + service 幂等守卫拒绝重复提交
// 目标订单 O20260511480362（dev/prod 都有该订单 + 1 条 pending refundType=2）

import { chromium } from "playwright";

const BASE = process.env.BASE ?? "https://ems.ben-le.cn";
const ADMIN_USER = "admin";
const ADMIN_PASS = adminPass();
const TARGET_ORDER_ID = "cmp1oye92008el401zcsfl50x";
const TARGET_CAMPUS = "cmokq5qab00jqqo015raay33f";

const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };

(async () => {
  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const page = await ctx.newPage();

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

  // ====== Step 1: detail API 验证 pendingPeriodRefundIds 字段 ======
  const apiData = await page.evaluate(async (orderId) => {
    const r = await fetch(`/api/orders/${orderId}`);
    return r.ok ? r.json() : { success: false };
  }, TARGET_ORDER_ID);

  const ids = apiData?.data?.pendingPeriodRefundIds ?? null;
  if (Array.isArray(ids) && ids.length > 0) {
    ok(`API 返回 pendingPeriodRefundIds: [${ids.join(", ")}]`);
  } else {
    fail(`API 未返回 pendingPeriodRefundIds 或为空（实际: ${JSON.stringify(ids)}）`);
  }

  // ====== Step 2: 详情页期级按钮验证 ======
  await page.goto(`${BASE}/orders/${TARGET_ORDER_ID}`);
  await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
  await page.screenshot({ path: "/tmp/order-pending-refund-button.png", fullPage: false });

  const pendingBtn = await page.locator("button:has-text('待审批')").count();
  if (pendingBtn > 0) ok(`期级按钮变为「待审批」(${pendingBtn} 个)`);
  else fail("期级按钮未变为「待审批」");

  const disabled = await page.locator("button:has-text('待审批')").first().isDisabled().catch(() => false);
  if (disabled) ok("「待审批」按钮 disabled");
  else fail("「待审批」按钮仍可点击");

  // ====== Step 3: service 幂等守卫验证 — 强行 POST 应被拒 ======
  const dup = await page.evaluate(async (orderItemId) => {
    // 先拿到 OrderItem.id
    const orderResp = await fetch(`/api/orders/${orderItemId}`);
    const order = (await orderResp.json())?.data;
    const item = order?.items?.[0];
    const seqNo = item?.periods?.[0]?.seqNo;
    if (!item || !seqNo) return { success: false, error: "no item" };

    const r = await fetch(`/api/refunds/by-period`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ orderItemId: item.id, seqNos: [seqNo], reason: "重复提交测试" }),
    });
    return { status: r.status, body: await r.json() };
  }, TARGET_ORDER_ID);

  if (dup?.status >= 400 && dup?.body?.error?.message?.includes("已有待审批")) {
    ok(`service 守卫返回 ${dup.status}：${dup.body.error.message}`);
  } else {
    fail(`service 守卫未生效，响应：${JSON.stringify(dup).slice(0, 200)}`);
  }

  await browser.close();
  if (process.exitCode === 1) console.log("\n❌ 验证未全通过");
  else console.log("\n🎉 验证全部通过");
})();
