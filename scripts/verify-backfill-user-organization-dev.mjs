#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// M2.1 backfill 验证（dev）：super_admin → UserOrganization(HQ, hq_admin)
//
// 流程：
//   1. 登录 admin（super_admin）
//   2. dry-run：返回 candidate 列表 + 当前 user_orgs 总数
//   3. execute：实际写入
//   4. 二次 dry-run：candidateSuperAdmins 应为 0
//   5. psql 校验：DB 中 user_organizations.scopeRole='hq_admin' 行数 == super_admin 用户数
//
// 跑法：node scripts/verify-backfill-user-organization-dev.mjs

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

(async () => {
  const expectedSuperAdminCount = Number(
    psql(`SELECT count(DISTINCT u.id) FROM users u INNER JOIN user_roles ur ON ur."userId" = u.id INNER JOIN roles r ON r.id = ur."roleId" WHERE r.code = 'super_admin' AND u."deletedAt" IS NULL`),
  );
  note(`DB super_admin 用户数 = ${expectedSuperAdminCount}`);

  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const page = await ctx.newPage();
  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"], input[type="text"]', ADMIN_USER);
  await page.fill('input[type="password"]', ADMIN_PASS);
  await page.click('button[type="submit"]');
  await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
  const meCheck = await page.evaluate(async () => {
    const r = await fetch("/api/orders?status=5&page=1&pageSize=1");
    return { status: r.status };
  });
  if (meCheck.status !== 200) { fail(`session 未就绪：${JSON.stringify(meCheck)}`); await browser.close(); return; }
  ok("登录 admin");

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
  note(`dry-run candidateSuperAdmins=${d1.beforeCounts.candidateSuperAdmins} totalUserOrgs=${d1.beforeCounts.totalUserOrgs}`);
  if (d1.dryRun !== true) fail(`dryRun 标志错: ${d1.dryRun}`);
  else ok("Step1 dry-run 标志正确");
  if (!d1.hqOrgId) fail(`HQ orgId 缺失`);
  else ok(`Step1 hqOrgId=${d1.hqOrgId}`);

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
  note(`execute updatedCount=${e1.updatedCount}`);
  if (e1.updatedCount !== d1.beforeCounts.candidateSuperAdmins) {
    fail(`execute 写入数 ${e1.updatedCount} ≠ dry-run candidateSuperAdmins ${d1.beforeCounts.candidateSuperAdmins}`);
  } else {
    ok(`Step2 execute 写入 ${e1.updatedCount} 行`);
  }

  // ===== Step 3: 二次 dry-run，candidate 应为 0 =====
  const dry2 = await page.evaluate(async () => {
    const r = await fetch("/api/admin/backfill-user-organization", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ dryRun: true }),
    });
    return { status: r.status, json: await r.json() };
  });
  if (dry2.json?.data?.beforeCounts?.candidateSuperAdmins !== 0) {
    fail(`二次 dry-run candidate 期望 0，实际 ${dry2.json?.data?.beforeCounts?.candidateSuperAdmins}`);
  } else {
    ok("Step3 二次 dry-run candidate=0（幂等）");
  }

  // ===== Step 4: DB 终态校验 =====
  const dbHqUserOrgs = Number(psql(`SELECT count(*) FROM user_organizations uo INNER JOIN organizations o ON o.id = uo."organizationId" WHERE o.code = 'HQ' AND uo."scopeRole" = 'hq_admin'`));
  if (dbHqUserOrgs !== expectedSuperAdminCount) {
    fail(`DB HQ.hq_admin user_orgs ${dbHqUserOrgs} ≠ super_admin 用户数 ${expectedSuperAdminCount}`);
  } else {
    ok(`Step4 DB user_organizations.HQ.hq_admin = ${dbHqUserOrgs}（与 super_admin 用户数一致）`);
  }

  // ===== Step 5: 非 super_admin 角色不应被 backfill =====
  const dbNonSuperHqOrgs = Number(psql(`SELECT count(*) FROM user_organizations uo INNER JOIN organizations o ON o.id = uo."organizationId" WHERE o.code = 'HQ' AND NOT EXISTS (SELECT 1 FROM user_roles ur INNER JOIN roles r ON r.id = ur."roleId" WHERE ur."userId" = uo."userId" AND r.code = 'super_admin')`));
  if (dbNonSuperHqOrgs !== 0) {
    fail(`Step5 非 super_admin 用户被错误挂到 HQ：${dbNonSuperHqOrgs} 行`);
  } else {
    ok("Step5 非 super_admin 用户未被 backfill 污染");
  }

  await browser.close();
  if (process.exitCode === 1) console.log("\n❌ 存在失败项");
  else console.log("\n🎉 M2.1 backfill dev 全部断言通过");
})();
