#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// M3.6 验证（dev）：FranchiseSettlement 算法 + 状态机 + 跨 Org 越权
//
// 流程：
//   0. 用 prismaExec 注入：franchisee Org + Campus + Agreement(status=1)
//      + Student + Order(status=10) + OrderItem + OrderItemPeriod + Payment(status=10, successTime 当月)
//      + Refund(approvalStatus=1, approvedAt 当月)
//   1-9. POST 生成 / 算法金额 / 幂等 / force 覆盖 / 列表 / 详情 / 状态机
//        confirm → markPaid → reconcile
//   10. 第二条月结测 dispute → reopen 路径
//   11. test_sales 登录访问 → 403
//   12. POST 注入字段 → FORBIDDEN_FIELD
//   13. POST 无生效协议月份 → VALIDATION_ERROR
//
// 跑法：node scripts/verify-franchise-settlement-crud-dev.mjs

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
const NEXT_MONTH = (() => {
  const d = new Date();
  d.setUTCMonth(d.getUTCMonth() + 1);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
})();

const TEST_ORG_CODE = `T_FS_${STAMP}`;
let testOrgId = null;
let testCampusId = null;
let testAgreementId = null;
let testStudentId = null;
let testOrderId = null;
let testOrderItemId = null;
let testOrderItemPeriodId = null;
let testPaymentId = null;
let testRefundId = null;
let settlementIdCurrent = null;
let settlementIdNext = null;

async function cleanup() {
  try {
    psql(`DELETE FROM franchise_settlements WHERE "organizationId" = '${testOrgId ?? ""}'`);
    psql(`DELETE FROM franchise_agreements WHERE "organizationId" = '${testOrgId ?? ""}'`);
    if (testRefundId) psql(`DELETE FROM refunds WHERE id = '${testRefundId}'`);
    if (testPaymentId) psql(`DELETE FROM payments WHERE id = '${testPaymentId}'`);
    if (testOrderItemPeriodId) psql(`DELETE FROM order_item_periods WHERE id = '${testOrderItemPeriodId}'`);
    if (testOrderItemId) psql(`DELETE FROM order_items WHERE id = '${testOrderItemId}'`);
    if (testOrderId) psql(`DELETE FROM orders WHERE id = '${testOrderId}'`);
    if (testStudentId) psql(`DELETE FROM students WHERE id = '${testStudentId}'`);
    if (testCampusId) psql(`DELETE FROM campuses WHERE id = '${testCampusId}'`);
    if (testOrgId) psql(`DELETE FROM organizations WHERE id = '${testOrgId}'`);
    note("cleanup 完成");
  } catch (e) { console.error("[cleanup]", e.message); }
}

// ===== 算法预期 =====
// Payment.price=10000, tuition=8000, textbook=2000, refund=1500
// gross=10000, net=8500, tuitionRevenue=8000, textbookRevenue=2000
// agreement.royaltyRate=0.15, royaltyBase=gross_revenue, monthlyManagementFee=3000
// royaltyAmount = floor(10000 * 0.15) = 1500
// totalPayable = 1500 + 3000 = 4500
const EXPECT = {
  grossRevenueCents: 10000,
  netRevenueCents: 8500,
  tuitionRevenueCents: 8000,
  textbookRevenueCents: 2000,
  royaltyAmountCents: 1500,
  managementFeeCents: 3000,
  totalPayableCents: 4500,
};

