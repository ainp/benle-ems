#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
/**
 * v3.7.1 prod 存量修复：批量激活 pending PeriodTransfer（按 upgradeOrderId 分组）
 *
 * 走 admin API 路径（Playwright 登录 admin → 调 /api/admin/repair-pending-transfers）：
 *  - GET 列候选（DRY_RUN）
 *  - POST 实际激活
 *
 * 用法：
 *   node scripts/repair-pending-transfers-on-pay-prod.mjs            # DRY_RUN 预览
 *   node scripts/repair-pending-transfers-on-pay-prod.mjs --apply    # 实际激活
 */

import { chromium } from "playwright";

const BASE = process.env.PROD_BASE ?? "https://ems.ben-le.cn";
const ADMIN_USER = "admin";
const ADMIN_PASS = adminPass();
const APPLY = process.argv.includes("--apply");

const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };
const note = (m) => console.log(`ℹ️  ${m}`);

(async () => {
  console.log(`=== ${APPLY ? "APPLY" : "DRY_RUN"} 模式 — 修复 prod pending PeriodTransfer ===\n`);
  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const page = await ctx.newPage();

  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"], input[type="text"]', ADMIN_USER);
  await page.fill('input[type="password"]', ADMIN_PASS);
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/$|dashboard/, { timeout: 15000 }).catch(() => {});
  await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
  ok(`登录 prod ${ADMIN_USER}`);

  // 第一步：DRY_RUN 扫候选
  const scan = await page.evaluate(async () => {
    const r = await fetch("/api/admin/repair-pending-transfers");
    return { status: r.status, body: await r.json() };
  });
  if (scan.status !== 200 || !scan.body?.success) {
    fail(`scan 失败：${JSON.stringify(scan).slice(0, 400)}`);
    await browser.close();
    return;
  }
  const candidates = scan.body.data.transfers ?? [];
  if (candidates.length === 0) {
    ok("无 pending PeriodTransfer 需要激活，所有补差订单转期已正常生效");
    await browser.close();
    return;
  }

  note(`扫到 ${candidates.length} 条 pending transfer 待激活：`);
  for (const t of candidates) {
    console.log(`  • PeriodTransfer ${t.id}`);
    console.log(`    splitMode=${t.splitMode} kind=${t.transferKind} consumedHoursAtSplit=${t.consumedHoursAtSplit ?? "N/A"} priceDelta=¥${(t.priceDeltaCents ?? 0) / 100}`);
    console.log(`    主订单 ${t.mainOrder?.no} 期 #${t.fromPeriod?.seqNo} ${t.fromPeriod?.season}${t.fromPeriod?.seasonYear} (${t.fromPeriod?.consumedHours}/${t.fromPeriod?.periodHours} 节)`);
    console.log(`    补差订单 ${t.upgradeOrder?.no} status=${t.upgradeOrder?.status} ¥${(t.upgradeOrder?.payPrice ?? 0) / 100}`);
  }

  if (!APPLY) {
    note(`\nDRY_RUN 模式：未实际修改数据。`);
    note(`再次运行加 --apply 执行激活：node scripts/repair-pending-transfers-on-pay-prod.mjs --apply`);
    await browser.close();
    return;
  }

  // 第二步：APPLY 调用 admin POST
  console.log(`\n=== APPLY 模式：开始激活 ===`);
  const apply = await page.evaluate(async () => {
    const r = await fetch("/api/admin/repair-pending-transfers", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    return { status: r.status, body: await r.json() };
  });
  if (apply.status !== 200 || !apply.body?.success) {
    fail(`APPLY 失败：${JSON.stringify(apply).slice(0, 500)}`);
    await browser.close();
    return;
  }
  const result = apply.body.data;
  ok(`激活成功：${result.activated} 单 / 失败 ${result.failed}`);
  for (const r of result.results ?? []) {
    if (r.ok) console.log(`  • ${r.orderId} → activated=${r.activated} pdfCount=${r.pdfCount}`);
    else console.log(`  ❌ ${r.orderId} → ${r.error}`);
  }

  await browser.close();
})();
