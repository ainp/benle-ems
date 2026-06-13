#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// Playwright 验证（prod）：offline 对账异常三出口闭环（v3.6）—— round-trip 模式
//
// 测试逻辑：
//   1. 找一个 status=5+reviewStatus=1 的 offline 单（待对账）
//   2. 调 /api/payments/[id]/anomaly 标异常 → reviewStatus 1→3 + status 维持 5 + Order 维持 5
//   3. 立即调 /api/payments/[id]/reconcile/reapprove 复位 → reviewStatus 3→2 + Payment.status 5→10 + Order 5→10
//   4. 复位后订单进「已对账」终态，相当于走完正常对账流程（无破坏性副作用）
//
// 不涉及 mismatch-refund / close-lost 路径（这俩会真的退款/丢账，不能在 prod 上 round-trip）。
// 那两条路径靠 dev 4/4 全绿 + 代码同包部署 + 入口架构不变保障。
//
// __E2E_offline_reconcile_prod

import { chromium } from "playwright";

const BASE = process.env.BASE ?? "https://ems.ben-le.cn";
const ADMIN_USER = "admin";
const ADMIN_PASS = adminPass();

const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };
const note = (m) => console.log(`ℹ️  ${m}`);
const section = (m) => console.log(`\n========== ${m} ==========`);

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
  await page.goto(`${BASE}/finance`);
  await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
  const sessionOk = await page.evaluate(async () => {
    const r = await fetch(`/api/orders?status=5&page=1&pageSize=1`);
    return { status: r.status };
  });
  if (sessionOk.status !== 200) { fail(`session 未就绪：${JSON.stringify(sessionOk)}`); await browser.close(); return; }
  ok(`登录 ${ADMIN_USER}（session ok）`);

  // 找一个 status=5+reviewStatus=1+offline 的目标单
  const target = await page.evaluate(async () => {
    const r = await fetch(`/api/orders?status=5&page=1&pageSize=100`);
    if (!r.ok) return { error: `list ${r.status}` };
    const j = await r.json();
    const candidate = j?.data?.find((o) =>
      o.payment &&
      o.payment.payMethod === "offline" &&
      o.payment.reviewStatus === 1 &&
      o.payment.status === 5,
    );
    if (!candidate) return { error: "no offline+reviewStatus=1+status=5 candidate among status=5 list" };
    const detail = await fetch(`/api/orders/${candidate.id}`);
    return detail.ok ? (await detail.json())?.data : { error: `detail ${detail.status}` };
  });
  if (!target || target.error) { fail(`找不到候选订单：${target?.error}`); await browser.close(); return; }
  note(`目标订单 ${target.no} (${target.id})，Payment ${target.payment.id}，¥${(target.payment.price / 100).toFixed(2)}`);

  // ========== 路径 1：anomaly 入口 ==========
  section("路径 1：offline anomaly 入口");
  const r1 = await page.evaluate(async ({ pid }) => {
    const r = await fetch(`/api/payments/${pid}/anomaly`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reviewComment: "__E2E_offline_reconcile_prod 第 1 步：标异常（自动化 round-trip 验证）" }),
    });
    return { status: r.status, body: await r.json() };
  }, { pid: target.payment.id });
  if (r1?.status === 200 && r1?.body?.success) ok(`anomaly API 通过`);
  else { fail(`anomaly 失败：${JSON.stringify(r1).slice(0, 400)}`); await browser.close(); return; }

  const after1 = await page.evaluate(async ({ oid }) => {
    const r = await fetch(`/api/orders/${oid}`);
    return r.ok ? (await r.json())?.data : null;
  }, { oid: target.id });
  if (after1?.payment?.reviewStatus === 3) ok("Payment.reviewStatus 1→3 ✓");
  else fail(`Payment.reviewStatus=${after1?.payment?.reviewStatus}（期望 3）`);
  if (after1?.payment?.status === 5) ok("Payment.status 维持 5 ✓");
  else fail(`Payment.status=${after1?.payment?.status}（期望 5）`);
  if (after1?.status === 5) ok("Order.status 维持 5 ✓");
  else fail(`Order.status=${after1?.status}（期望 5）`);

  // ========== 路径 2：reapprove 复位 ==========
  section("路径 2：offline 重新对账通过（复位）");
  const r2 = await page.evaluate(async ({ pid }) => {
    const r = await fetch(`/api/payments/${pid}/reconcile/reapprove`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reviewComment: "__E2E_offline_reconcile_prod 第 2 步：商户已确认到账，复位至已对账" }),
    });
    return { status: r.status, body: await r.json() };
  }, { pid: target.payment.id });
  if (r2?.status === 200 && r2?.body?.success) ok(`reapprove 成功`);
  else { fail(`reapprove 失败：${JSON.stringify(r2).slice(0, 400)}`); await browser.close(); return; }

  const after2 = await page.evaluate(async ({ oid }) => {
    const r = await fetch(`/api/orders/${oid}`);
    return r.ok ? (await r.json())?.data : null;
  }, { oid: target.id });
  if (after2?.payment?.reviewStatus === 2) ok("Payment.reviewStatus 3→2 ✓");
  else fail(`Payment.reviewStatus=${after2?.payment?.reviewStatus}（期望 2）`);
  if (after2?.payment?.status === 10) ok("Payment.status 5→10 ✓");
  else fail(`Payment.status=${after2?.payment?.status}（期望 10）`);
  if (after2?.status === 10) ok("Order.status 5→10 ✓");
  else fail(`Order.status=${after2?.status}（期望 10）`);

  await browser.close();
  if (process.exitCode === 1) console.log("\n❌ prod 验证未全通过");
  else console.log(`\n🎉 prod round-trip 通过 — ${target.no} 已 5→10（正常对账完成）`);
})();
