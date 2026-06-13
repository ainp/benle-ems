#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// M3-A 第二批 UI prod smoke：/admin/franchise/settlements 路由 + Dialog
//
// 选择性策略（避免污染 prod）：
//   - 只造 Org+Agreement+Payment 轻夹具，POST API 生成 1 条月结让 UI 列表有内容
//   - 不创建 franchisee_owner 测试账号（prod 无 bcryptjs 容器层，复杂度高）
//   - 只验 admin（HQ）视角 UI 渲染 + dialog + section + 按钮区
//   - prod cleanup：删月结 + 协议 + Payment + Order+Item+Period + Student + Campus + Org
//
// 跑法：node scripts/verify-franchise-settlement-ui-prod.mjs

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

const STAMP = Date.now();
const PERIOD_MONTH = (() => {
  const d = new Date();
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
})();
const TEST_ORG_CODE = `T_FS_UI_PROD_${STAMP}`;

let testOrgId = null;
let testAgreementId = null;
let settlementId = null;

async function cleanup() {
  try {
    if (settlementId) {
      // M3-A v3：清理 5 档状态机通知，同 verify-franchise-settlement-prod.mjs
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

  // 1) 准备 franchisee + 协议（无 Payment 数据，gross=0 也能生成）
  const c1 = await page.evaluate(async (code) => {
    const r = await fetch("/api/organizations", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ code, name: `prod UI 烟测-${code}`, type: "franchisee" }),
    });
    return { status: r.status, json: await r.json() };
  }, TEST_ORG_CODE);
  if (c1.json?.success && c1.json.data?.id) {
    testOrgId = c1.json.data.id;
    ok("prod 创建测试 franchisee Organization");
  } else { fail(`prod 创建 franchisee 失败: ${JSON.stringify(c1)}`); return; }

  const c2 = await page.evaluate(async ({ orgId, contractNo, monthStart }) => {
    const r = await fetch("/api/franchise-agreements", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        organizationId: orgId, contractNo,
        effectiveFrom: monthStart,
        effectiveTo: "2099-12-31T00:00:00.000Z",
        status: 1, royaltyRate: 0.10, royaltyBase: "gross_revenue",
        monthlyManagementFee: 1500, settlementDay: 10,
      }),
    });
    return { status: r.status, json: await r.json() };
  }, { orgId: testOrgId, contractNo: `FS-UI-PROD-${STAMP}`, monthStart: `${PERIOD_MONTH}-01T00:00:00.000Z` });
  if (c2.json?.success && c2.json.data?.id) {
    testAgreementId = c2.json.data.id;
    ok("prod 签 status=1 协议");
  } else { fail(`prod 协议创建失败: ${JSON.stringify(c2)}`); return; }

  // 2) POST 生成本月月结（gross=0/royalty=0/payable=1500=fee）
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
    ok(`prod 生成 status=1 月结，应付 ¥${(c3.json.data.totalPayableCents / 100).toFixed(2)}`);
  } else { fail(`prod 月结生成失败: ${JSON.stringify(c3)}`); return; }

  // 3) prod admin 进入路由 → H1 渲染
  await page.goto(`${BASE}/admin/franchise/settlements`);
  await page.waitForLoadState("networkidle", { timeout: 10000 }).catch(() => {});
  const h1Text = await page.locator("h1").first().textContent();
  if (h1Text && /加盟分润月结/.test(h1Text)) ok("prod 路由 /admin/franchise/settlements 渲染 H1");
  else fail(`prod H1 未渲染: ${h1Text}`);

  // 4) sidebar 菜单
  const sidebarItem = page.locator('aside nav a').filter({ hasText: "加盟分润" });
  if ((await sidebarItem.count()) >= 1) ok("prod admin sidebar 出现「加盟分润」菜单");
  else fail("prod admin sidebar 缺「加盟分润」菜单");

  // 5) 「生成本月月结」按钮 HQ 可见
  const genBtn = page.locator('button', { hasText: "生成本月月结" });
  if ((await genBtn.count()) === 1) ok("prod admin 视角「生成本月月结」按钮可见");
  else fail("prod「生成本月月结」按钮缺失");

  // 6) 列表渲染本月月结
  await page.waitForSelector(`text=${PERIOD_MONTH}`, { timeout: 5000 }).catch(() => {});
  const periodCell = page.locator(`text=${PERIOD_MONTH}`).first();
  if (await periodCell.isVisible()) ok(`prod 列表渲染本月 ${PERIOD_MONTH} 月结行`);
  else fail("prod 列表未渲染月份 cell");

  // 7) 详情 Dialog 打开 + 三大 section + 按钮区
  await page.locator('table tbody tr').filter({ hasText: PERIOD_MONTH }).first().locator('button', { hasText: "详情" }).click();
  await page.waitForSelector('text=月结详情', { timeout: 5000 }).catch(() => {});
  await page.waitForSelector('button:has-text("确认无误")', { timeout: 5000 }).catch(() => {});
  const dialogScope = page.locator('[role="dialog"]').last();
  const section1Count = await dialogScope.locator('text=毛收入').count();
  const section2Count = await dialogScope.locator('text=状态时间线').count();
  const section3Count = await dialogScope.locator('text=分润依据').count();
  const confirmBtnCount = await dialogScope.locator('button', { hasText: "确认无误" }).count();
  if (section1Count > 0 && section2Count > 0 && section3Count > 0 && confirmBtnCount >= 1) {
    ok("prod 详情 Dialog 三大 section + status=1 按钮区全渲染");
  } else fail(`prod 详情 Dialog 缺: 金额=${section1Count} 时间线=${section2Count} 协议=${section3Count} confirmBtn=${confirmBtnCount}`);

} finally {
  await browser.close();
  await cleanup();
}
})();

if (process.exitCode === 1) console.log("\n❌ prod UI smoke 存在失败项");
else console.log("\n🎉 M3-A FranchiseSettlement UI prod smoke 全部断言通过");