// ===== 注入数据 =====
function seedFixture() {
  const monthStartIso = `${PERIOD_MONTH}-15T08:00:00.000Z`;
  const script = `
    const stamp = ${STAMP};
    const org = await p.organization.create({ data: {
      code: '${TEST_ORG_CODE}', name: 'M3 测试加盟商-' + stamp, type: 'franchisee', status: 1,
    }});
    const campus = await p.campus.create({ data: {
      name: 'M3 测试校区-' + stamp, organizationId: org.id, status: 1,
    }});
    const ag = await p.franchiseAgreement.create({ data: {
      organizationId: org.id, contractNo: 'FS-DEV-' + stamp,
      effectiveFrom: new Date('${PERIOD_MONTH}-01T00:00:00.000Z'),
      effectiveTo: new Date('2099-12-31T00:00:00.000Z'),
      status: 1, royaltyRate: 0.15, royaltyBase: 'gross_revenue',
      monthlyManagementFee: 3000, settlementDay: 10,
    }});
    const stu = await p.student.create({ data: {
      name: 'M3 学生-' + stamp, campusId: campus.id, organizationId: org.id,
    }});
    const order = await p.order.create({ data: {
      no: 'O_M3_' + stamp,
      studentId: stu.id, campusId: campus.id, organizationId: org.id,
      status: 10, totalPrice: 10000, payPrice: 10000,
    }});
    const item = await p.orderItem.create({ data: {
      orderId: order.id, courseName: 'M3 测试课程',
      period: 10, quantity: 1, originalPrice: 10000, payPrice: 10000,
    }});
    const period = await p.orderItemPeriod.create({ data: {
      orderItemId: item.id, seqNo: 1, periodHours: 10,
      tuitionOriginal: 8000, tuition: 8000,
      textbookOriginalPrice: 2000, textbookPaid: 2000,
    }});
    const pay = await p.payment.create({ data: {
      no: 'P_M3_' + stamp, bizType: 'order', orderId: order.id,
      organizationId: org.id, price: 10000, status: 10,
      payMethod: 'offline', successTime: new Date('${monthStartIso}'),
    }});
    const ref = await p.refund.create({ data: {
      no: 'R_M3_' + stamp, paymentId: pay.id, refundType: 0,
      campusId: campus.id, organizationId: org.id,
      refundPrice: 1500, approvalStatus: 1,
      approvedAt: new Date('${monthStartIso}'),
    }});
    console.log(JSON.stringify({
      orgId: org.id, campusId: campus.id, agId: ag.id,
      studentId: stu.id, orderId: order.id, itemId: item.id,
      periodId: period.id, paymentId: pay.id, refundId: ref.id,
    }));
  `;
  const out = prismaExec(script).trim().split("\n").pop();
  return JSON.parse(out);
}

// ===== 主流程 =====

