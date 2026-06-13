#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// M3-A prod smoke：FranchiseSettlement 路由上线 + 守卫 + 简化算法（gross=0 月结）
//
// 选择性策略（避免污染 prod）：
//   - 只造 Org/Agreement 这两张轻表（无业务关联），不造 Order/Payment/Refund
//   - 生成"无收入月"的月结（gross=0/royalty=0/payable=managementFee）验算法路径
//   - 经状态机 1→2→3→5 走完
//   - 验越权（test_sales 403）+ Zod strict + 无生效协议月份
//
// 跑法：node scripts/verify-franchise-settlement-prod.mjs

import { chromium } from "playwright";
import { execSync } from "node:child_process";

const BASE = process.env.BASE ?? "https://ems.ben-le.cn";
const ADMIN_USER = process.env.ADMIN_USER ?? "admin";
const ADMIN_PASS = adminPass();
const SALES_USER = process.env.SALES_USER ?? "test_sales";
const SALES_PASS = process.env.SALES_PASS ?? "abc123";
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

const STAMP = Date.now();
const PERIOD_MONTH = (() => {
  const d = new Date();
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
})();
const TEST_ORG_CODE = `T_FS_PROD_${STAMP}`;
let testOrgId = null;
let testAgreementId = null;
let settlementId = null;

async function cleanup() {
  try {
    if (settlementId) {
      // M3-A v3：清理 5 档状态机通知（pending/confirmed/paid/disputed/reopened）+ cron_summary
      // Why: confirm/markPaid 等 service 入口会触达 notifyHqFinance 写真实站内消息给 prod super_admin，
      //      cleanup 漏删会让 super_admin 收到测试残留工单
      psqlRemote(`DELETE FROM notifications WHERE "relatedType" = 'franchise_settlement' AND ("relatedId" = 'pending:${settlementId}' OR "relatedId" = 'confirmed:${settlementId}' OR "relatedId" = 'paid:${settlementId}' OR "relatedId" = 'disputed:${settlementId}' OR "relatedId" = 'reopened:${settlementId}')`);
    }
    if (testOrgId) {
      psqlRemote(`DELETE FROM franchise_settlements WHERE "organizationId" = '${testOrgId}'`);
      psqlRemote(`DELETE FROM franchise_agreements WHERE "organizationId" = '${testOrgId}'`);
      psqlRemote(`DELETE FROM organizations WHERE id = '${testOrgId}'`);
    }
    note("prod cleanup 完成");
  } catch (e) { console.error("[cleanup]", e.message); }
}

