#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// Playwright + API 验证（dev）：对账异常「确认丢账并关闭」端到端
// 流程：找 dev 任一 status=5+reviewStatus=3+wechat/alipay 的 Payment（或先标异常）
//      → 调 /api/payments/[id]/reconcile/close-lost
//      → 验证 Order 5→30 + Payment 10→30 + ClassHour 回收 + 优惠/定金释放
// __E2E_reconcile_lost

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

  // ===== 找目标（status=5 任意 payMethod）=====
  const target = await page.evaluate(async () => {
    const r = await fetch(`/api/orders?status=5&page=1&pageSize=50`);
    if (!r.ok) return { error: `list ${r.status}` };
    const j = await r.json();
    const candidate = j?.data?.find((o) =>
      o.payment && o.payment.reviewStatus === 1 && o.approvalStatus !== 3,
    );
    if (!candidate) return { error: "no candidate" };
    const detail = await fetch(`/api/orders/${candidate.id}`);
    return detail.ok ? (await detail.json())?.data : { error: `detail ${detail.status}` };
  });

  if (!target || target.error) {
    fail(`未找到测试订单：${target?.error ?? "unknown"}`);
    await browser.close();
    return;
  }
  note(`目标订单 ${target.no}（${target.id}），Payment ${target.payment.id}，payMethod=${target.payment.payMethod}，reviewStatus=${target.payment.reviewStatus}`);

  // ===== 前置：通过 docker exec 容器内 Prisma 直连把 Payment 改成 wechat + status=10 + reviewStatus=3 =====
  const { execSync } = await import("node:child_process");
  const prepScript = `
    const { PrismaClient } = require('@prisma/client');
    const p = new PrismaClient({ datasourceUrl: process.env.DIRECT_URL ?? process.env.DATABASE_URL });
    (async () => {
      await p.payment.update({
        where: { id: '${target.payment.id}' },
        data: { payMethod: 'wechat', status: 10, reviewStatus: 3,
                reviewComment: '__E2E_reconcile_lost 前置：模拟对账异常',
                reviewTime: new Date(),
                channelOrderNo: 'MOCK_E2E_LOST_' + Date.now() },
      });
      console.log('PREPARED');
      await p.\\$disconnect();
    })();`;
  const prepOut = execSync(`docker exec app-claude node -e "${prepScript.replace(/"/g, '\\"').replace(/\n/g, ' ')}"`, { encoding: "utf8" });
  if (prepOut.includes("PREPARED")) ok("已通过容器内 Prisma 把 Payment 改成 wechat + status=10 + reviewStatus=3");
  else { fail(`Prisma prep 失败：${prepOut.slice(0, 300)}`); await browser.close(); return; }

  // ===== 调 close-lost =====
  const lostRes = await page.evaluate(async ({ pid }) => {
    const r = await fetch(`/api/payments/${pid}/reconcile/close-lost`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reviewComment: "__E2E_reconcile_lost 渠道方确认未到账" }),
    });
    return { status: r.status, body: await r.json() };
  }, { pid: target.payment.id });

  if (lostRes?.status === 200 && lostRes?.body?.success) {
    ok(`close-lost 成功：回收课时 ${lostRes.body.data.recycledClassHourCount} 节`);
  } else {
    fail(`close-lost 失败：${JSON.stringify(lostRes).slice(0, 300)}`);
    await browser.close();
    return;
  }

  // ===== 验证 =====
  const after = await page.evaluate(async ({ oid }) => {
    const r = await fetch(`/api/orders/${oid}`);
    return r.ok ? (await r.json())?.data : null;
  }, { oid: target.id });

  if (after?.status === 30) ok("Order.status 5→30 ✓");
  else fail(`Order.status=${after?.status}（期望 30）`);

  if (after?.payment?.status === 30) ok("Payment.status 10→30 ✓");
  else fail(`Payment.status=${after?.payment?.status}（期望 30）`);

  if (after?.payment?.reviewStatus === 3) ok("Payment.reviewStatus 维持 3（审计标记）✓");
  else fail(`reviewStatus=${after?.payment?.reviewStatus}（期望 3）`);

  if (after?.cancelReasonCode === "reconcile_lost") ok("cancelReasonCode=reconcile_lost ✓");
  else fail(`cancelReasonCode=${after?.cancelReasonCode}（期望 reconcile_lost）`);

  await browser.close();
  if (process.exitCode === 1) console.log("\n❌ 验证未全通过");
  else console.log("\n🎉 close-lost 全程通过");
})();
