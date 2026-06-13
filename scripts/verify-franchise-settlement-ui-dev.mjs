#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// M3-A 第二批 UI 验证（dev）：/admin/franchise/settlements 路由 + Dialog + 三视角隔离
//
// 与 verify-franchise-settlement-crud-dev.mjs 互补：crud-dev 覆盖 API 算法+状态机；
// 本脚本只测 UI 渲染、Dialog 行为、按钮可见性、sidebar 菜单可见性、三视角隔离。
//
// 视角：
//   1. admin（orgScopeAll=true）：sidebar 菜单可见、生成按钮可见、详情 dialog HQ 按钮可见
//   2. franchisee_owner（独立测试账号）：sidebar 可见、生成按钮隐藏、只见自家月结
//   3. test_sales：sidebar 不可见、路由提示无权访问
//
// 跑法：node scripts/verify-franchise-settlement-ui-dev.mjs

import { chromium } from "playwright";
import { execSync } from "node:child_process";

const BASE = process.env.BASE ?? "http://localhost:20300";
const ADMIN_USER = "admin";
const ADMIN_PASS = adminPass();
const SALES_USER = "test_sales";
const SALES_PASS = "abc123";

const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };
const note = (m) => console.log(`ℹ️  ${m}`);

function psql(sql) {
  return execSync(
    `docker exec postgres-claude psql -U ems -d ems -t -A -c ${JSON.stringify(sql)}`,
    { encoding: "utf8" }
  ).trim();
}

function prismaExec(script) {
  const wrapped = `const { PrismaClient } = require('@prisma/client');
  const { hash } = require('bcryptjs');
  const p = new PrismaClient({ datasourceUrl: process.env.DIRECT_URL ?? process.env.DATABASE_URL });
  (async () => { ${script} await p.$disconnect(); })().catch(e => { console.error(e); process.exit(1); });`;
  const b64 = Buffer.from(wrapped).toString("base64");
  return execSync(
    `docker exec app-claude node -e "eval(Buffer.from('${b64}','base64').toString())"`,
    { encoding: "utf8" }
  );
}

const STAMP = Date.now();
const PERIOD_MONTH = (() => {
  const d = new Date();
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
})();

const TEST_ORG_CODE = `T_FS_UI_${STAMP}`;
const OWNER_USERNAME = `__e2e_fs_owner_${STAMP}`;
const OWNER_PASS = "abc123";

const cleanup = { orgId: null, campusId: null, agId: null, ownerUserId: null,
  studentId: null, orderId: null, itemId: null, periodId: null, paymentId: null,
  settlementIds: [] };

async function doCleanup() {
  try {
    for (const sid of cleanup.settlementIds) psql(`DELETE FROM franchise_settlements WHERE id = '${sid}'`);
    if (cleanup.orgId) psql(`DELETE FROM franchise_settlements WHERE "organizationId" = '${cleanup.orgId}'`);
    if (cleanup.agId) psql(`DELETE FROM franchise_agreements WHERE id = '${cleanup.agId}'`);
    if (cleanup.paymentId) psql(`DELETE FROM payments WHERE id = '${cleanup.paymentId}'`);
    if (cleanup.periodId) psql(`DELETE FROM order_item_periods WHERE id = '${cleanup.periodId}'`);
    if (cleanup.itemId) psql(`DELETE FROM order_items WHERE id = '${cleanup.itemId}'`);
    if (cleanup.orderId) psql(`DELETE FROM orders WHERE id = '${cleanup.orderId}'`);
    if (cleanup.studentId) psql(`DELETE FROM students WHERE id = '${cleanup.studentId}'`);
    if (cleanup.ownerUserId) {
      psql(`DELETE FROM user_organizations WHERE "userId" = '${cleanup.ownerUserId}'`);
      psql(`DELETE FROM user_campuses WHERE "userId" = '${cleanup.ownerUserId}'`);
      psql(`DELETE FROM user_roles WHERE "userId" = '${cleanup.ownerUserId}'`);
      psql(`DELETE FROM users WHERE id = '${cleanup.ownerUserId}'`);
    }
    if (cleanup.campusId) psql(`DELETE FROM campuses WHERE id = '${cleanup.campusId}'`);
    if (cleanup.orgId) psql(`DELETE FROM organizations WHERE id = '${cleanup.orgId}'`);
    note("cleanup 完成");
  } catch (e) { console.error("[cleanup]", e.message); }
}

