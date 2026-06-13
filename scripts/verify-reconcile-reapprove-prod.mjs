#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// Playwright 验证（prod smoke）：对账异常「重新对账通过」端到端
// 流程：登录 admin → 进财务对账 tab → 找一笔 reviewStatus=3 + payMethod=wechat 的 Payment
//      → 打开对账弹窗 → 选「重新对账通过」→ 填说明 → 提交 → 验证 reviewStatus 3→2 + Order 5→10
//
// 目标场景：prod 上 O020260513253283（订单号 020260513253283，金额 ¥0.10，特殊类别减免，wechat）
// __E2E_reconcile_reapprove

import { chromium } from "playwright";

const BASE = process.env.BASE ?? "https://ems.ben-le.cn";
const ADMIN_USER = "admin";
const ADMIN_PASS = adminPass();
const TARGET_ORDER_NO = "O20260513253283"; // 用户截图显示 020260513253283，前端把首位 O 渲染成 0
const TARGET_CAMPUS = "cmokq5qab00jqqo015raay33f"; // 斗门珠峰校区（prod ID）

const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };

(async () => {
  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const page = await ctx.newPage();

  // ====== Login ======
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

  // ====== Step 1: 通过 API 找目标订单 + Payment（status=5+异常 全列出找 no 匹配）======
  const orderInfo = await page.evaluate(async (no) => {
    const r = await fetch(`/api/orders?status=5&page=1&pageSize=100`);
    if (!r.ok) return { error: `list ${r.status}` };
    const j = await r.json();
    const o = j?.data?.find((x) => x.no?.includes(no) || x.no === `O${no}` || x.no === no);
    if (!o) return { error: `order with no ~${no} not found among status=5 list (${j?.data?.length} orders)` };
    const detail = await fetch(`/api/orders/${o.id}`);
    return detail.ok ? (await detail.json())?.data : { error: `detail ${detail.status}` };
  }, TARGET_ORDER_NO);

  if (!orderInfo || orderInfo.error) {
    fail(`找不到目标订单 ${TARGET_ORDER_NO}: ${orderInfo?.error ?? "unknown"}`);
    await browser.close();
    return;
  }
  ok(`找到订单 ${orderInfo.no}，status=${orderInfo.status}，approvalStatus=${orderInfo.approvalStatus}`);

  if (orderInfo.status !== 5) {
    ok(`订单当前 status=${orderInfo.status}（不是 5）— 跳过 reapprove（可能已被处理）`);
    await browser.close();
    return;
  }
  if (orderInfo.payment?.reviewStatus !== 3) {
    fail(`Payment.reviewStatus=${orderInfo.payment?.reviewStatus}（期望 3）`);
    await browser.close();
    return;
  }
  if (orderInfo.payment?.payMethod === "offline") {
    fail("payMethod=offline 不走 reconcile 出口");
    await browser.close();
    return;
  }
  ok(`Payment OK：id=${orderInfo.payment.id}，payMethod=${orderInfo.payment.payMethod}，reviewStatus=3`);

  // ====== Step 2: 直接调 API 测试 reapprove（避免 UI dialog 复杂交互） ======
  const reapproveRes = await page.evaluate(async (paymentId) => {
    const r = await fetch(`/api/payments/${paymentId}/reconcile/reapprove`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reviewComment: "__E2E_reconcile_reapprove 验证：商户后台已确认到账 ¥0.10" }),
    });
    return { status: r.status, body: await r.json() };
  }, orderInfo.payment.id);

  if (reapproveRes?.status === 200 && reapproveRes?.body?.success) {
    ok(`POST /reconcile/reapprove 成功：${JSON.stringify(reapproveRes.body.data)}`);
  } else {
    fail(`reapprove 失败：${JSON.stringify(reapproveRes).slice(0, 400)}`);
    await browser.close();
    return;
  }

  // ====== Step 3: 验证 Order 5→10 + Payment.reviewStatus 3→2 ======
  const after = await page.evaluate(async (orderId) => {
    const r = await fetch(`/api/orders/${orderId}`);
    return r.ok ? (await r.json())?.data : null;
  }, orderInfo.id);

  if (after?.status === 10) ok(`Order.status: 5→10 ✓`);
  else fail(`Order.status=${after?.status}（期望 10）`);

  if (after?.payment?.reviewStatus === 2) ok(`Payment.reviewStatus: 3→2 ✓`);
  else fail(`Payment.reviewStatus=${after?.payment?.reviewStatus}（期望 2）`);

  // ====== Step 4: UI 验证 — 详情页应显示「已对账」+ 无对账异常 banner ======
  await page.goto(`${BASE}/orders/${orderInfo.id}`);
  await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
  await page.screenshot({ path: "/tmp/order-after-reapprove.png", fullPage: false });

  const stillAnomaly = await page.locator("text=对账异常").count();
  if (stillAnomaly === 0) ok("详情页已无「对账异常」标签");
  else fail(`详情页仍有 ${stillAnomaly} 处「对账异常」`);

  await browser.close();
  if (process.exitCode === 1) console.log("\n❌ 验证未全通过");
  else console.log("\n🎉 验证全部通过 — O020260513253283 已 5→10");
})();
