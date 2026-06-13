#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// Playwright + Prisma prep 验证（dev）：offline 走对账异常三出口闭环（v3.6）
//
// 4 条路径：
//   1. anomaly 入口：offline reviewStatus=1+status=5 → markReconcileAnomaly → reviewStatus 1→3（status 维持 5）
//   2. reapprove：offline reviewStatus=3+status=5 → /reconcile/reapprove → reviewStatus 3→2 + status 5→10 + Order 5→10
//   3. mismatch-refund：offline reviewStatus=3+status=5 → /reconcile/mismatch-refund → 建 Refund(type=6) → approve → Payment 5→20 + Order 5→30
//   4. close-lost：offline reviewStatus=3+status=5 → /reconcile/close-lost → Payment 5→30 + Order 5→30
//
// 标识符：__E2E_offline_reconcile

import { chromium } from "playwright";
import { execSync } from "node:child_process";

const BASE = process.env.BASE ?? "http://localhost:20300";
const ADMIN_USER = "admin";
const ADMIN_PASS = adminPass();

const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };
const note = (m) => console.log(`ℹ️  ${m}`);
const section = (m) => console.log(`\n========== ${m} ==========`);

function prismaExec(script) {
  const wrapped = `
    const { PrismaClient } = require('@prisma/client');
    const p = new PrismaClient({ datasourceUrl: process.env.DIRECT_URL ?? process.env.DATABASE_URL });
    (async () => { ${script} await p.$disconnect(); })().catch(e => { console.error(e); process.exit(1); });`;
  const b64 = Buffer.from(wrapped).toString("base64");
  return execSync(
    `docker exec app-claude node -e "eval(Buffer.from('${b64}','base64').toString())"`,
    { encoding: "utf8" },
  );
}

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
  // 显式访问一个受保护页面，确保 session cookie 已生效
  await page.goto(`${BASE}/finance`);
  await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
  const sessionOk = await page.evaluate(async () => {
    const r = await fetch(`/api/orders?status=5&page=1&pageSize=1`);
    return { status: r.status };
  });
  if (sessionOk.status !== 200) { fail(`session 未就绪：${JSON.stringify(sessionOk)}`); await browser.close(); return; }
  ok(`登录 ${ADMIN_USER}（session ok）`);

  // Prisma prep：找 4 个 status=0 + 无 Payment + approvalStatus∈{0,2} 的订单
  //   → 创建 offline Payment(status=5, reviewStatus=1) + Order 0→5
  //   → 不调 createOfflinePayment（dev 直接 prisma 写，省去课时/合同副作用，三出口测试只关注状态机）
  const prepOut = prismaExec(`
    const orders = await p.order.findMany({
      where: { status: 0, approvalStatus: { in: [0, 2] } },
      take: 4,
      select: { id: true, no: true, payPrice: true },
    });
    if (orders.length < 4) {
      console.log('NO_ENOUGH_CANDIDATES:' + orders.length);
      return;
    }
    for (const o of orders) {
      const existing = await p.payment.findUnique({ where: { orderId: o.id } });
      if (existing) {
        await p.payment.update({ where: { id: existing.id }, data: { orderId: null } });
      }
      await p.payment.create({
        data: {
          no: 'P_E2E_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8),
          orderId: o.id,
          price: o.payPrice,
          status: 5,
          payMethod: 'offline',
          subChannel: 'pos',
          proofImages: ['__E2E_offline_reconcile'],
          reviewStatus: 1,
        },
      });
      await p.order.update({ where: { id: o.id }, data: { status: 5 } });
    }
    const result = await p.order.findMany({
      where: { id: { in: orders.map(o => o.id) } },
      include: { payment: true },
    });
    console.log('PREPARED:' + JSON.stringify(result.map(o => ({
      id: o.id, no: o.no, payPrice: o.payPrice, paymentId: o.payment?.id,
    }))));
  `);
  const match = prepOut.match(/PREPARED:(\[.+?\])/);
  if (!match) { fail(`prep 失败：${prepOut.slice(0, 500)}`); await browser.close(); return; }
  const prepared = JSON.parse(match[1]);
  if (prepared.length < 4) { fail(`prep 不足 4 个：${prepared.length}`); await browser.close(); return; }
  const [c1, c2, c3, c4] = prepared.map((o) => ({ id: o.id, no: o.no, payment: { id: o.paymentId, price: o.payPrice } }));
  ok(`已 prep 4 个 offline Payment(status=5, reviewStatus=1)`);
  note(`候选 1 anomaly: ${c1.no}`);
  note(`候选 2 reapprove: ${c2.no}`);
  note(`候选 3 mismatch: ${c3.no}`);
  note(`候选 4 lost: ${c4.no}`);

  // ========== 路径 1：anomaly 入口（offline 能进 reviewStatus=3）==========
  section("路径 1：offline anomaly 入口");
  const r1 = await page.evaluate(async ({ pid }) => {
    const r = await fetch(`/api/payments/${pid}/anomaly`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reviewComment: "__E2E_offline_reconcile 测试 anomaly 入口" }),
    });
    return { status: r.status, body: await r.json() };
  }, { pid: c1.payment.id });
  if (r1?.status === 200 && r1?.body?.success) ok(`anomaly API 通过：${JSON.stringify(r1.body.data)}`);
  else { fail(`anomaly 失败：${JSON.stringify(r1).slice(0, 300)}`); await browser.close(); return; }

  const after1 = await page.evaluate(async ({ oid }) => {
    const r = await fetch(`/api/orders/${oid}`);
    return r.ok ? (await r.json())?.data : null;
  }, { oid: c1.id });
  if (after1?.payment?.reviewStatus === 3) ok("Payment.reviewStatus 1→3 ✓");
  else fail(`Payment.reviewStatus=${after1?.payment?.reviewStatus}（期望 3）`);
  if (after1?.payment?.status === 5) ok("Payment.status 维持 5 ✓");
  else fail(`Payment.status=${after1?.payment?.status}（期望 5）`);
  if (after1?.status === 5) ok("Order.status 维持 5 ✓");
  else fail(`Order.status=${after1?.status}（期望 5）`);

  // ========== 路径 2：reapprove ==========
  section("路径 2：offline 重新对账通过");
  // c2 prep 为 reviewStatus=3
  prismaExec(`
    await p.payment.update({
      where: { id: '${c2.payment.id}' },
      data: { reviewStatus: 3, reviewComment: '__E2E prep reapprove', reviewTime: new Date() },
    });
    console.log('PREP2');
  `);
  ok("c2 prep 为 reviewStatus=3");

  const r2 = await page.evaluate(async ({ pid }) => {
    const r = await fetch(`/api/payments/${pid}/reconcile/reapprove`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reviewComment: "__E2E_offline_reconcile 反悔重新对账" }),
    });
    return { status: r.status, body: await r.json() };
  }, { pid: c2.payment.id });
  if (r2?.status === 200 && r2?.body?.success) ok(`reapprove 成功`);
  else { fail(`reapprove 失败：${JSON.stringify(r2).slice(0, 300)}`); }

  const after2 = await page.evaluate(async ({ oid }) => {
    const r = await fetch(`/api/orders/${oid}`);
    return r.ok ? (await r.json())?.data : null;
  }, { oid: c2.id });
  if (after2?.payment?.reviewStatus === 2) ok("Payment.reviewStatus 3→2 ✓");
  else fail(`Payment.reviewStatus=${after2?.payment?.reviewStatus}（期望 2）`);
  if (after2?.payment?.status === 10) ok("Payment.status 5→10 ✓");
  else fail(`Payment.status=${after2?.payment?.status}（期望 10）`);
  if (after2?.status === 10) ok("Order.status 5→10 ✓");
  else fail(`Order.status=${after2?.status}（期望 10）`);

  // ========== 路径 3：mismatch-refund ==========
  section("路径 3：offline 金额不符退款");
  prismaExec(`
    await p.payment.update({
      where: { id: '${c3.payment.id}' },
      data: { reviewStatus: 3, reviewComment: '__E2E prep mismatch', reviewTime: new Date() },
    });
    console.log('PREP3');
  `);
  ok("c3 prep 为 reviewStatus=3");

  const actualAmount = Math.max(1, Math.round(c3.payment.price * 0.5));
  const r3 = await page.evaluate(async ({ pid, amount }) => {
    const r = await fetch(`/api/payments/${pid}/reconcile/mismatch-refund`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reviewComment: "__E2E_offline_reconcile 金额不符", actualAmount: amount }),
    });
    return { status: r.status, body: await r.json() };
  }, { pid: c3.payment.id, amount: actualAmount });
  if (r3?.status === 200 && r3?.body?.success) ok(`mismatch-refund 工单建成：${JSON.stringify(r3.body.data)}`);
  else { fail(`mismatch-refund 失败：${JSON.stringify(r3).slice(0, 300)}`); }

  const refundId = r3?.body?.data?.refundId;
  if (refundId) {
    // 审批通过 refundType=6
    const r3approve = await page.evaluate(async ({ rid }) => {
      const r = await fetch(`/api/refunds/${rid}?action=approve`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ approveComment: "__E2E_offline_reconcile 审批通过" }),
      });
      return { status: r.status, body: await r.json() };
    }, { rid: refundId });
    if (r3approve?.status === 200 && r3approve?.body?.success) ok(`refundType=6 审批通过：${JSON.stringify(r3approve.body.data)}`);
    else fail(`refundType=6 审批失败：${JSON.stringify(r3approve).slice(0, 300)}`);

    const after3 = await page.evaluate(async ({ oid }) => {
      const r = await fetch(`/api/orders/${oid}`);
      return r.ok ? (await r.json())?.data : null;
    }, { oid: c3.id });
    if (after3?.payment?.status === 20) ok("Payment.status 5→20 ✓");
    else fail(`Payment.status=${after3?.payment?.status}（期望 20）`);
    if (after3?.status === 30) ok("Order.status 5→30 ✓");
    else fail(`Order.status=${after3?.status}（期望 30）`);
  }

  // ========== 路径 4：close-lost ==========
  section("路径 4：offline 确认丢账");
  prismaExec(`
    await p.payment.update({
      where: { id: '${c4.payment.id}' },
      data: { reviewStatus: 3, reviewComment: '__E2E prep lost', reviewTime: new Date() },
    });
    console.log('PREP4');
  `);
  ok("c4 prep 为 reviewStatus=3");

  const r4 = await page.evaluate(async ({ pid }) => {
    const r = await fetch(`/api/payments/${pid}/reconcile/close-lost`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reviewComment: "__E2E_offline_reconcile 确认丢账" }),
    });
    return { status: r.status, body: await r.json() };
  }, { pid: c4.payment.id });
  if (r4?.status === 200 && r4?.body?.success) ok(`close-lost 成功：${JSON.stringify(r4.body.data)}`);
  else fail(`close-lost 失败：${JSON.stringify(r4).slice(0, 300)}`);

  const after4 = await page.evaluate(async ({ oid }) => {
    const r = await fetch(`/api/orders/${oid}`);
    return r.ok ? (await r.json())?.data : null;
  }, { oid: c4.id });
  if (after4?.payment?.status === 30) ok("Payment.status 5→30 ✓");
  else fail(`Payment.status=${after4?.payment?.status}（期望 30）`);
  if (after4?.status === 30) ok("Order.status 5→30 ✓");
  else fail(`Order.status=${after4?.status}（期望 30）`);

  await browser.close();
  if (process.exitCode === 1) console.log("\n❌ 验证未全通过");
  else console.log("\n🎉 offline 三出口闭环全程通过");
})();