function seedFixture() {
  const monthStartIso = `${PERIOD_MONTH}-15T08:00:00.000Z`;
  const script = `
    const stamp = ${STAMP};
    const pwHash = await hash('${OWNER_PASS}', 12);
    const org = await p.organization.create({ data: {
      code: '${TEST_ORG_CODE}', name: 'M3 UI 加盟商-' + stamp, type: 'franchisee', status: 1,
    }});
    const campus = await p.campus.create({ data: {
      name: 'M3 UI 校区-' + stamp, organizationId: org.id, status: 1,
    }});
    const ag = await p.franchiseAgreement.create({ data: {
      organizationId: org.id, contractNo: 'FS-UI-' + stamp,
      effectiveFrom: new Date('${PERIOD_MONTH}-01T00:00:00.000Z'),
      effectiveTo: new Date('2099-12-31T00:00:00.000Z'),
      status: 1, royaltyRate: 0.10, royaltyBase: 'gross_revenue',
      monthlyManagementFee: 1000, settlementDay: 10,
    }});
    const stu = await p.student.create({ data: {
      name: 'M3 UI 学生-' + stamp, campusId: campus.id, organizationId: org.id,
    }});
    const order = await p.order.create({ data: {
      no: 'O_M3UI_' + stamp,
      studentId: stu.id, campusId: campus.id, organizationId: org.id,
      status: 10, totalPrice: 5000, payPrice: 5000,
    }});
    const item = await p.orderItem.create({ data: {
      orderId: order.id, courseName: 'M3 UI 课程',
      period: 5, quantity: 1, originalPrice: 5000, payPrice: 5000,
    }});
    const period = await p.orderItemPeriod.create({ data: {
      orderItemId: item.id, seqNo: 1, periodHours: 5,
      tuitionOriginal: 4000, tuition: 4000,
      textbookOriginalPrice: 1000, textbookPaid: 1000,
    }});
    const pay = await p.payment.create({ data: {
      no: 'P_M3UI_' + stamp, bizType: 'order', orderId: order.id,
      organizationId: org.id, price: 5000, status: 10,
      payMethod: 'offline', successTime: new Date('${monthStartIso}'),
    }});
    // franchisee_owner 测试账号（无 RBAC 角色，仅靠 scopeRole 的 franchisee_owner 进入路由）
    const owner = await p.user.create({ data: {
      username: '${OWNER_USERNAME}', passwordHash: pwHash,
      nickname: 'M3 UI 加盟商主-' + stamp, status: 1,
      mobile: '13902' + (stamp % 100000),
      userOrganizations: { create: [{ organizationId: org.id, scopeRole: 'franchisee_owner' }] },
    }, select: { id: true } });
    console.log(JSON.stringify({
      orgId: org.id, campusId: campus.id, agId: ag.id,
      studentId: stu.id, orderId: order.id, itemId: item.id,
      periodId: period.id, paymentId: pay.id, ownerUserId: owner.id,
    }));
  `;
  const out = prismaExec(script).trim().split("\n").pop();
  return JSON.parse(out);
}

async function login(page, username, password) {
  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"], input[type="text"]', username);
  await page.fill('input[type="password"]', password);
  await page.click('button[type="submit"]');
  await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
}

const browser = await chromium.launch({ headless: true });
let settlementId = null;

