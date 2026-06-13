#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// Playwright + Prisma prep 验证（dev）：对账异常「重新对账通过」端到端
// 流程：找一个 dev 上 status=5+reviewStatus=1 的订单（任意 payMethod）
//      → docker exec Prisma prep：改成 wechat + status=10 + reviewStatus=3（模拟对账异常）
//      → 调 /api/payments/[id]/reconcile/reapprove
//      → 验证 Payment.reviewStatus 3→2 + Order.status 5→10
// __E2E_reconcile_reapprove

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
  if (!target || target.error) { fail(`未找到测试订单：${target?.error}`); await browser.close(); return; }
  note(`目标订单 ${target.no}（${target.id}），Payment ${target.payment.id}`);

  // Prisma prep
  const { execSync } = await import("node:child_process");
  const prepScript = `
    const { PrismaClient } = require('@prisma/client');
    const p = new PrismaClient({ datasourceUrl: process.env.DIRECT_URL ?? process.env.DATABASE_URL });
    (async () => {
      await p.payment.update({
        where: { id: '${target.payment.id}' },
        data: { payMethod: 'wechat', status: 10, reviewStatus: 3,
                reviewComment: '__E2E_reconcile_reapprove 前置',
                reviewTime: new Date(),
                channelOrderNo: 'MOCK_REAP_' + Date.now() },
      });
      console.log('PREPARED');
      await p.\\$disconnect();
    })();`;
  const prepOut = execSync(`docker exec app-claude node -e "${prepScript.replace(/"/g, '\\"').replace(/\n/g, ' ')}"`, { encoding: "utf8" });
  if (prepOut.includes("PREPARED")) ok("Prisma 已 prep Payment: wechat + status=10 + reviewStatus=3");
  else { fail(`Prisma prep 失败：${prepOut}`); await browser.close(); return; }

  // 调 reapprove
  const res = await page.evaluate(async ({ pid }) => {
    const r = await fetch(`/api/payments/${pid}/reconcile/reapprove`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reviewComment: "__E2E_reconcile_reapprove 商户后台已确认到账" }),
    });
    return { status: r.status, body: await r.json() };
  }, { pid: target.payment.id });

  if (res?.status === 200 && res?.body?.success) ok(`reapprove 成功：${JSON.stringify(res.body.data)}`);
  else { fail(`reapprove 失败：${JSON.stringify(res).slice(0, 300)}`); await browser.close(); return; }

  // 验证
  const after = await page.evaluate(async ({ oid }) => {
    const r = await fetch(`/api/orders/${oid}`);
    return r.ok ? (await r.json())?.data : null;
  }, { oid: target.id });

  if (after?.status === 10) ok("Order.status 5→10 ✓");
  else fail(`Order.status=${after?.status}（期望 10）`);

  if (after?.payment?.reviewStatus === 2) ok("Payment.reviewStatus 3→2 ✓");
  else fail(`Payment.reviewStatus=${after?.payment?.reviewStatus}（期望 2）`);

  if (after?.payment?.status === 10) ok("Payment.status 维持 10（已收款）✓");
  else fail(`Payment.status=${after?.payment?.status}（期望 10）`);

  await browser.close();
  if (process.exitCode === 1) console.log("\n❌ 验证未全通过");
  else console.log("\n🎉 reapprove 全程通过");
})();
