#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
/**
 * Playwright + DB 验证：课时入账时机推迟到 status=5（lessons #135）
 *
 * 验证流程：
 *   Step 1. admin 登录拿 cookie
 *   Step 2. 调清理 API 把 status=0 存量课时全清掉
 *   Step 3. 任挑一个 status=0 订单 O，断言：classHour count = 0
 *   Step 4. 提交线下凭证 → Order.status=5
 *           断言：classHour count > 0
 *   Step 5. 财务作废凭证（reviewStatus=3）→ Order.status=0
 *           断言：classHour count = 0
 *   Step 6. 再次提交凭证 → Order.status=5
 *           断言：classHour count > 0
 *   Step 7. 财务对账通过（reviewStatus=2）→ Order.status=10
 *           断言：classHour count > 0
 *
 * 用法：node scripts/verify-classhour-timing.mjs
 */

import { chromium } from "playwright";
import { PrismaClient } from "@prisma/client";
import { config } from "dotenv";
config({ path: ".env.development.local" });

const BASE = process.env.BASE ?? "http://localhost:20300";
const ADMIN_USER = "admin";
const ADMIN_PASS = adminPass();

const prisma = new PrismaClient({ datasourceUrl: process.env.DIRECT_URL ?? process.env.DATABASE_URL });
const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };
const info = (m) => console.log(`ℹ️  ${m}`);

async function countClassHours(orderId) {
  return prisma.classHour.count({ where: { orderId } });
}

async function getOrderStatus(orderId) {
  const o = await prisma.order.findUnique({ where: { id: orderId }, select: { status: true, no: true, payPrice: true } });
  return o;
}