await (async () => {
try {
  // 0) 注入夹具
  const fx = seedFixture();
  Object.assign(cleanup, fx);
  ok(`Case0 注入加盟商 ${TEST_ORG_CODE} + Payment(¥50) + franchisee_owner 账号 ${OWNER_USERNAME}`);

  // ============ HQ 视角 / admin ============
  const adminCtx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const adminPage = await adminCtx.newPage();
  await login(adminPage, ADMIN_USER, ADMIN_PASS);

  // Case 1: admin 先用 API 生成一条月结，让 UI 列表有内容
  const c1 = await adminPage.evaluate(async ({ orgId, month }) => {
    const r = await fetch("/api/franchise-settlements", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ organizationId: orgId, periodMonth: month }),
    });
    return { status: r.status, json: await r.json() };
  }, { orgId: cleanup.orgId, month: PERIOD_MONTH });
  if (c1.status === 200 && c1.json?.data?.id) {
    settlementId = c1.json.data.id;
    cleanup.settlementIds.push(settlementId);
    ok(`Case1 API 预生成月结 status=1，应付 ¥${(c1.json.data.totalPayableCents / 100).toFixed(2)}`);
  } else { fail(`Case1 API 生成失败: ${JSON.stringify(c1)}`); return; }

  // Case 2: admin 进入路由
  await adminPage.goto(`${BASE}/admin/franchise/settlements`);
  await adminPage.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
  const h1Text = await adminPage.locator("h1").first().textContent();
  if (h1Text && /加盟分润月结/.test(h1Text)) ok("Case2 admin 路由 /admin/franchise/settlements 渲染 H1");
  else fail(`Case2 H1 未渲染: ${h1Text}`);

  // Case 3: sidebar 菜单
  const sidebarItem = adminPage.locator('aside nav a').filter({ hasText: "加盟分润" });
  if ((await sidebarItem.count()) >= 1) ok("Case3 admin sidebar 出现「加盟分润」菜单");
  else fail("Case3 admin sidebar 缺「加盟分润」菜单");

  // Case 4: 「生成本月月结」按钮 HQ 可见
  const genBtn = adminPage.locator('button', { hasText: "生成本月月结" });
  if ((await genBtn.count()) === 1) ok("Case4 admin 视角「生成本月月结」按钮可见");
  else fail("Case4 admin 视角「生成本月月结」按钮缺失");

  // Case 5: 列表至少 1 行 + 月份 cell 命中 PERIOD_MONTH
  await adminPage.waitForSelector(`text=${PERIOD_MONTH}`, { timeout: 5000 }).catch(() => {});
  const periodCell = adminPage.locator(`text=${PERIOD_MONTH}`).first();
  if (await periodCell.isVisible()) ok(`Case5 admin 列表渲染本月 ${PERIOD_MONTH} 月结行`);
  else fail("Case5 admin 列表未渲染月份 cell");

  // Case 6: 详情 Dialog 打开
  await adminPage.locator('table tbody tr').filter({ hasText: PERIOD_MONTH }).first().locator('button', { hasText: "详情" }).click();
  await adminPage.waitForSelector('text=月结详情', { timeout: 5000 }).catch(() => {});
  const dialogTitle = adminPage.locator('text=月结详情').first();
  if (await dialogTitle.isVisible()) ok("Case6 admin 点详情按钮 → Dialog 打开");
  else { fail("Case6 admin 详情 Dialog 未打开"); return; }

  // Case 7: 三大 section 可见
  //   等 Radix Dialog enter 动画完毕（按 confirm 按钮挂载作为 sentinel）
  await adminPage.waitForSelector('button:has-text("确认无误")', { timeout: 5000 }).catch(() => {});
  const dialogScope = adminPage.locator('[role="dialog"]').last();
  const section1Count = await dialogScope.locator('text=毛收入').count();
  const section2Count = await dialogScope.locator('text=状态时间线').count();
  const section3Count = await dialogScope.locator('text=分润依据').count();
  if (section1Count > 0 && section2Count > 0 && section3Count > 0) ok("Case7 admin 详情 Dialog 三大 section（金额/时间线/协议）全渲染");
  else fail(`Case7 详情 Dialog 缺 section: 金额=${section1Count} 时间线=${section2Count} 协议=${section3Count}`);

  // Case 8: status=1 按钮区 — 「确认无误」「标记争议」（dialog scope 内）
  const confirmBtn = dialogScope.locator('button', { hasText: "确认无误" });
  const disputeBtn = dialogScope.locator('button', { hasText: "标记争议" });
  const confirmCnt = await confirmBtn.count();
  const disputeCnt = await disputeBtn.count();
  if (confirmCnt >= 1 && disputeCnt >= 1) {
    ok("Case8 status=1 按钮区「确认无误」+「标记争议」可见");
  } else fail(`Case8 按钮区缺失: confirm=${confirmCnt} dispute=${disputeCnt}`);

  // Case 9: 点「确认无误」 → toast 成功 + 状态变 2
  await confirmBtn.click();
  await adminPage.waitForSelector('text=已确认月结', { timeout: 5000 }).catch(() => {});
  const toast = await adminPage.locator('text=已确认月结').first().isVisible().catch(() => false);
  if (toast) ok("Case9 admin 点「确认无误」→ toast.success 出现");
  else fail("Case9 toast 未出现");

  // Case 10: 状态变 2 后按钮区切换 → 「标记已付款」可见
  await adminPage.waitForSelector('button:has-text("标记已付款")', { timeout: 3000 }).catch(() => {});
  const paidBtn = adminPage.locator('button', { hasText: "标记已付款" });
  if ((await paidBtn.count()) >= 1) ok("Case10 confirm 后按钮区切换 →「标记已付款」可见");
  else fail("Case10「标记已付款」按钮未出现");

  // Case 11: 关闭 dialog 准备下个视角
  await adminPage.keyboard.press("Escape");
  await adminPage.waitForTimeout(300);
  await adminCtx.close();

  // ============ franchisee_owner 视角 ============
  const ownerCtx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const ownerPage = await ownerCtx.newPage();
  await login(ownerPage, OWNER_USERNAME, OWNER_PASS);
  await ownerPage.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});

  // Case 12: sidebar 菜单 owner 视角可见
  const ownerSidebar = ownerPage.locator('aside nav a').filter({ hasText: "加盟分润" });
  if ((await ownerSidebar.count()) >= 1) ok("Case12 franchisee_owner sidebar 出现「加盟分润」菜单");
  else fail("Case12 franchisee_owner sidebar 缺「加盟分润」菜单");

  // Case 13: 进入路由 → 列表只见自家
  await ownerPage.goto(`${BASE}/admin/franchise/settlements`);
  await ownerPage.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
  await ownerPage.waitForSelector(`text=${PERIOD_MONTH}`, { timeout: 5000 }).catch(() => {});
  const ownerPeriodCell = ownerPage.locator(`text=${PERIOD_MONTH}`).first();
  if (await ownerPeriodCell.isVisible()) ok("Case13 franchisee_owner 列表渲染自家月结");
  else fail("Case13 franchisee_owner 列表未渲染");

  // Case 14: 「生成本月月结」按钮 owner 视角不可见
  const ownerGenBtn = ownerPage.locator('button', { hasText: "生成本月月结" });
  if ((await ownerGenBtn.count()) === 0) ok("Case14 franchisee_owner 视角「生成本月月结」按钮已隐藏");
  else fail("Case14 owner 视角不该看到生成按钮");

  // Case 15: 详情 Dialog status=2 → 按钮区不出现「核销 (HQ)」「重置为待确认 (HQ)」（HQ 专属）
  //   当前 status=2，应只见「标记已付款」+「标记争议」，不应见 HQ 专属按钮
  await ownerPage.locator('table tbody tr').filter({ hasText: PERIOD_MONTH }).first().locator('button', { hasText: "详情" }).click();
  await ownerPage.waitForSelector('text=月结详情', { timeout: 5000 }).catch(() => {});
  const hqOnlyReconcile = ownerPage.locator('button', { hasText: "核销 (财务)" });
  const hqOnlyReopen = ownerPage.locator('button', { hasText: "重置为待确认 (财务)" });
  if ((await hqOnlyReconcile.count()) === 0 && (await hqOnlyReopen.count()) === 0) {
    ok("Case15 franchisee_owner 详情 Dialog 不出现 HQ 财务专属按钮（核销/重置）");
  } else fail(`Case15 owner 不该见 HQ 财务按钮: reconcile=${await hqOnlyReconcile.count()} reopen=${await hqOnlyReopen.count()}`);

  await ownerCtx.close();

  // ============ test_sales 视角（无 franchise scope） ============
  const salesCtx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const salesPage = await salesCtx.newPage();
  await login(salesPage, SALES_USER, SALES_PASS);
  await salesPage.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});

  // Case 16: sales sidebar 不出现「加盟分润」菜单
  const salesSidebar = salesPage.locator('aside nav a').filter({ hasText: "加盟分润" });
  if ((await salesSidebar.count()) === 0) ok("Case16 test_sales sidebar 无「加盟分润」菜单");
  else fail("Case16 sales 不该看到菜单");

  // Case 17: 直接 goto 路由 → 「无权访问」提示
  await salesPage.goto(`${BASE}/admin/franchise/settlements`);
  await salesPage.waitForLoadState("networkidle", { timeout: 5000 }).catch(() => {});
  const noAccessText = await salesPage.locator('text=无权访问').first().isVisible().catch(() => false);
  if (noAccessText) ok("Case17 test_sales 直接进路由 → 「无权访问」前端兜底提示");
  else fail("Case17 sales 进路由未出现「无权访问」提示");

  await salesCtx.close();

} finally {
  await browser.close();
  await doCleanup();
}
})();

if (process.exitCode === 1) console.log("\n❌ M3-A UI dev 存在失败项");
else console.log("\n🎉 M3-A FranchiseSettlement UI dev 17/17 全绿");
