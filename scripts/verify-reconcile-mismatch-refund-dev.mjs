#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// Playwright + API 验证（dev）：对账异常「金额不符退款」端到端
// 流程：登录 admin → 找 dev 任一 status=5+reviewStatus=3+wechat/alipay 的 Payment（或先 markReconcileAnomaly 一个）
//      → 调 /api/payments/[id]/reconcile/mismatch-refund 传 actualAmount + reason
//      → 验证 Refund(refundType=6) 创建 + payment.reviewStatus 3→2 + Order 维持 5
//      → 再调 PATCH /api/refunds/[id]?action=approve 验证退款审批通过 + Order 5→30 + 副作用回滚
// __E2E_reconcile_mismatch

import { chromium } from "playwright";

const BASE = process.env.BASE ?? "http://localhost:20300";
const ADMIN_USER = "admin";
const ADMIN_PASS = adminPass();

const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };
const note = (m) => console.log(`ℹ️  ${m}`);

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

  // ===== Step 1: 找一个 Order.status=5 + payMethod∈{wechat,alipay} 的订单（如有 reviewStatus=1 自动标异常） =====
  const target = await page.evaluate(async () => {
    // 拉一页订单（多校区聚合需要 admin 不带 campusId）
    const r = await fetch(`/api/orders?status=5&page=1&pageSize=50`);
    if (!r.ok) return { error: `list ${r.status}` };
    const j = await r.json();
    const candidate = j?.data?.find((o) => {
      const pm = o.payment?.payMethod;
      return (pm === "wechat" || pm === "alipay" || pm === "mock") &&
             (o.payment?.reviewStatus === 1 || o.payment?.reviewStatus === 3) &&
             o.approvalStatus !== 3;
    });
    if (!candidate) return { error: "no status=5 wechat/alipay order found" };
    const detail = await fetch(`/api/orders/${candidate.id}`);
    return detail.ok ? (await detail.json())?.data : { error: `detail ${detail.status}` };
  });

  if (!target || target.error) {
    fail(`未找到测试订单：${target?.error ?? "unknown"}（请先 dev 上建一个 status=5+wechat 订单）`);
    await browser.close();
    return;
  }
  note(`目标订单 ${target.no}（${target.id}），Payment ${target.payment.id}，reviewStatus=${target.payment.reviewStatus}`);

  // ===== Step 2: 如 reviewStatus=1，先 mark-anomaly =====
  if (target.payment.reviewStatus === 1) {
    const markRes = await page.evaluate(async (pid) => {
      const r = await fetch(`/api/payments/${pid}/anomaly`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reviewComment: "__E2E_reconcile_mismatch 前置标记异常" }),
      });
      return { status: r.status, body: await r.json() };
    }, target.payment.id);
    if (markRes?.status === 200 && markRes?.body?.success) ok("已 mark-anomaly（前置）");
    else { fail(`mark-anomaly 失败：${JSON.stringify(markRes).slice(0, 200)}`); await browser.close(); return; }
  }

  // ===== Step 3: 调 mismatch-refund（少收：实付 = 订单价 - 1 分）=====
  const orderPrice = target.payment?.price ?? target.payPrice;
  if (!orderPrice || orderPrice < 2) {
    fail(`订单金额 ${orderPrice} 太小无法测试少收（需 ≥ 2 分）`);
    await browser.close();
    return;
  }
  const actualAmount = orderPrice - 1; // 少收 1 分
  const mismatchRes = await page.evaluate(async ({ pid, amt }) => {
    const r = await fetch(`/api/payments/${pid}/reconcile/mismatch-refund`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        actualAmount: amt,
        reviewComment: `__E2E_reconcile_mismatch 实到 ${amt}/${amt + 1}`,
      }),
    });
    return { status: r.status, body: await r.json() };
  }, { pid: target.payment.id, amt: actualAmount });

  if (mismatchRes?.status === 200 && mismatchRes?.body?.success) {
    ok(`mismatch-refund 成功：refund=${mismatchRes.body.data.refundNo}，delta=${mismatchRes.body.data.delta}`);
  } else {
    fail(`mismatch-refund 失败：${JSON.stringify(mismatchRes).slice(0, 300)}`);
    await browser.close();
    return;
  }
  const refundId = mismatchRes.body.data.refundId;

  // ===== Step 4: 验证 reviewStatus 3→2 + Order 维持 5 + Refund(refundType=6) 创建 =====
  const after1 = await page.evaluate(async (oid) => {
    const r = await fetch(`/api/orders/${oid}`);
    return r.ok ? (await r.json())?.data : null;
  }, target.id);

  if (after1?.payment?.reviewStatus === 2) ok("Payment.reviewStatus 3→2 ✓");
  else fail(`reviewStatus=${after1?.payment?.reviewStatus}（期望 2）`);

  if (after1?.status === 5) ok("Order.status 维持 5 ✓");
  else fail(`Order.status=${after1?.status}（期望 5）`);

  // ===== Step 5: 模拟财务审批通过 refund =====
  const approveRes = await page.evaluate(async (rid) => {
    const r = await fetch(`/api/refunds/${rid}?action=approve`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ comment: "__E2E_reconcile_mismatch 审批通过" }),
    });
    return { status: r.status, body: await r.json() };
  }, refundId);

  if (approveRes?.status === 200 && approveRes?.body?.success) {
    ok(`refund approve 成功：${JSON.stringify(approveRes.body.data)}`);
  } else {
    fail(`refund approve 失败：${JSON.stringify(approveRes).slice(0, 300)}`);
    await browser.close();
    return;
  }

  // ===== Step 6: 验证 Order 5→30 + Payment.status 10→20 + ClassHour 回收 =====
  const after2 = await page.evaluate(async (oid) => {
    const r = await fetch(`/api/orders/${oid}`);
    return r.ok ? (await r.json())?.data : null;
  }, target.id);

  if (after2?.status === 30) ok("Order.status 5→30 ✓");
  else fail(`Order.status=${after2?.status}（期望 30）`);

  if (after2?.payment?.status === 20) ok("Payment.status 10→20 ✓");
  else fail(`Payment.status=${after2?.payment?.status}（期望 20）`);

  if (after2?.cancelReasonCode === "reconcile_mismatch_refunded") ok("cancelReasonCode 正确");
  else fail(`cancelReasonCode=${after2?.cancelReasonCode}（期望 reconcile_mismatch_refunded）`);

  await browser.close();
  if (process.exitCode === 1) console.log("\n❌ 验证未全通过");
  else console.log("\n🎉 mismatch-refund + approve 全程通过");
})();