const browser = await chromium.launch({ headless: true });
await (async () => {
try {
  // 0) 注入夹具
  const fx = seedFixture();
  testOrgId = fx.orgId; testCampusId = fx.campusId; testAgreementId = fx.agId;
  testStudentId = fx.studentId; testOrderId = fx.orderId; testOrderItemId = fx.itemId;
  testOrderItemPeriodId = fx.periodId; testPaymentId = fx.paymentId; testRefundId = fx.refundId;
  ok(`Case0 注入加盟商 ${TEST_ORG_CODE} + 当月 Payment/Refund 夹具`);

  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const page = await ctx.newPage();
  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"], input[type="text"]', ADMIN_USER);
  await page.fill('input[type="password"]', ADMIN_PASS);
  await page.click('button[type="submit"]');
  await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});

  const ready = await page.evaluate(async () => (await fetch("/api/franchise-settlements")).status);
  if (ready !== 200) { fail(`session/路由未就绪 status=${ready}`); return; }
  ok("登录 admin + /api/franchise-settlements 可访问");

  // ===== Case 1: POST 生成（不带 force） =====
  const c1 = await page.evaluate(async ({ orgId, month }) => {
    const r = await fetch("/api/franchise-settlements", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ organizationId: orgId, periodMonth: month }),
    });
    return { status: r.status, json: await r.json() };
  }, { orgId: testOrgId, month: PERIOD_MONTH });
  if (c1.status === 200 && c1.json?.success && c1.json.data?.id) {
    settlementIdCurrent = c1.json.data.id;
    const d = c1.json.data;
    const numStrEq = (a, b) => Number(a) === b;
    const allMatch =
      numStrEq(d.grossRevenueCents, EXPECT.grossRevenueCents) &&
      numStrEq(d.netRevenueCents, EXPECT.netRevenueCents) &&
      numStrEq(d.tuitionRevenueCents, EXPECT.tuitionRevenueCents) &&
      numStrEq(d.textbookRevenueCents, EXPECT.textbookRevenueCents) &&
      numStrEq(d.royaltyAmountCents, EXPECT.royaltyAmountCents) &&
      numStrEq(d.managementFeeCents, EXPECT.managementFeeCents) &&
      numStrEq(d.totalPayableCents, EXPECT.totalPayableCents) &&
      d.status === 1;
    if (allMatch) ok(`Case1 POST 生成成功 + 算法金额校验全绿（gross=${d.grossRevenueCents}, net=${d.netRevenueCents}, royalty=${d.royaltyAmountCents}, payable=${d.totalPayableCents}, status=1）`);
    else fail(`Case1 算法金额不匹配: ${JSON.stringify(d)}`);
  } else {
    fail(`Case1 POST 失败: ${JSON.stringify(c1)}`);
    return;
  }

  // ===== Case 2: 重复 POST 无 force → 409 ALREADY_EXISTS =====
  const c2 = await page.evaluate(async ({ orgId, month }) => {
    const r = await fetch("/api/franchise-settlements", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ organizationId: orgId, periodMonth: month }),
    });
    return { status: r.status, json: await r.json() };
  }, { orgId: testOrgId, month: PERIOD_MONTH });
  if (c2.status === 409 && c2.json?.error?.code === "ALREADY_EXISTS") {
    ok("Case2 重复生成被守卫拒（409 ALREADY_EXISTS）");
  } else fail(`Case2 应 409 ALREADY_EXISTS: ${JSON.stringify(c2)}`);

  // ===== Case 3: POST force=true 覆盖 → 200 =====
  const c3 = await page.evaluate(async ({ orgId, month }) => {
    const r = await fetch("/api/franchise-settlements", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ organizationId: orgId, periodMonth: month, force: true }),
    });
    return { status: r.status, json: await r.json() };
  }, { orgId: testOrgId, month: PERIOD_MONTH });
  if (c3.status === 200 && c3.json?.success) ok("Case3 force=true 覆盖成功");
  else fail(`Case3 force 覆盖失败: ${JSON.stringify(c3)}`);

  // ===== Case 4: GET list?organizationId =====
  const c4 = await page.evaluate(async (orgId) => {
    const r = await fetch(`/api/franchise-settlements?organizationId=${orgId}`);
    return { status: r.status, json: await r.json() };
  }, testOrgId);
  if (c4.status === 200 && Array.isArray(c4.json?.data) && c4.json.data.length >= 1) {
    ok(`Case4 GET list 命中 ${c4.json.data.length} 条`);
  } else fail(`Case4 list 失败: ${JSON.stringify(c4)}`);

  // ===== Case 5: GET 详情 =====
  const c5 = await page.evaluate(async (id) => {
    const r = await fetch(`/api/franchise-settlements/${id}`);
    return { status: r.status, json: await r.json() };
  }, settlementIdCurrent);
  if (c5.status === 200 && c5.json?.data?.organization && c5.json?.data?.agreement) {
    ok("Case5 GET 详情含 organization+agreement include");
  } else fail(`Case5 详情失败: ${JSON.stringify(c5)}`);

  // ===== Case 6: confirm 1→2 =====
  const c6 = await page.evaluate(async (id) => {
    const r = await fetch(`/api/franchise-settlements/${id}/confirm`, { method: "POST" });
    return { status: r.status, json: await r.json() };
  }, settlementIdCurrent);
  if (c6.status === 200 && c6.json?.data?.status === 2 && c6.json?.data?.confirmedAt) {
    ok("Case6 confirm 成功 → status=2 + confirmedAt 写入");
  } else fail(`Case6 confirm 失败: ${JSON.stringify(c6)}`);

  // ===== Case 7: 再次 confirm → 409 INVALID_STATE =====
  const c7 = await page.evaluate(async (id) => {
    const r = await fetch(`/api/franchise-settlements/${id}/confirm`, { method: "POST" });
    return { status: r.status, json: await r.json() };
  }, settlementIdCurrent);
  if (c7.status === 409 && c7.json?.error?.code === "INVALID_STATE") {
    ok("Case7 重复 confirm 被守卫拒（409 INVALID_STATE）");
  } else fail(`Case7 应 409 INVALID_STATE: ${JSON.stringify(c7)}`);

  // ===== Case 8: markPaid 2→3 + invoiceNo 写入 =====
  const c8 = await page.evaluate(async (id) => {
    const r = await fetch(`/api/franchise-settlements/${id}/paid`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ invoiceNo: "INV-M3-TEST-001", remark: "线下转账已收到" }),
    });
    return { status: r.status, json: await r.json() };
  }, settlementIdCurrent);
  if (c8.status === 200 && c8.json?.data?.status === 3 && c8.json?.data?.invoiceNo === "INV-M3-TEST-001") {
    ok("Case8 markPaid 成功 → status=3 + invoiceNo 写入");
  } else fail(`Case8 markPaid 失败: ${JSON.stringify(c8)}`);

  // ===== Case 9: reconcile 3→5 =====
  const c9 = await page.evaluate(async (id) => {
    const r = await fetch(`/api/franchise-settlements/${id}/reconcile`, { method: "POST" });
    return { status: r.status, json: await r.json() };
  }, settlementIdCurrent);
  if (c9.status === 200 && c9.json?.data?.status === 5) {
    ok("Case9 reconcile 成功 → status=5 已核销");
  } else fail(`Case9 reconcile 失败: ${JSON.stringify(c9)}`);

  // ===== Case 10: 测 dispute → reopen 路径（下个月份） =====
  // 当月已有；下个月份没数据则 grossRevenue=0，但仍能生成（gross=0 也是合法记录）
  const c10gen = await page.evaluate(async ({ orgId, month }) => {
    const r = await fetch("/api/franchise-settlements", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ organizationId: orgId, periodMonth: month }),
    });
    return { status: r.status, json: await r.json() };
  }, { orgId: testOrgId, month: NEXT_MONTH });
  if (c10gen.status === 200 && c10gen.json?.data?.id) {
    settlementIdNext = c10gen.json.data.id;
    ok(`Case10.1 NEXT_MONTH(${NEXT_MONTH}) 生成 status=1`);

    const c10dispute = await page.evaluate(async (id) => {
      const r = await fetch(`/api/franchise-settlements/${id}/dispute`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ remark: "营收口径与加盟商账本不一致需要复核" }),
      });
      return { status: r.status, json: await r.json() };
    }, settlementIdNext);
    if (c10dispute.status === 200 && c10dispute.json?.data?.status === 4) {
      ok("Case10.2 dispute 1→4 成功");
    } else fail(`Case10.2 dispute 失败: ${JSON.stringify(c10dispute)}`);

    const c10disputeShort = await page.evaluate(async (id) => {
      const r = await fetch(`/api/franchise-settlements/${id}/dispute`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ remark: "短" }),
      });
      return { status: r.status, json: await r.json() };
    }, settlementIdNext);
    if (c10disputeShort.status === 400 && c10disputeShort.json?.error?.code === "VALIDATION_ERROR") {
      ok("Case10.3 dispute remark<10 字被守卫拒（VALIDATION_ERROR）");
    } else fail(`Case10.3 应 400 VALIDATION_ERROR: ${JSON.stringify(c10disputeShort)}`);

    const c10reopen = await page.evaluate(async (id) => {
      const r = await fetch(`/api/franchise-settlements/${id}/reopen`, { method: "POST" });
      return { status: r.status, json: await r.json() };
    }, settlementIdNext);
    if (c10reopen.status === 200 && c10reopen.json?.data?.status === 1) {
      ok("Case10.4 reopen 4→1 成功（HQ 重发待确认）");
    } else fail(`Case10.4 reopen 失败: ${JSON.stringify(c10reopen)}`);
  } else fail(`Case10.1 NEXT_MONTH 生成失败: ${JSON.stringify(c10gen)}`);

  // ===== Case 11: test_sales 登录访问 → 403 =====
  const salesCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const salesPage = await salesCtx.newPage();
  await salesPage.goto(`${BASE}/login`);
  await salesPage.fill('input[name="username"], input[type="text"]', SALES_USER);
  await salesPage.fill('input[type="password"]', SALES_PASS);
  await salesPage.click('button[type="submit"]');
  await salesPage.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
  const c11 = await salesPage.evaluate(async () => {
    const r = await fetch("/api/franchise-settlements");
    return { status: r.status, json: await r.json().catch(() => null) };
  });
  if (c11.status === 403) ok("Case11 test_sales 访问 settlements 被守卫拒（403）");
  else fail(`Case11 应 403: ${JSON.stringify(c11)}`);
  await salesCtx.close();

  // ===== Case 12: POST 注入字段 → FORBIDDEN_FIELD =====
  const c12 = await page.evaluate(async ({ orgId, month }) => {
    const r = await fetch("/api/franchise-settlements", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ organizationId: orgId, periodMonth: month, id: "fake-id-injection" }),
    });
    return { status: r.status, json: await r.json() };
  }, { orgId: testOrgId, month: NEXT_MONTH });
  if (c12.status === 400 && c12.json?.error?.code === "FORBIDDEN_FIELD") {
    ok("Case12 POST 注入 id 被 Zod strict 拒（FORBIDDEN_FIELD）");
  } else fail(`Case12 应 400 FORBIDDEN_FIELD: ${JSON.stringify(c12)}`);

  // ===== Case 13: POST 无生效协议月份 → VALIDATION_ERROR =====
  // 1990-01 早于任何 agreement.effectiveFrom，无生效协议
  const c13 = await page.evaluate(async (orgId) => {
    const r = await fetch("/api/franchise-settlements", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ organizationId: orgId, periodMonth: "1990-01" }),
    });
    return { status: r.status, json: await r.json() };
  }, testOrgId);
  if (c13.status === 400 && c13.json?.error?.code === "VALIDATION_ERROR" && /无生效加盟协议/.test(c13.json?.error?.message ?? "")) {
    ok("Case13 1990-01 无生效协议被守卫拒（VALIDATION_ERROR）");
  } else fail(`Case13 应 400 VALIDATION_ERROR: ${JSON.stringify(c13)}`);

} finally {
  await browser.close();
  await cleanup();
}
})();

if (process.exitCode === 1) console.log("\n❌ 存在失败项");
else console.log("\n🎉 M3 FranchiseSettlement dev 全部断言通过");
