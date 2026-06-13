#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// Codex review P1 修复验证（dev）：refund 孤儿 backfill 兜底 HQ
//
//   1. 注入孤儿 refund（campusId=NULL, paymentId=NULL, organizationId=NULL）
//      用 raw SQL 绕过 Extension（Extension 写入会自动 HQ 兜底，无法模拟"已存在的孤儿"）
//   2. baseline：refunds NULL count 应 +1
//   3. dry-run：beforeCounts.refunds 应 = baseline
//   4. execute：updatedCounts.refunds 应 = baseline；console 应出现孤儿告警
//   5. 二次扫描：refunds NULL = 0；孤儿 refund 的 organizationId = HQ.id
//   6. cleanup：删除测试 refund
//
// 跑法：node scripts/verify-codex-p1-refund-orphan-dev.mjs

import { chromium } from "playwright";
import { execSync } from "node:child_process";

const BASE = process.env.BASE ?? "http://localhost:20300";
const ADMIN_USER = "admin";
const ADMIN_PASS = adminPass();

const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };
const note = (m) => console.log(`ℹ️  ${m}`);

function psql(sql) {
  return execSync(`docker exec postgres-claude psql -U ems -d ems -t -A -c ${JSON.stringify(sql)}`, { encoding: "utf8" }).trim();
}

const testNo = `__T_P1_ORPHAN_${Date.now()}`;
let injected = false;

async function cleanup() {
  if (injected) {
    try {
      psql(`DELETE FROM refunds WHERE no = '${testNo}'`);
      note(`cleanup: 已删除测试 refund ${testNo}`);
    } catch (e) {
      console.error("[cleanup]", e.message);
    }
  }
}

(async () => {
  try {
    // ===== 1. 准备 HQ.id =====
    const hqId = psql(`SELECT id FROM organizations WHERE code = 'HQ'`);
    if (!hqId) { fail("HQ Organization 不存在（先跑 M0 backfill）"); return; }
    note(`HQ.id = ${hqId}`);

    // ===== 2. 注入孤儿 refund（raw SQL 绕过 Extension）=====
    const testId = `__t_refund_${Date.now()}`;
    psql(`INSERT INTO refunds(id, no, "refundPrice", "createdAt", "updatedAt") VALUES('${testId}', '${testNo}', 0, NOW(), NOW())`);
    injected = true;
    const inserted = psql(`SELECT (CASE WHEN "campusId" IS NULL THEN 'c0' ELSE 'c1' END) || (CASE WHEN "paymentId" IS NULL THEN 'p0' ELSE 'p1' END) || (CASE WHEN "organizationId" IS NULL THEN 'o0' ELSE 'o1' END) FROM refunds WHERE no = '${testNo}'`);
    if (inserted !== "c0p0o0") { fail(`注入的 refund 不是孤儿态：实际 ${inserted}`); return; }
    ok(`注入孤儿 refund：no=${testNo} campusId=NULL paymentId=NULL organizationId=NULL`);

    // ===== 3. baseline =====
    const baselineNull = parseInt(psql(`SELECT count(*) FROM refunds WHERE "organizationId" IS NULL`), 10);
    note(`refunds NULL baseline = ${baselineNull}`);
    if (baselineNull < 1) { fail(`baseline 应 ≥ 1，实际 ${baselineNull}`); return; }

    // ===== 4. 登录 admin =====
    const browser = await chromium.launch({ headless: true });
    const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
    const page = await ctx.newPage();
    await page.goto(`${BASE}/login`);
    await page.fill('input[name="username"], input[type="text"]', ADMIN_USER);
    await page.fill('input[type="password"]', ADMIN_PASS);
    await page.click('button[type="submit"]');
    await page.waitForURL(/\/$|dashboard|home/, { timeout: 15000 }).catch(() => {});
    await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
    const meCheck = await page.evaluate(async () => {
      const r = await fetch("/api/orders?status=5&page=1&pageSize=1");
      return { status: r.status };
    });
    if (meCheck.status !== 200) { fail(`session 未就绪：${JSON.stringify(meCheck)}`); await browser.close(); return; }
    ok("登录 admin（session ok）");

    // ===== 5. dry-run =====
    const dryRun = await page.evaluate(async () => {
      const r = await fetch("/api/admin/backfill-organization-layer", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ dryRun: true }),
      });
      return { status: r.status, json: await r.json() };
    });
    if (dryRun.json?.data?.beforeCounts?.refunds !== baselineNull) {
      fail(`dry-run beforeCounts.refunds 应 = ${baselineNull}，实际 ${dryRun.json?.data?.beforeCounts?.refunds}`);
    } else {
      ok(`dry-run beforeCounts.refunds = ${baselineNull}（含注入孤儿）`);
    }

    // ===== 6. execute =====
    const execute = await page.evaluate(async () => {
      const r = await fetch("/api/admin/backfill-organization-layer", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ dryRun: false }),
      });
      return { status: r.status, json: await r.json() };
    });
    if (execute.json?.data?.updatedCounts?.refunds !== baselineNull) {
      fail(`execute updatedCounts.refunds 应 = ${baselineNull}，实际 ${execute.json?.data?.updatedCounts?.refunds}`);
    } else {
      ok(`execute updatedCounts.refunds = ${baselineNull}（含孤儿 HQ 兜底）`);
    }

    // ===== 7. 二次扫描 =====
    const afterNull = parseInt(psql(`SELECT count(*) FROM refunds WHERE "organizationId" IS NULL`), 10);
    if (afterNull !== 0) {
      fail(`回填后 refunds NULL 应 0，实际 ${afterNull}（HQ 兜底未生效）`);
    } else {
      ok("回填后 refunds NULL = 0（HQ 兜底生效）");
    }

    const orgIdAfter = psql(`SELECT "organizationId" FROM refunds WHERE no = '${testNo}'`);
    if (orgIdAfter !== hqId) {
      fail(`注入孤儿应被打 HQ 标签，实际 organizationId = ${orgIdAfter} (HQ.id = ${hqId})`);
    } else {
      ok(`注入孤儿 organizationId = HQ.id（${hqId}）`);
    }

    await browser.close();

    if (process.exitCode === 1) console.log("\n❌ 存在失败项");
    else console.log("\n🎉 P1 dev 全部断言通过");
  } finally {
    await cleanup();
  }
})();