const browser = await chromium.launch({ headless: true });
await (async () => {
try {
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 }, ignoreHTTPSErrors: true });
  const page = await ctx.newPage();
  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"], input[type="text"]', ADMIN_USER);
  await page.fill('input[type="password"]', ADMIN_PASS);
  await page.click('button[type="submit"]');
  await page.waitForLoadState("networkidle", { timeout: 10000 }).catch(() => {});

  const ready = await page.evaluate(async () => (await fetch("/api/franchise-settlements")).status);
  if (ready !== 200) { fail(`prod session/路由未就绪 status=${ready}`); return; }
  ok("prod admin 登录 + /api/franchise-settlements 路由可访问");

  // 1. 准备 franchisee
  const c1 = await page.evaluate(async (code) => {
    const r = await fetch("/api/organizations", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ code, name: `prod 烟测 settlement-${code}`, type: "franchisee" }),
    });
    return { status: r.status, json: await r.json() };
  }, TEST_ORG_CODE);
  if (c1.json?.success && c1.json.data?.id) {
    testOrgId = c1.json.data.id;
    ok("prod 创建测试 franchisee");
  } else { fail(`prod 创建 franchisee 失败: ${JSON.stringify(c1)}`); return; }

  // 2. 签 status=1 协议
  const c2 = await page.evaluate(async ({ orgId, contractNo, monthStart }) => {
    const r = await fetch("/api/franchise-agreements", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        organizationId: orgId, contractNo,
        effectiveFrom: monthStart,
        effectiveTo: "2099-12-31T00:00:00.000Z",
        status: 1, royaltyRate: 0.12, royaltyBase: "gross_revenue",
        monthlyManagementFee: 2000, settlementDay: 10,
      }),
    });
    return { status: r.status, json: await r.json() };
  }, { orgId: testOrgId, contractNo: `FS-PROD-${STAMP}`, monthStart: `${PERIOD_MONTH}-01T00:00:00.000Z` });
  if (c2.json?.success && c2.json.data?.id) {
    testAgreementId = c2.json.data.id;
    ok("prod 签 status=1 协议");
  } else { fail(`prod 协议创建失败: ${JSON.stringify(c2)}`); return; }

  // 3. POST 生成（无收入月，gross=0/royalty=0/payable=2000=fee）
  const c3 = await page.evaluate(async ({ orgId, month }) => {
    const r = await fetch("/api/franchise-settlements", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ organizationId: orgId, periodMonth: month }),
    });
    return { status: r.status, json: await r.json() };
  }, { orgId: testOrgId, month: PERIOD_MONTH });
  if (c3.status === 200 && c3.json?.data?.id) {
    settlementId = c3.json.data.id;
    const d = c3.json.data;
    if (Number(d.grossRevenueCents) === 0 && Number(d.royaltyAmountCents) === 0
        && Number(d.managementFeeCents) === 2000 && Number(d.totalPayableCents) === 2000) {
      ok(`prod 生成 status=1 月结（gross=0/royalty=0/payable=2000=fee）`);
    } else fail(`prod 算法金额异常: ${JSON.stringify(d)}`);
  } else { fail(`prod 生成失败: ${JSON.stringify(c3)}`); return; }

  // 4. 状态机 1→2→3→5
  const c4 = await page.evaluate(async (id) => {
    const r = await fetch(`/api/franchise-settlements/${id}/confirm`, { method: "POST" });
    return { status: r.status, json: await r.json() };
  }, settlementId);
  if (c4.json?.data?.status === 2) ok("prod confirm 1→2");
  else fail(`prod confirm 失败: ${JSON.stringify(c4)}`);

  const c5 = await page.evaluate(async ({ id, invoiceNo }) => {
    const r = await fetch(`/api/franchise-settlements/${id}/paid`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ invoiceNo }),
    });
    return { status: r.status, json: await r.json() };
  }, { id: settlementId, invoiceNo: `INV-PROD-${STAMP}` });
  if (c5.json?.data?.status === 3) ok("prod markPaid 2→3 + invoice 写入");
  else fail(`prod markPaid 失败: ${JSON.stringify(c5)}`);

  const c6 = await page.evaluate(async (id) => {
    const r = await fetch(`/api/franchise-settlements/${id}/reconcile`, { method: "POST" });
    return { status: r.status, json: await r.json() };
  }, settlementId);
  if (c6.json?.data?.status === 5) ok("prod reconcile 3→5 已核销");
  else fail(`prod reconcile 失败: ${JSON.stringify(c6)}`);

  // 7. 越权守卫：prod 无 test_sales 测试账号（dev 专属），略过；
  //    dev verify 已覆盖 sales 访问 settlements 被守卫拒 → 403
  note("prod 无 test_sales 测试账号，越权守卫验证由 dev 覆盖");

  // 8. Zod strict 注入字段 → FORBIDDEN_FIELD
  const c8 = await page.evaluate(async (orgId) => {
    const r = await fetch("/api/franchise-settlements", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ organizationId: orgId, periodMonth: "2099-09", id: "fake-injection" }),
    });
    return { status: r.status, json: await r.json() };
  }, testOrgId);
  if (c8.status === 400 && c8.json?.error?.code === "FORBIDDEN_FIELD") {
    ok("prod POST 注入 id 被 Zod strict 拒（FORBIDDEN_FIELD）");
  } else fail(`prod 应 FORBIDDEN_FIELD: ${JSON.stringify(c8)}`);

  // 9. 无生效协议月份 → VALIDATION_ERROR
  const c9 = await page.evaluate(async (orgId) => {
    const r = await fetch("/api/franchise-settlements", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ organizationId: orgId, periodMonth: "1990-01" }),
    });
    return { status: r.status, json: await r.json() };
  }, testOrgId);
  if (c9.status === 400 && c9.json?.error?.code === "VALIDATION_ERROR" && /无生效加盟协议/.test(c9.json?.error?.message ?? "")) {
    ok("prod 1990-01 无生效协议被守卫拒（VALIDATION_ERROR）");
  } else fail(`prod 应 VALIDATION_ERROR: ${JSON.stringify(c9)}`);

} finally {
  await browser.close();
  await cleanup();
}
})();

if (process.exitCode === 1) console.log("\n❌ prod 存在失败项");
else console.log("\n🎉 M3-A FranchiseSettlement prod smoke 全部断言通过");