(async () => {
  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const page = await ctx.newPage();

  try {
    // ===== Step 1: 登录 =====
    await page.goto(`${BASE}/login`);
    await page.fill('input[name="username"], input[type="text"]', ADMIN_USER);
    await page.fill('input[type="password"]', ADMIN_PASS);
    await page.click('button[type="submit"]');
    await page.waitForURL(/\/$|dashboard|leads|orders/, { timeout: 15000 }).catch(() => {});
    await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
    ok(`登录 ${ADMIN_USER}`);

    // ===== Step 2: 清理存量 =====
    const cleanup = await page.evaluate(async () => {
      const r = await fetch(`/api/admin/cleanup-pending-order-classhours`, { method: "POST" });
      return r.ok ? r.json() : { success: false, status: r.status, text: await r.text() };
    });
    if (!cleanup?.success) {
      fail(`清理 API 失败：${JSON.stringify(cleanup).slice(0, 300)}`);
      return;
    }
    ok(`清理存量：含课时订单 ${cleanup.data.ordersWithClassHours}，清理 ${cleanup.data.cleaned}，跳过 ${cleanup.data.skipped}`);

    // ===== Step 3: 挑一个 status=0 订单 =====
    const target = await prisma.order.findFirst({
      where: { status: 0, deletedAt: null, payPrice: { gt: 0 } },
      orderBy: { createdAt: "desc" },
      select: { id: true, no: true, payPrice: true, items: { select: { courseId: true, skuId: true }, take: 1 } },
    });
    if (!target) {
      fail(`找不到 status=0 测试订单；请先在 UI 创建一个`);
      return;
    }
    info(`测试订单：${target.no} (id=${target.id}, payPrice=${target.payPrice})`);

    // 必须有 courseId+skuId 才会生成课时
    if (!target.items[0]?.courseId || !target.items[0]?.skuId) {
      fail(`订单 ${target.no} 没有课程 SKU（纯商品订单），不适合验证课时入账`);
      return;
    }

    const before = await countClassHours(target.id);
    if (before !== 0) {
      fail(`清理后订单 ${target.no} 仍有 ${before} 条课时（清理 API 异常）`);
      return;
    }
    ok(`Step 3 通过：status=0 订单 ${target.no} 课时为 0 ✓`);

    // ===== Step 4: 提交线下凭证 → status=5，课时入账 =====
    const submit1 = await page.evaluate(async (orderId) => {
      const r = await fetch(`/api/payments/offline`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          orderId,
          subChannel: "emergency_qr",
          proofImages: ["https://placeholder.example.com/proof1.jpg"],
          proofRemark: "verify-classhour-timing 自动化测试",
        }),
      });
      return r.ok ? r.json() : { success: false, status: r.status, text: await r.text() };
    }, target.id);
    if (!submit1?.success) {
      fail(`提交线下凭证失败：${JSON.stringify(submit1).slice(0, 400)}`);
      return;
    }
    const paymentId = submit1.data.id;
    ok(`提交凭证成功，paymentId=${paymentId}`);

    const orderAfterSubmit = await getOrderStatus(target.id);
    const ch1 = await countClassHours(target.id);
    if (orderAfterSubmit.status !== 5) {
      fail(`Step 4 失败：Order.status 应为 5，实际 ${orderAfterSubmit.status}`);
      return;
    }
    if (ch1 === 0) {
      fail(`Step 4 失败：status=5 但课时仍为 0（createOfflinePayment 未触发课时入账）`);
      return;
    }
    ok(`Step 4 通过：提交凭证后 status=5，课时入账 ${ch1} 条 ✓`);

    // ===== Step 5: 财务作废凭证 → status=0，课时回收 =====
    const reject = await page.evaluate(async (pid) => {
      const r = await fetch(`/api/payments/${pid}/review`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reviewStatus: 3, reviewComment: "verify-classhour-timing：测试作废" }),
      });
      return r.ok ? r.json() : { success: false, status: r.status, text: await r.text() };
    }, paymentId);
    if (!reject?.success) {
      fail(`作废凭证失败：${JSON.stringify(reject).slice(0, 400)}`);
      return;
    }
    ok(`作废凭证成功`);

    const orderAfterReject = await getOrderStatus(target.id);
    const ch2 = await countClassHours(target.id);
    if (orderAfterReject.status !== 0) {
      fail(`Step 5 失败：作废后 Order.status 应回到 0，实际 ${orderAfterReject.status}`);
      return;
    }
    if (ch2 !== 0) {
      fail(`Step 5 失败：作废后课时应回收为 0，实际 ${ch2}（reject 路径未回收课时）`);
      return;
    }
    ok(`Step 5 通过：作废凭证后 status=0，课时回收为 0 ✓`);

    // ===== Step 6: 重提凭证 → status=5，课时再入账 =====
    const submit2 = await page.evaluate(async (orderId) => {
      const r = await fetch(`/api/payments/offline`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          orderId,
          subChannel: "pos",
          proofImages: ["https://placeholder.example.com/proof2.jpg"],
          proofRemark: "verify 第二次提交",
        }),
      });
      return r.ok ? r.json() : { success: false, status: r.status, text: await r.text() };
    }, target.id);
    if (!submit2?.success) {
      fail(`第二次提交凭证失败：${JSON.stringify(submit2).slice(0, 400)}`);
      return;
    }
    const paymentId2 = submit2.data.id;
    const orderAfterResubmit = await getOrderStatus(target.id);
    const ch3 = await countClassHours(target.id);
    if (orderAfterResubmit.status !== 5 || ch3 === 0) {
      fail(`Step 6 失败：重提后 status=${orderAfterResubmit.status}, 课时=${ch3}`);
      return;
    }
    ok(`Step 6 通过：重提凭证后 status=5，课时再次入账 ${ch3} 条 ✓`);

    // ===== Step 7: 财务对账通过 → status=10，课时保留 =====
    const approve = await page.evaluate(async (pid) => {
      const r = await fetch(`/api/payments/${pid}/review`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reviewStatus: 2, reviewComment: "verify-classhour-timing：对账通过" }),
      });
      return r.ok ? r.json() : { success: false, status: r.status, text: await r.text() };
    }, paymentId2);
    if (!approve?.success) {
      fail(`对账通过失败：${JSON.stringify(approve).slice(0, 400)}`);
      return;
    }
    const orderAfterApprove = await getOrderStatus(target.id);
    const ch4 = await countClassHours(target.id);
    if (orderAfterApprove.status !== 10 || ch4 === 0) {
      fail(`Step 7 失败：对账后 status=${orderAfterApprove.status}, 课时=${ch4}`);
      return;
    }
    ok(`Step 7 通过：对账通过后 status=10，课时保持 ${ch4} 条 ✓`);

    console.log("\n🎉 全部 7 步通过 — 课时入账时机修复生效");
  } catch (e) {
    fail(`未捕获异常：${e?.message ?? e}`);
    console.error(e);
  } finally {
    await browser.close();
    await prisma.$disconnect();
  }
})();
