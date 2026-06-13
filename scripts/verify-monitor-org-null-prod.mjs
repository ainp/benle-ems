#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// M1.2 B 路径验证（prod）：monitor-organization-null cron 端到端
//
//   1. 登录 admin
//   2. POST /api/admin/jobs/monitor-organization-null { action: "run" } 手动触发
//   3. ssh psql 看 Notification 是否生成（NULL 全 0 时不应生成；如生成说明 prod 真有 NULL 残留）
//   4. UPDATE 1 行 leads 制造 NULL → 再触发 → 验证告警 → 立即回填恢复

import { chromium } from "playwright";
import { execSync } from "node:child_process";

const BASE = process.env.BASE ?? "https://ems.ben-le.cn";
const ADMIN_PASS = adminPass();
const VPS_HOST = process.env.VPS_HOST ?? "ems.ben-le.cn";
const VPS_USER = process.env.VPS_USER ?? "deploy";
const VPS_PORT = process.env.VPS_PORT ?? "22";
const PG_USER = process.env.PG_USER ?? "ems_prod";
const PG_DB = process.env.PG_DB ?? "ems";

const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };

function psqlRemote(sql) {
  const dockerCmd = `docker exec postgres-claude psql -U ${PG_USER} -d ${PG_DB} -t -A -c ${JSON.stringify(sql)}`;
  return execSync(`ssh -p ${VPS_PORT} ${VPS_USER}@${VPS_HOST} ${JSON.stringify(dockerCmd)}`, { encoding: "utf8" }).trim();
}

(async () => {
  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ ignoreHTTPSErrors: true });
  const page = await ctx.newPage();
  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"], input[type="text"]', "admin");
  await page.fill('input[type="password"]', ADMIN_PASS);
  await page.click('button[type="submit"]');
  await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
  const meCheck = await page.evaluate(async () => (await fetch("/api/orders?status=5&page=1&pageSize=1")).status);
  if (meCheck !== 200) { fail("session 未就绪"); await browser.close(); return; }
  ok("登录 admin");

  // ===== 阶段 1: NULL 全 0 时触发 monitor 不应生成告警 =====
  const initialNotifs = parseInt(psqlRemote("SELECT count(*) FROM notifications WHERE type='org_null_alert'"), 10);
  const r1 = await page.evaluate(async () => {
    const x = await fetch("/api/admin/jobs/monitor-organization-null", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "run" }),
    });
    return { status: x.status, json: await x.json() };
  });
  if (r1.status !== 200 || !r1.json?.success) { fail(`触发失败: ${JSON.stringify(r1)}`); await browser.close(); return; }
  ok(`monitor 手动触发成功（jobId=${r1.json.data.jobId}）`);
  await new Promise((s) => setTimeout(s, 4000));
  const afterClean = parseInt(psqlRemote("SELECT count(*) FROM notifications WHERE type='org_null_alert'"), 10);
  if (afterClean !== initialNotifs) {
    fail(`NULL 全 0 时不应生成告警，但 notifications 从 ${initialNotifs} 增到 ${afterClean}（说明 prod 存在 NULL 残留，需立即查）`);
  } else {
    ok("NULL 全 0 状态下未生成告警（正确行为）");
  }

  // ===== 阶段 2: 制造 1 行 NULL → 再触发 → 验证告警 → 立即回填 =====
  const leadId = psqlRemote("SELECT id FROM leads WHERE \"organizationId\" IS NOT NULL LIMIT 1");
  if (!leadId) { fail("找不到 lead"); await browser.close(); return; }
  psqlRemote(`UPDATE leads SET "organizationId" = NULL WHERE id = '${leadId}'`);
  ok(`已制造 1 行 leads NULL（id=${leadId}）`);

  const r2 = await page.evaluate(async () => {
    const x = await fetch("/api/admin/jobs/monitor-organization-null", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "run" }),
    });
    return { status: x.status, json: await x.json() };
  });
  if (r2.status !== 200 || !r2.json?.success) { fail(`触发失败: ${JSON.stringify(r2)}`); }
  else ok(`再次触发 monitor（jobId=${r2.json.data.jobId}）`);
  await new Promise((s) => setTimeout(s, 4000));

  const newNotifs = parseInt(psqlRemote("SELECT count(*) FROM notifications WHERE type='org_null_alert' AND \"createdAt\" > NOW() - INTERVAL '2 minutes'"), 10);
  if (newNotifs === 0) {
    fail("制造 NULL 后未生成 org_null_alert（monitor 未生效）");
  } else {
    ok(`监控告警生成 ${newNotifs} 条 Notification（应 = super_admin user 数）`);
  }
  const offendersJson = psqlRemote("SELECT body::text FROM notifications WHERE type='org_null_alert' ORDER BY \"createdAt\" DESC LIMIT 1");
  if (!offendersJson.includes("leads")) {
    fail(`offenders 不含 leads：${offendersJson.slice(0, 200)}`);
  } else {
    ok(`offenders 字段精准定位 leads`);
  }

  // ===== 阶段 3: 清理 — 回填 + 删测试 notifications =====
  psqlRemote(`UPDATE leads l SET "organizationId" = c."organizationId" FROM campuses c WHERE l."campusId" = c.id AND l."organizationId" IS NULL`);
  psqlRemote(`DELETE FROM notifications WHERE type = 'org_null_alert' AND "createdAt" > NOW() - INTERVAL '5 minutes'`);
  ok("清理完成（leads 回填 + 测试 notifications 删除）");

  await browser.close();
  if (process.exitCode === 1) console.log("\n❌ 存在失败项");
  else console.log("\n🎉 prod 全部断言通过");
})();
