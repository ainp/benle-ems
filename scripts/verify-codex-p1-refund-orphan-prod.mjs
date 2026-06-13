#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// Codex review P1 修复验证（prod）：refund 孤儿 backfill 兜底 HQ
//
// 流程同 dev 版，psql 走 ssh + docker exec。
// 注入一行临时 refund（孤儿态）→ 调用 backfill execute → 断言 HQ 兜底生效 → 硬删除清理
//
// 跑法：node scripts/verify-codex-p1-refund-orphan-prod.mjs

import { chromium } from "playwright";
import { execSync } from "node:child_process";

const BASE = process.env.BASE ?? "https://ems.ben-le.cn";
const ADMIN_USER = process.env.ADMIN_USER ?? "admin";
const ADMIN_PASS = adminPass();
const VPS_HOST = process.env.VPS_HOST ?? "ems.ben-le.cn";
const VPS_USER = process.env.VPS_USER ?? "deploy";
const VPS_PORT = process.env.VPS_PORT ?? "22";
const PG_USER = process.env.PG_USER ?? "ems_prod";
const PG_DB = process.env.PG_DB ?? "ems";

const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };
const note = (m) => console.log(`ℹ️  ${m}`);

function psqlRemote(sql) {
  const dockerCmd = `docker exec postgres-claude psql -U ${PG_USER} -d ${PG_DB} -t -A -c ${JSON.stringify(sql)}`;
  return execSync(`ssh -p ${VPS_PORT} ${VPS_USER}@${VPS_HOST} ${JSON.stringify(dockerCmd)}`, { encoding: "utf8" }).trim();
}

const testNo = `__T_P1_ORPHAN_${Date.now()}`;
let injected = false;

async function cleanup() {
  if (injected) {
    try {
      psqlRemote(`DELETE FROM refunds WHERE no = '${testNo}'`);
      note(`cleanup: 已删除测试 refund ${testNo}`);
    } catch (e) {
      console.error("[cleanup]", e.message);
    }
  }
}

(async () => {
  try {
    const hqId = psqlRemote(`SELECT id FROM organizations WHERE code = 'HQ'`);
    if (!hqId) { fail("HQ Organization 不存在"); return; }
    note(`HQ.id = ${hqId}`);

    const testId = `__t_refund_${Date.now()}`;
    psqlRemote(`INSERT INTO refunds(id, no, "refundPrice", "createdAt", "updatedAt") VALUES('${testId}', '${testNo}', 0, NOW(), NOW())`);
    injected = true;
    const inserted = psqlRemote(`SELECT (CASE WHEN "campusId" IS NULL THEN 'c0' ELSE 'c1' END) || (CASE WHEN "paymentId" IS NULL THEN 'p0' ELSE 'p1' END) || (CASE WHEN "organizationId" IS NULL THEN 'o0' ELSE 'o1' END) FROM refunds WHERE no = '${testNo}'`);
    if (inserted !== "c0p0o0") { fail(`注入的 refund 不是孤儿态：实际 ${inserted}`); return; }
    ok(`注入孤儿 refund：no=${testNo} campusId=NULL paymentId=NULL organizationId=NULL`);

    const baselineNull = parseInt(psqlRemote(`SELECT count(*) FROM refunds WHERE "organizationId" IS NULL`), 10);
    note(`refunds NULL baseline = ${baselineNull}`);
    if (baselineNull < 1) { fail(`baseline 应 ≥ 1，实际 ${baselineNull}`); return; }

    const browser = await chromium.launch({ headless: true });
    const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 }, ignoreHTTPSErrors: true });
    const page = await ctx.newPage();
    await page.goto(`${BASE}/login`);
    await page.fill('input[name="username"], input[type="text"]', ADMIN_USER);
    await page.fill('input[type="password"]', ADMIN_PASS);
    await page.click('button[type="submit"]');
    await page.waitForURL((u) => !u.toString().includes("/login"), { timeout: 15000 }).catch(() => {});
    await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
    const meCheck = await page.evaluate(async () => {
      const r = await fetch("/api/orders?status=5&page=1&pageSize=1");
      return { status: r.status };
    });
    if (meCheck.status !== 200) { fail(`session 未就绪：${JSON.stringify(meCheck)}`); await browser.close(); return; }
    ok("登录 admin（session ok）");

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

    const afterNull = parseInt(psqlRemote(`SELECT count(*) FROM refunds WHERE "organizationId" IS NULL`), 10);
    if (afterNull !== 0) {
      fail(`回填后 refunds NULL 应 0，实际 ${afterNull}`);
    } else {
      ok("回填后 refunds NULL = 0（HQ 兜底生效）");
    }

    const orgIdAfter = psqlRemote(`SELECT "organizationId" FROM refunds WHERE no = '${testNo}'`);
    if (orgIdAfter !== hqId) {
      fail(`注入孤儿应被打 HQ 标签，实际 organizationId = ${orgIdAfter}`);
    } else {
      ok(`注入孤儿 organizationId = HQ.id（${hqId}）`);
    }

    await browser.close();

    if (process.exitCode === 1) console.log("\n❌ 存在失败项");
    else console.log("\n🎉 P1 prod 全部断言通过");
  } finally {
    await cleanup();
  }
})();
