#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
/**
 * v3.7.2 prod 一次性迁移：合并 partial 新期回原期
 *
 * 通过 admin API 调用：GET 扫候选 → POST --apply 执行合并
 *
 * 用法：
 *   node scripts/migrate-partial-merge-back-prod.mjs            # DRY_RUN 预览
 *   node scripts/migrate-partial-merge-back-prod.mjs --apply    # 实际合并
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
  console.log(`=== ${APPLY ? "APPLY" : "DRY_RUN"} 模式 — 合并 partial 新期回原期 ===\n`);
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

  const scan = await page.evaluate(async () => {
    const r = await fetch("/api/admin/migrate-partial-merge-back");
    return { status: r.status, body: await r.json() };
  });
  if (scan.status !== 200 || !scan.body?.success) {
    fail(`scan 失败：${JSON.stringify(scan).slice(0, 400)}`);
    await browser.close();
    return;
  }
  const candidates = scan.body.data.candidates ?? [];
  if (candidates.length === 0) {
    ok("无 partial 新期需要合并");
    await browser.close();
    return;
  }

  note(`扫到 ${candidates.length} 条 partial 拆期需要合并：`);
  for (const c of candidates) {
    console.log(`  • Transfer ${c.transferId}`);
    console.log(`    主订单 ${c.mainOrder.no}`);
    console.log(`    原期 #${c.fromPeriod.seqNo} ${c.fromPeriod.season}${c.fromPeriod.seasonYear} ${c.fromPeriod.periodHours}节 (consumed ${c.fromPeriod.consumedHours})`);
    console.log(`    新期 #${c.newPeriod.seqNo} ${c.newPeriod.season}${c.newPeriod.seasonYear} ${c.newPeriod.periodHours}节 → 将 merge 回原期 #${c.fromPeriod.seqNo}`);
  }

  if (!APPLY) {
    note(`\nDRY_RUN：未实际修改。`);
    note(`再次运行 --apply 执行合并：node scripts/migrate-partial-merge-back-prod.mjs --apply`);
    await browser.close();
    return;
  }

  console.log(`\n=== APPLY 模式：开始合并 ===`);
  const apply = await page.evaluate(async () => {
    const r = await fetch("/api/admin/migrate-partial-merge-back", {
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
  ok(`合并完成：${result.migrated} 成功 / ${result.failed} 失败`);
  for (const r of result.results ?? []) {
    if (r.ok) console.log(`  • ${r.mainOrderNo} (transfer ${r.transferId}) ✓`);
    else console.log(`  ❌ ${r.mainOrderNo ?? r.transferId} → ${r.error}`);
  }

  await browser.close();
})();
