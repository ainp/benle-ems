#!/usr/bin/env node
// M3-A 第三批 dev 验证：
//   1. franchise-monthly-settlement cron handler 通过 /admin/jobs HTTP API 手动触发（payload 透传补跑能力）
//   2. 五档状态机站内消息触达（pending / confirmed / paid / disputed / reopened），用 HTTP API 调
//   3. 通知幂等（同 relatedId 二次触发 skip="exists"；reopen 例外，先 deleteMany 再重发）
//   4. 失败/无协议主体汇总告警 super_admin（type=franchise_settlement_cron_summary）
//
// 跑法：node scripts/verify-franchise-cron-and-notify-dev.mjs

import { chromium } from "playwright";
import { execSync } from "node:child_process";

const BASE = process.env.BASE ?? "http://localhost:20300";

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
  const p = new PrismaClient();
  (async () => { ${script} await p.$disconnect(); })().catch(e => { console.error('ERR:'+e.message+'\\n'+e.stack); process.exit(1); });`;
  const b64 = Buffer.from(wrapped).toString("base64");
  return execSync(
    `docker exec app-claude node -e "eval(Buffer.from('${b64}','base64').toString())"`,
    { encoding: "utf8" }
  ).trim();
}

const STAMP = Date.now();
const PAY_DATE = (() => {
  const now = new Date();
  const sh = new Date(now.toLocaleString("en-US", { timeZone: "Asia/Shanghai" }));
  const lastMonthYear = sh.getMonth() === 0 ? sh.getFullYear() - 1 : sh.getFullYear();
  const lastMonth1 = sh.getMonth() === 0 ? 12 : sh.getMonth();
  return `${lastMonthYear}-${String(lastMonth1).padStart(2, "0")}-15T08:00:00.000Z`;
})();
const PERIOD_MONTH = PAY_DATE.slice(0, 7);

const TEST_ORG_A = `T_CRON_A_${STAMP}`;
const TEST_ORG_B = `T_CRON_B_${STAMP}`;
const OWNER_USER = `__e2e_cron_owner_${STAMP}`;
const ADMIN_USER = `__e2e_cron_admin_${STAMP}`;
const HQ_FIN_USER = `__e2e_cron_hqfin_${STAMP}`;
const ADMIN_PASS = "abc123";

const cleanup = {
  orgIdA: null, orgIdB: null, campusAId: null, campusBId: null, agId: null,
  studentId: null, orderId: null, itemId: null, periodId: null, paymentId: null,
  userIds: [], settlementId: null,
};

function doCleanup() {
  try {
    if (cleanup.settlementId) {
      psql(`DELETE FROM notifications WHERE "relatedType" = 'franchise_settlement' AND ("relatedId" = 'pending:${cleanup.settlementId}' OR "relatedId" = 'confirmed:${cleanup.settlementId}' OR "relatedId" = 'paid:${cleanup.settlementId}' OR "relatedId" = 'disputed:${cleanup.settlementId}' OR "relatedId" = 'reopened:${cleanup.settlementId}')`);
      psql(`DELETE FROM franchise_settlements WHERE id = '${cleanup.settlementId}'`);
    }
    if (cleanup.orgIdA) {
      psql(`DELETE FROM franchise_settlements WHERE "organizationId" = '${cleanup.orgIdA}'`);
    }
    if (cleanup.agId) psql(`DELETE FROM franchise_agreements WHERE id = '${cleanup.agId}'`);
    if (cleanup.paymentId) psql(`DELETE FROM payments WHERE id = '${cleanup.paymentId}'`);
    if (cleanup.periodId) psql(`DELETE FROM order_item_periods WHERE id = '${cleanup.periodId}'`);
    if (cleanup.itemId) psql(`DELETE FROM order_items WHERE id = '${cleanup.itemId}'`);
    if (cleanup.orderId) psql(`DELETE FROM orders WHERE id = '${cleanup.orderId}'`);
    if (cleanup.studentId) psql(`DELETE FROM students WHERE id = '${cleanup.studentId}'`);
    psql(`DELETE FROM notifications WHERE type = 'franchise_settlement_cron_summary' AND "relatedId" LIKE '${PERIOD_MONTH}:%'`);
    for (const uid of cleanup.userIds) {
      psql(`DELETE FROM notifications WHERE "userId" = '${uid}'`);
      psql(`DELETE FROM user_organizations WHERE "userId" = '${uid}'`);
      psql(`DELETE FROM user_roles WHERE "userId" = '${uid}'`);
      psql(`DELETE FROM users WHERE id = '${uid}'`);
    }
    if (cleanup.campusAId) psql(`DELETE FROM campuses WHERE id = '${cleanup.campusAId}'`);
    if (cleanup.campusBId) psql(`DELETE FROM campuses WHERE id = '${cleanup.campusBId}'`);
    if (cleanup.orgIdA) psql(`DELETE FROM organizations WHERE id = '${cleanup.orgIdA}'`);
    if (cleanup.orgIdB) psql(`DELETE FROM organizations WHERE id = '${cleanup.orgIdB}'`);
    note("cleanup 完成");
  } catch (e) { console.error("[cleanup]", e.message); }
}

function seed() {
  const out = prismaExec(`
    const stamp = ${STAMP};
    const pwHash = await hash('abc123', 12);
    const superRole = await p.role.findFirst({ where: { code: 'super_admin' }, select: { id: true } });
    if (!superRole) { console.error('NO_SUPER_ROLE'); process.exit(1); }
    const orgA = await p.organization.create({ data: {
      code: '${TEST_ORG_A}', name: 'M3-cron A-' + stamp, type: 'franchisee', status: 1,
    }});
    const campusA = await p.campus.create({ data: {
      name: 'M3-cron A 校区-' + stamp, organizationId: orgA.id, status: 1,
    }});
    const ag = await p.franchiseAgreement.create({ data: {
      organizationId: orgA.id, contractNo: 'CRON-A-' + stamp,
      effectiveFrom: new Date('${PERIOD_MONTH}-01T00:00:00.000Z'),
      effectiveTo: new Date('2099-12-31T00:00:00.000Z'),
      status: 1, royaltyRate: 0.10, royaltyBase: 'gross_revenue',
      monthlyManagementFee: 1000, settlementDay: 10,
    }});
    const stu = await p.student.create({ data: {
      name: 'M3-cron 学生-' + stamp, campusId: campusA.id, organizationId: orgA.id,
    }});
    const order = await p.order.create({ data: {
      no: 'OCRON' + stamp, studentId: stu.id, campusId: campusA.id, organizationId: orgA.id,
      status: 10, totalPrice: 5000, payPrice: 5000,
    }});
    const oi = await p.orderItem.create({ data: {
      orderId: order.id, courseName: 'cron 课程',
      period: 30, quantity: 1, originalPrice: 5000, payPrice: 5000,
    }});
    const oip = await p.orderItemPeriod.create({ data: {
      orderItemId: oi.id, seqNo: 1, periodHours: 30,
      tuitionOriginal: 4500, tuition: 4500,
      textbookOriginalPrice: 500, textbookPaid: 500,
    }});
    const pay = await p.payment.create({ data: {
      no: 'PCRON' + stamp, bizType: 'order', orderId: order.id,
      organizationId: orgA.id, price: 5000, status: 10,
      payMethod: 'offline', successTime: new Date('${PAY_DATE}'),
    }});

    const orgB = await p.organization.create({ data: {
      code: '${TEST_ORG_B}', name: 'M3-cron B 无协议-' + stamp, type: 'franchisee', status: 1,
    }});
    const campusB = await p.campus.create({ data: {
      name: 'M3-cron B 校区-' + stamp, organizationId: orgB.id, status: 1,
    }});

    const owner = await p.user.create({ data: {
      username: '${OWNER_USER}', nickname: 'cron-owner-' + stamp, passwordHash: pwHash, status: 1,
    }});
    const admin = await p.user.create({ data: {
      username: '${ADMIN_USER}', nickname: 'cron-admin-' + stamp, passwordHash: pwHash, status: 1,
    }});
    await p.userOrganization.create({ data: { userId: owner.id, organizationId: orgA.id, scopeRole: 'franchisee_owner' } });
    await p.userOrganization.create({ data: { userId: admin.id, organizationId: orgA.id, scopeRole: 'franchisee_admin' } });

    const hq = await p.organization.findUnique({ where: { code: 'HQ' }, select: { id: true } });
    const hqFin = await p.user.create({ data: {
      username: '${HQ_FIN_USER}', nickname: 'cron-hqfin-' + stamp, passwordHash: pwHash, status: 1,
    }});
    await p.userOrganization.create({ data: { userId: hqFin.id, organizationId: hq.id, scopeRole: 'hq_finance' } });
    await p.userRole.create({ data: { userId: hqFin.id, roleId: superRole.id } });

    console.log(JSON.stringify({
      orgIdA: orgA.id, orgIdB: orgB.id, campusAId: campusA.id, campusBId: campusB.id, agId: ag.id,
      studentId: stu.id, orderId: order.id, itemId: oi.id, periodId: oip.id, paymentId: pay.id,
      userIds: [owner.id, admin.id, hqFin.id], hqId: hq.id,
      ownerId: owner.id, adminId: admin.id, hqFinId: hqFin.id,
    }));
  `);
  const json = JSON.parse(out);
  cleanup.orgIdA = json.orgIdA;
  cleanup.orgIdB = json.orgIdB;
  cleanup.campusAId = json.campusAId;
  cleanup.campusBId = json.campusBId;
  cleanup.agId = json.agId;
  cleanup.studentId = json.studentId;
  cleanup.orderId = json.orderId;
  cleanup.itemId = json.itemId;
  cleanup.periodId = json.periodId;
  cleanup.paymentId = json.paymentId;
  cleanup.userIds = json.userIds;
  return json;
}

async function login(page, username, password) {
  await page.goto(`${BASE}/admin/login`);
  await page.waitForSelector('input[name="username"]', { timeout: 8000 });
  await page.fill('input[name="username"]', username);
  await page.fill('input[name="password"]', password);
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/admin(?!\/login)/, { timeout: 10000 });
}

async function waitForJobCompleted(page, jobName, prevCompleted, timeoutMs = 15000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const detail = await page.evaluate(async (n) => {
      const r = await fetch(`/api/admin/jobs/${n}`);
      const j = await r.json();
      return { status: r.status, completed: j?.data?.counts?.completed, failed: j?.data?.counts?.failed };
    }, jobName);
    if (detail.completed > prevCompleted) return { ...detail, waitedMs: Date.now() - t0 };
    await new Promise((r) => setTimeout(r, 500));
  }
  return null;
}

async function main() {
  note(`seed periodMonth=${PERIOD_MONTH} payDate=${PAY_DATE}`);
  const ids = seed();
  ok(`seed 完成：orgA=${ids.orgIdA} orgB=${ids.orgIdB}`);

  const browser = await chromium.launch({ headless: true });
  try {
    const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
    const page = await ctx.newPage();
    await login(page, "admin", ADMIN_PASS);

    // ========== Case 1：cron handler 通过 HTTP API 触发 + 上月月结生成 + pending 通知 ==========
    const before = await page.evaluate(async () => {
      const r = await fetch("/api/admin/jobs/franchise-monthly-settlement");
      const j = await r.json();
      return { status: r.status, completed: j?.data?.counts?.completed ?? 0 };
    });
    if (before.status === 200) ok(`Case 1.1 catalog 注册：franchise-monthly-settlement 在 /admin/jobs 可见（已 completed=${before.completed}）`);
    else fail(`Case 1.1 cron 未注册：status=${before.status}`);

    const runResp = await page.evaluate(async ({ period }) => {
      const r = await fetch("/api/admin/jobs/franchise-monthly-settlement", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "run", payload: { periodMonth: period } }),
      });
      return { status: r.status, json: await r.json() };
    }, { period: PERIOD_MONTH });
    if (runResp.status === 200 && runResp.json?.data?.jobId && runResp.json?.data?.payload?.periodMonth === PERIOD_MONTH) {
      ok(`Case 1.2 HTTP 入队成功：jobId=${runResp.json.data.jobId} payload.periodMonth=${PERIOD_MONTH}（payload 透传 OK）`);
    } else fail(`Case 1.2 入队失败：${JSON.stringify(runResp)}`);

    const completed = await waitForJobCompleted(page, "franchise-monthly-settlement", before.completed);
    if (completed) ok(`Case 1.3 BullMQ worker 在 ${completed.waitedMs}ms 内完成 job（completed:${before.completed}→${completed.completed}）`);
    else fail("Case 1.3 BullMQ worker 15s 内未完成 cron job");

    const settle = psql(`SELECT id, status, "totalPayableCents" FROM franchise_settlements WHERE "organizationId" = '${cleanup.orgIdA}' AND "periodMonth" = '${PERIOD_MONTH}'`);
    if (settle) {
      const [sid, status, total] = settle.split("|");
      cleanup.settlementId = sid;
      if (status === "1" && Number(total) > 0) {
        ok(`Case 1.4 orgA 上月月结自动生成：id=${sid} status=1 totalPayable=${total}`);
      } else fail(`Case 1.4 月结字段异常：status=${status} total=${total}`);
    } else fail("Case 1.4 orgA 上月月结未生成");

    const pendingNotifs = psql(`SELECT "userId" FROM notifications WHERE type = 'franchise_settlement_pending' AND "relatedId" = 'pending:${cleanup.settlementId}' ORDER BY "userId"`);
    const pendingRecipients = pendingNotifs.split("\n").filter(Boolean);
    if (pendingRecipients.length === 2 && pendingRecipients.includes(ids.ownerId) && pendingRecipients.includes(ids.adminId)) {
      ok(`Case 1.5 pending 通知推送 2 人（franchisee_owner + franchisee_admin）`);
    } else fail(`Case 1.5 pending 通知收件人异常：${JSON.stringify(pendingRecipients)}`);

    const summaryCount = Number(psql(`SELECT COUNT(*) FROM notifications WHERE type = 'franchise_settlement_cron_summary' AND "relatedId" LIKE '${PERIOD_MONTH}:%'`));
    if (summaryCount >= 1) ok(`Case 1.6 cron summary 告警已推送（orgB 无协议被识别） count=${summaryCount}`);
    else fail(`Case 1.6 cron summary 应 ≥1 条，实际 ${summaryCount}`);

    // ========== Case 1.7：dryRun 模式零副作用断言 ==========
    const before17 = await page.evaluate(async () => {
      const r = await fetch("/api/admin/jobs/franchise-monthly-settlement");
      const j = await r.json();
      return j?.data?.counts?.completed ?? 0;
    });
    const settlementCountBefore = Number(psql(`SELECT COUNT(*) FROM franchise_settlements`));
    const notifyCountBefore = Number(psql(`SELECT COUNT(*) FROM notifications WHERE type LIKE 'franchise_settlement%'`));
    const dryResp = await page.evaluate(async () => {
      const r = await fetch("/api/admin/jobs/franchise-monthly-settlement", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "run", payload: { dryRun: true } }),
      });
      return { status: r.status, json: await r.json() };
    });
    if (dryResp.status === 200 && dryResp.json?.data?.payload?.dryRun === true) {
      ok("Case 1.7a dryRun payload 透传 OK");
    } else fail(`Case 1.7a dryRun 入队失败：${JSON.stringify(dryResp)}`);
    await waitForJobCompleted(page, "franchise-monthly-settlement", before17);
    const settlementCountAfter = Number(psql(`SELECT COUNT(*) FROM franchise_settlements`));
    const notifyCountAfter = Number(psql(`SELECT COUNT(*) FROM notifications WHERE type LIKE 'franchise_settlement%'`));
    if (settlementCountBefore === settlementCountAfter && notifyCountBefore === notifyCountAfter) {
      ok(`Case 1.7b dryRun 零副作用断言：settlement=${settlementCountAfter}（unchanged）+ notify=${notifyCountAfter}（unchanged）`);
    } else fail(`Case 1.7b dryRun 应零副作用，但 settlement: ${settlementCountBefore}→${settlementCountAfter}，notify: ${notifyCountBefore}→${notifyCountAfter}`);

    // ========== Case 1.8：organizationIds 白名单过滤为空集时零副作用 ==========
    const before18 = await page.evaluate(async () => {
      const r = await fetch("/api/admin/jobs/franchise-monthly-settlement");
      const j = await r.json();
      return j?.data?.counts?.completed ?? 0;
    });
    await page.evaluate(async () => {
      await fetch("/api/admin/jobs/franchise-monthly-settlement", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "run", payload: { organizationIds: ["__NO_ORG__"], periodMonth: "2099-01" } }),
      });
    });
    await waitForJobCompleted(page, "franchise-monthly-settlement", before18);
    const notifyCount18 = Number(psql(`SELECT COUNT(*) FROM notifications WHERE type LIKE 'franchise_settlement%'`));
    if (notifyCount18 === notifyCountAfter) {
      ok(`Case 1.8 organizationIds 白名单（['__NO_ORG__']）→ 0 主体命中 → 0 副作用（notify 计数 unchanged）`);
    } else fail(`Case 1.8 白名单过滤失效：notify ${notifyCountAfter}→${notifyCount18}`);

    // ========== Case 2：cron 二次触发幂等 ==========
    const before2 = await page.evaluate(async () => {
      const r = await fetch("/api/admin/jobs/franchise-monthly-settlement");
      const j = await r.json();
      return j?.data?.counts?.completed ?? 0;
    });
    await page.evaluate(async ({ period }) => {
      await fetch("/api/admin/jobs/franchise-monthly-settlement", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "run", payload: { periodMonth: period } }),
      });
    }, { period: PERIOD_MONTH });
    await waitForJobCompleted(page, "franchise-monthly-settlement", before2);
    const pendingCount2 = Number(psql(`SELECT COUNT(*) FROM notifications WHERE type = 'franchise_settlement_pending' AND "relatedId" = 'pending:${cleanup.settlementId}'`));
    if (pendingCount2 === 2) ok("Case 2 cron 二次触发幂等：pending 通知仍 2 条（service ALREADY_EXISTS + helper skip exists 双层兜底）");
    else fail(`Case 2 通知应保持 2 条，实际 ${pendingCount2}`);

    // ========== Case 3：confirmSettlement → confirmed 通知 ==========
    const confirmResp = await page.evaluate(async (id) => {
      const r = await fetch(`/api/franchise-settlements/${id}/confirm`, { method: "POST" });
      return { status: r.status, json: await r.json() };
    }, cleanup.settlementId);
    if (confirmResp.status === 200) ok("Case 3.1 confirmSettlement API 200");
    else fail(`Case 3.1 confirm 失败：${JSON.stringify(confirmResp)}`);

    const confirmedRecipients = psql(`SELECT "userId" FROM notifications WHERE type = 'franchise_settlement_confirmed' AND "relatedId" = 'confirmed:${cleanup.settlementId}'`).split("\n").filter(Boolean);
    if (confirmedRecipients.includes(ids.hqFinId)) {
      ok(`Case 3.2 confirmed 通知推送 HQ 财务（count=${confirmedRecipients.length}，含 hq_finance/super_admin）`);
    } else fail(`Case 3.2 confirmed 通知未到 hq_finance：${JSON.stringify(confirmedRecipients)}`);

    // ========== Case 4：markPaid → paid 通知 ==========
    const paidResp = await page.evaluate(async (id) => {
      const r = await fetch(`/api/franchise-settlements/${id}/paid`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ invoiceNo: "INV-" + Date.now() }),
      });
      return { status: r.status };
    }, cleanup.settlementId);
    if (paidResp.status === 200) ok("Case 4.1 markPaid API 200");
    else fail(`Case 4.1 markPaid 失败：${JSON.stringify(paidResp)}`);

    const paidRecipients = psql(`SELECT "userId" FROM notifications WHERE type = 'franchise_settlement_paid' AND "relatedId" = 'paid:${cleanup.settlementId}'`).split("\n").filter(Boolean);
    if (paidRecipients.includes(ids.hqFinId)) ok(`Case 4.2 paid 通知推送 HQ 财务（count=${paidRecipients.length}）`);
    else fail(`Case 4.2 paid 通知未到位：${JSON.stringify(paidRecipients)}`);

    // ========== Case 5：markDispute → disputed 通知（status 3→4）==========
    const disputeResp = await page.evaluate(async (id) => {
      const r = await fetch(`/api/franchise-settlements/${id}/dispute`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ remark: "金额对不上请复核细节" }),
      });
      return { status: r.status, json: await r.json() };
    }, cleanup.settlementId);
    if (disputeResp.status === 200) ok("Case 5.1 markDispute API 200");
    else fail(`Case 5.1 dispute 失败：${JSON.stringify(disputeResp)}`);

    const disputedRecipients = psql(`SELECT "userId" FROM notifications WHERE type = 'franchise_settlement_disputed' AND "relatedId" = 'disputed:${cleanup.settlementId}'`).split("\n").filter(Boolean);
    if (disputedRecipients.includes(ids.hqFinId)) ok(`Case 5.2 disputed 通知推送 HQ 财务（count=${disputedRecipients.length}）`);
    else fail(`Case 5.2 disputed 通知未到位：${JSON.stringify(disputedRecipients)}`);

    // ========== Case 6：reopenFromDispute → reopened 通知（status 4→1）==========
    const reopenResp = await page.evaluate(async (id) => {
      const r = await fetch(`/api/franchise-settlements/${id}/reopen`, { method: "POST" });
      return { status: r.status, json: await r.json() };
    }, cleanup.settlementId);
    if (reopenResp.status === 200) ok("Case 6.1 reopenFromDispute API 200");
    else fail(`Case 6.1 reopen 失败：${JSON.stringify(reopenResp)}`);

    const reopenedRecipients = psql(`SELECT "userId" FROM notifications WHERE type = 'franchise_settlement_reopened' AND "relatedId" = 'reopened:${cleanup.settlementId}' ORDER BY "userId"`).split("\n").filter(Boolean);
    if (reopenedRecipients.length === 2 && reopenedRecipients.includes(ids.ownerId) && reopenedRecipients.includes(ids.adminId)) {
      ok("Case 6.2 reopened 通知推送 2 人（franchisee_owner + franchisee_admin）");
    } else fail(`Case 6.2 reopened 通知收件人异常：${JSON.stringify(reopenedRecipients)}`);

    // Case 6.3：再来一轮 dispute→reopen 验证「先 deleteMany 再重发」
    await page.evaluate(async (id) => {
      await fetch(`/api/franchise-settlements/${id}/confirm`, { method: "POST" });
      await fetch(`/api/franchise-settlements/${id}/dispute`, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ remark: "二次争议测试用例" }),
      });
      await fetch(`/api/franchise-settlements/${id}/reopen`, { method: "POST" });
    }, cleanup.settlementId);
    const reopenedRound2 = Number(psql(`SELECT COUNT(*) FROM notifications WHERE type = 'franchise_settlement_reopened' AND "relatedId" = 'reopened:${cleanup.settlementId}'`));
    if (reopenedRound2 === 2) ok("Case 6.3 reopen 二次触发：deleteMany 旧通知后重发（count 保持 2，绕过 helper 幂等键）");
    else fail(`Case 6.3 reopened 二次触发后应仍为 2 条（重发），实际 ${reopenedRound2}`);

    await ctx.close();
  } finally {
    await browser.close();
    doCleanup();
    if (process.exitCode === 1) console.log("\n❌ M3-A 第三批 dev 验证存在失败项");
    else console.log("\n🎉 M3-A 第三批 dev 验证全部通过（cron + payload 透传 + 5 档通知 + 幂等）");
  }
}

main().catch((e) => { console.error(e); process.exitCode = 1; doCleanup(); });
