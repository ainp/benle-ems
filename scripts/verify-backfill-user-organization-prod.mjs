#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// M2.1 backfill 验证（prod）：super_admin → UserOrganization(HQ, hq_admin)
//
// 同 dev 版逻辑；psql 走 ssh + docker exec
//
// 跑法：node scripts/verify-backfill-user-organization-prod.mjs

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

(async () => {
  const expectedSuperAdminCount = Number(
    psqlRemote(`SELECT count(DISTINCT u.id) FROM users u INNER JOIN user_roles ur ON ur."userId" = u.id INNER JOIN roles r ON r.id = ur."roleId" WHERE r.code = 'super_admin' AND u."deletedAt" IS NULL`),
  );
  note(`prod super_admin 用户数 = ${expectedSuperAdminCount}`);

  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 }, ignoreHTTPSErrors: true });
  const page = await ctx.newPage();
  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"], input[type="text"]', ADMIN_USER);
  await page.fill('input[type="password"]', ADMIN_PASS);
  await page.click('button[type="submit"]');
  await page.waitForLoadState("networkidle", { timeout: 10000 }).catch(() => {});
  const meCheck = await page.evaluate(async () => {
    const r = await fetch("/api/orders?status=5&page=1&pageSize=1");
    return { status: r.status };
  });
  if (meCheck.status !== 200) { fail(`session 未就绪：${JSON.stringify(meCheck)}`); await browser.close(); return; }
  ok("登录 prod admin");

  // ===== Step 1: dry-run =====
  const dry1 = await page.evaluate(async () => {
    const r = await fetch("/api/admin/backfill-user-organization", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ dryRun: true }),
    });
    return { status: r.status, json: await r.json() };
  });
  if (dry1.status !== 200 || !dry1.json?.success) {
    fail(`dry-run 调用失败: ${JSON.stringify(dry1)}`);
    await browser.close();
    return;
  }
  const d1 = dry1.json.data;
  note(`prod dry-run candidateSuperAdmins=${d1.beforeCounts.candidateSuperAdmins} totalUserOrgs=${d1.beforeCounts.totalUserOrgs}`);
  ok(`Step1 hqOrgId=${d1.hqOrgId}`);

  // ===== Step 2: execute =====
  const exec1 = await page.evaluate(async () => {
    const r = await fetch("/api/admin/backfill-user-organization", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ dryRun: false }),
    });
    return { status: r.status, json: await r.json() };
  });
  if (exec1.status !== 200 || !exec1.json?.success) {
    fail(`execute 调用失败: ${JSON.stringify(exec1)}`);
    await browser.close();
    return;
  }
  const e1 = exec1.json.data;
  note(`prod execute updatedCount=${e1.updatedCount}`);
  if (e1.updatedCount !== d1.beforeCounts.candidateSuperAdmins) {
    fail(`execute 写入数 ${e1.updatedCount} ≠ dry-run candidate ${d1.beforeCounts.candidateSuperAdmins}`);
  } else {
    ok(`Step2 prod execute 写入 ${e1.updatedCount} 行`);
  }

  // ===== Step 3: 二次 dry-run 幂等 =====
  const dry2 = await page.evaluate(async () => {
    const r = await fetch("/api/admin/backfill-user-organization", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ dryRun: true }),
    });
    return { status: r.status, json: await r.json() };
  });
  if (dry2.json?.data?.beforeCounts?.candidateSuperAdmins !== 0) {
    fail(`二次 dry-run 期望 0，实际 ${dry2.json?.data?.beforeCounts?.candidateSuperAdmins}`);
  } else {
    ok("Step3 prod 幂等验证通过");
  }

  // ===== Step 4: DB 终态校验 =====
  const dbHqUserOrgs = Number(psqlRemote(`SELECT count(*) FROM user_organizations uo INNER JOIN organizations o ON o.id = uo."organizationId" WHERE o.code = 'HQ' AND uo."scopeRole" = 'hq_admin'`));
  if (dbHqUserOrgs !== expectedSuperAdminCount) {
    fail(`prod DB HQ.hq_admin user_orgs ${dbHqUserOrgs} ≠ super_admin 用户数 ${expectedSuperAdminCount}`);
  } else {
    ok(`Step4 prod DB user_organizations.HQ.hq_admin = ${dbHqUserOrgs}`);
  }

  // ===== Step 5: 非 super_admin 角色不应被 backfill =====
  const dbNonSuperHqOrgs = Number(psqlRemote(`SELECT count(*) FROM user_organizations uo INNER JOIN organizations o ON o.id = uo."organizationId" WHERE o.code = 'HQ' AND NOT EXISTS (SELECT 1 FROM user_roles ur INNER JOIN roles r ON r.id = ur."roleId" WHERE ur."userId" = uo."userId" AND r.code = 'super_admin')`));
  if (dbNonSuperHqOrgs !== 0) {
    fail(`Step5 prod 非 super_admin 用户被错误挂到 HQ：${dbNonSuperHqOrgs} 行`);
  } else {
    ok("Step5 prod 非 super_admin 用户未被污染");
  }

  await browser.close();
  if (process.exitCode === 1) console.log("\n❌ 存在失败项");
  else console.log("\n🎉 M2.1 backfill prod 全部断言通过");
})();
