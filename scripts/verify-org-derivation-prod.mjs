#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// M1.1 验证（prod）：Extension 部署后的回归 + 数据完整性确认
//
//   阶段 1: 验证 dev-only 守卫工作（prod 应 403）
//   阶段 2: 跑 M0 backfill prod 脚本（再次 dry-run + execute）
//           二次 dry-run beforeCounts 应全 0 = M0 状态保持
//           execute updatedCounts 应全 0 = extension 部署后没引入新 NULL
//   阶段 3: 业务路径自然验证（被动观察）— 不在脚本中做，留待用户日常运营
//
// 跑法：node scripts/verify-org-derivation-prod.mjs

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
  const sshCmd = `ssh -p ${VPS_PORT} ${VPS_USER}@${VPS_HOST} ${JSON.stringify(dockerCmd)}`;
  return execSync(sshCmd, { encoding: "utf8" }).trim();
}

const TABLES = [
  "campuses", "leads", "visits", "students", "orders",
  "payments", "refunds", "agreements", "classes",
  "class_hours", "schedules", "attendances", "homeworks",
];

(async () => {
  // ===== 阶段 1: dev-only 守卫 =====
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

  const devEndpointRes = await page.evaluate(async () => {
    const r = await fetch("/api/admin/dev-test-org-derivation", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    });
    return { status: r.status, json: await r.json() };
  });
  if (devEndpointRes.status !== 403 || devEndpointRes.json?.error?.code !== "FORBIDDEN") {
    fail(`dev-only 端点在 prod 应 403，实际 ${devEndpointRes.status} ${JSON.stringify(devEndpointRes.json)}`);
  } else {
    ok(`dev-only 端点在 prod 被守卫拒绝（${devEndpointRes.json?.error?.message ?? ""}）`);
  }

  // ===== 阶段 2: M0 状态保持 + extension 部署后无新 NULL =====
  const dryRun = await page.evaluate(async () => {
    const r = await fetch("/api/admin/backfill-organization-layer", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ dryRun: true }),
    });
    return { status: r.status, json: await r.json() };
  });
  if (dryRun.status !== 200 || !dryRun.json?.success) {
    fail(`backfill dry-run 失败：${JSON.stringify(dryRun)}`);
    await browser.close();
    return;
  }
  const before = dryRun.json.data.beforeCounts;
  let allZeroDry = true;
  for (const t of TABLES) {
    const k = t === "class_hours" ? "classHours" : t;
    if (before[k] !== 0) {
      fail(`backfill dry-run 显示 ${t} 仍有 ${before[k]} 行 NULL（M0 已清零，extension 应保持 0；若非 0 说明 extension 漏 cover）`);
      allZeroDry = false;
    }
  }
  if (allZeroDry) ok("backfill dry-run beforeCounts 13 表全 0（M0 状态保持，extension 部署期间未引入新 NULL）");

  const execute = await page.evaluate(async () => {
    const r = await fetch("/api/admin/backfill-organization-layer", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ dryRun: false }),
    });
    return { status: r.status, json: await r.json() };
  });
  if (execute.status !== 200 || !execute.json?.success) {
    fail(`backfill execute 失败：${JSON.stringify(execute)}`);
    await browser.close();
    return;
  }
  const updated = execute.json.data.updatedCounts;
  let allZeroExec = true;
  for (const t of TABLES) {
    const k = t === "class_hours" ? "classHours" : t;
    if (updated[k] !== 0) {
      fail(`backfill execute 更新了 ${t} ${updated[k]} 行（应 0；如非 0 说明 extension 漏掉了某些路径）`);
      allZeroExec = false;
    }
  }
  if (allZeroExec) ok("backfill execute updatedCounts 13 表全 0（extension 100% 覆盖 prod 业务路径）");

  // ===== 阶段 3: 数据一致性最终扫描 =====
  const unions = [
    ...TABLES.map((t) => `SELECT '${t}' AS k, count(*) AS v FROM "${t}" WHERE "organizationId" IS NULL`),
    `SELECT 'orders_inconsistent' AS k, count(*) AS v FROM orders o JOIN campuses c ON o."campusId" = c.id WHERE o."organizationId" != c."organizationId"`,
    `SELECT 'hq_count' AS k, count(*) AS v FROM organizations WHERE code = 'HQ'`,
  ].join(" UNION ALL ");
  const out = {};
  for (const line of psqlRemote(unions).split("\n")) {
    const [k, v] = line.split("|");
    if (k) out[k.trim()] = parseInt(v, 10);
  }
  let dbClean = true;
  for (const t of TABLES) {
    if (out[t] !== 0) { fail(`SQL 扫描 ${t} 仍有 ${out[t]} 行 NULL`); dbClean = false; }
  }
  if (dbClean) ok("SQL 二次扫描 13 表 NULL 全 0");
  if (out.orders_inconsistent !== 0) fail(`orders 与 campus 不一致：${out.orders_inconsistent} 行`); else ok("orders 与 campus 一致性持续保持");
  if (out.hq_count !== 1) fail(`HQ Organization 应 1 条，实际 ${out.hq_count}`); else ok("HQ Organization 单例持续保持");

  await browser.close();
  if (process.exitCode === 1) {
    console.log("\n❌ 存在失败项，详见上方 ❌ 行");
  } else {
    console.log("\n🎉 prod 全部断言通过");
  }
})();
