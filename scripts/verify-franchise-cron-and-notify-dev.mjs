#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// P2 dev 验证：
//   1. 非法 periodMonth 手动 payload 会被 cron handler 拒绝，且不生成脏月结
//   2. ALREADY_EXISTS 分支会在缺失 pending 通知时补发，重复触发不重复发送
//   3. 超长 Organization.name 不会导致 Notification.title 超 200 字符
//   4. 既有月结状态机通知链路仍可用
//
// 推荐跑法（容器内直连应用，避免 Colima 宿主机端口转发影响）：
//   docker exec app-claude env BASE=http://127.0.0.1:3000 node scripts/verify-franchise-cron-and-notify-dev.mjs

import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { PrismaClient } = require("@prisma/client");
const { hash } = require("bcryptjs");

const prisma = new PrismaClient({ datasourceUrl: process.env.DIRECT_URL ?? process.env.DATABASE_URL });

const BASE = process.env.BASE ?? "http://localhost:20300";
const ADMIN_USER = process.env.ADMIN_USER ?? "admin";
const ADMIN_PASS = adminPass();
const JOB_NAME = "franchise-monthly-settlement";

const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };
const note = (m) => console.log(`ℹ️  ${m}`);

class CookieJar {
  constructor() {
    this.cookies = new Map();
  }

  store(headers) {
    const lines = typeof headers.getSetCookie === "function"
      ? headers.getSetCookie()
      : (headers.get("set-cookie") ? [headers.get("set-cookie")] : []);
    for (const line of lines) {
      const first = line.split(";")[0];
      const idx = first.indexOf("=");
      if (idx > 0) this.cookies.set(first.slice(0, idx), first.slice(idx + 1));
    }
  }

  header() {
    return Array.from(this.cookies.entries()).map(([k, v]) => `${k}=${v}`).join("; ");
  }
}

const jar = new CookieJar();

async function http(path, options = {}) {
  const headers = { ...(options.headers ?? {}) };
  const cookie = jar.header();
  if (cookie) headers.cookie = cookie;
  const res = await fetch(`${BASE}${path}`, { redirect: "manual", ...options, headers });
  jar.store(res.headers);
  const text = await res.text();
  let json = null;
  if (text) {
    try { json = JSON.parse(text); } catch {}
  }
  return { status: res.status, headers: res.headers, text, json };
}

async function api(path, options = {}) {
  const res = await http(path, {
    ...options,
    headers: {
      ...(options.body ? { "content-type": "application/json" } : {}),
      ...(options.headers ?? {}),
    },
  });
  if (!res.json) throw new Error(`API ${path} 返回非 JSON：status=${res.status} body=${res.text.slice(0, 200)}`);
  return res;
}

async function login() {
  const csrfResp = await api("/api/auth/csrf");
  const csrfToken = csrfResp.json?.csrfToken;
  if (!csrfToken) throw new Error("无法获取 CSRF token");
  const body = new URLSearchParams({
    csrfToken,
    username: ADMIN_USER,
    password: ADMIN_PASS,
    redirect: "false",
    callbackUrl: `${BASE}/admin`,
  });
  const loginResp = await http("/api/auth/callback/credentials", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body,
  });
  if (![200, 302].includes(loginResp.status)) {
    throw new Error(`登录失败：status=${loginResp.status} body=${loginResp.text.slice(0, 200)}`);
  }
  const sessionResp = await api("/api/auth/session");
  const userId = sessionResp.json?.user?.id;
  if (!userId) throw new Error(`登录后未拿到 session.user.id：${JSON.stringify(sessionResp.json)}`);
  return { userId };
}

async function jobDetail() {
  const res = await api(`/api/admin/jobs/${JOB_NAME}`);
  if (res.status !== 200) throw new Error(`读取任务详情失败：${JSON.stringify(res.json)}`);
  return res.json.data;
}

async function runJob(payload) {
  const res = await api(`/api/admin/jobs/${JOB_NAME}`, {
    method: "POST",
    body: JSON.stringify({ action: "run", payload }),
  });
  if (res.status !== 200 || !res.json?.data?.jobId) {
    throw new Error(`任务入队失败：${JSON.stringify(res.json)}`);
  }
  return res.json.data.jobId;
}

async function waitForJobInList(jobId, listName, timeoutMs = 20000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const detail = await jobDetail();
    const list = detail[listName] ?? [];
    const found = list.find((j) => String(j.id) === String(jobId));
    if (found) return { detail, job: found, waitedMs: Date.now() - t0 };
    await new Promise((r) => setTimeout(r, 500));
  }
  return null;
}

async function waitForRejectedCount(prevCounts, timeoutMs = 20000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const detail = await jobDetail();
    if (
      (detail.counts?.failed ?? 0) > (prevCounts.failed ?? 0) ||
      (detail.counts?.delayed ?? 0) > (prevCounts.delayed ?? 0)
    ) {
      return { detail, waitedMs: Date.now() - t0 };
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  return null;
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
const FRANCHISE_ADMIN_USER = `__e2e_cron_admin_${STAMP}`;
const HQ_FIN_USER = `__e2e_cron_hqfin_${STAMP}`;

const cleanup = {
  orgIdA: null, orgIdB: null, campusAId: null, campusBId: null, agId: null,
  studentId: null, orderId: null, itemId: null, periodId: null, paymentId: null,
  userIds: [], settlementId: null,
};

async function doCleanup() {
  try {
    if (cleanup.settlementId) {
      await prisma.notification.deleteMany({
        where: {
          relatedType: "franchise_settlement",
          relatedId: {
            in: [
              `pending:${cleanup.settlementId}`,
              `confirmed:${cleanup.settlementId}`,
              `paid:${cleanup.settlementId}`,
              `disputed:${cleanup.settlementId}`,
              `reopened:${cleanup.settlementId}`,
            ],
          },
        },
      });
      await prisma.franchiseSettlement.deleteMany({ where: { id: cleanup.settlementId } });
    }
    if (cleanup.orgIdA) await prisma.franchiseSettlement.deleteMany({ where: { organizationId: cleanup.orgIdA } });
    if (cleanup.agId) await prisma.franchiseAgreement.deleteMany({ where: { id: cleanup.agId } });
    if (cleanup.paymentId) await prisma.payment.deleteMany({ where: { id: cleanup.paymentId } });
    if (cleanup.periodId) await prisma.orderItemPeriod.deleteMany({ where: { id: cleanup.periodId } });
    if (cleanup.itemId) await prisma.orderItem.deleteMany({ where: { id: cleanup.itemId } });
    if (cleanup.orderId) await prisma.order.deleteMany({ where: { id: cleanup.orderId } });
    if (cleanup.studentId) await prisma.student.deleteMany({ where: { id: cleanup.studentId } });
    await prisma.notification.deleteMany({
      where: { type: "franchise_settlement_cron_summary", relatedId: { startsWith: `${PERIOD_MONTH}:` } },
    });
    if (cleanup.userIds.length > 0) {
      await prisma.notification.deleteMany({ where: { userId: { in: cleanup.userIds } } });
      await prisma.userOrganization.deleteMany({ where: { userId: { in: cleanup.userIds } } });
      await prisma.userRole.deleteMany({ where: { userId: { in: cleanup.userIds } } });
      await prisma.userCampus.deleteMany({ where: { userId: { in: cleanup.userIds } } });
      await prisma.user.deleteMany({ where: { id: { in: cleanup.userIds } } });
    }
    if (cleanup.campusAId) await prisma.campus.deleteMany({ where: { id: cleanup.campusAId } });
    if (cleanup.campusBId) await prisma.campus.deleteMany({ where: { id: cleanup.campusBId } });
    if (cleanup.orgIdA) await prisma.organization.deleteMany({ where: { id: cleanup.orgIdA } });
    if (cleanup.orgIdB) await prisma.organization.deleteMany({ where: { id: cleanup.orgIdB } });
    note("cleanup 完成");
  } catch (e) {
    console.error("[cleanup]", e.message);
  }
}

async function seed() {
  const pwHash = await hash("abc123", 12);
  const superRole = await prisma.role.findFirst({ where: { code: "super_admin" }, select: { id: true } });
  if (!superRole) throw new Error("NO_SUPER_ROLE");

  const orgA = await prisma.organization.create({
    data: { code: TEST_ORG_A, name: "长".repeat(200), type: "franchisee", status: 1 },
  });
  const campusA = await prisma.campus.create({
    data: { name: `M3-cron A 校区-${STAMP}`, organizationId: orgA.id, status: 1 },
  });
  const ag = await prisma.franchiseAgreement.create({
    data: {
      organizationId: orgA.id,
      contractNo: `CRON-A-${STAMP}`,
      effectiveFrom: new Date(`${PERIOD_MONTH}-01T00:00:00.000Z`),
      effectiveTo: new Date("2099-12-31T00:00:00.000Z"),
      status: 1,
      royaltyRate: 0.10,
      royaltyBase: "gross_revenue",
      monthlyManagementFee: 1000,
      settlementDay: 10,
    },
  });
  const stu = await prisma.student.create({
    data: { name: `M3-cron 学生-${STAMP}`, campusId: campusA.id, organizationId: orgA.id },
  });
  const order = await prisma.order.create({
    data: {
      no: `OCRON${STAMP}`,
      studentId: stu.id,
      campusId: campusA.id,
      organizationId: orgA.id,
      status: 10,
      totalPrice: 5000,
      payPrice: 5000,
    },
  });
  const oi = await prisma.orderItem.create({
    data: {
      orderId: order.id,
      courseName: "cron 课程",
      period: 30,
      quantity: 1,
      originalPrice: 5000,
      payPrice: 5000,
    },
  });
  const oip = await prisma.orderItemPeriod.create({
    data: {
      orderItemId: oi.id,
      seqNo: 1,
      periodHours: 30,
      tuitionOriginal: 4500,
      tuition: 4500,
      textbookOriginalPrice: 500,
      textbookPaid: 500,
    },
  });
  const pay = await prisma.payment.create({
    data: {
      no: `PCRON${STAMP}`,
      bizType: "order",
      orderId: order.id,
      organizationId: orgA.id,
      price: 5000,
      status: 10,
      payMethod: "offline",
      successTime: new Date(PAY_DATE),
    },
  });

  const orgB = await prisma.organization.create({
    data: { code: TEST_ORG_B, name: `M3-cron B 无协议-${STAMP}`, type: "franchisee", status: 1 },
  });
  const campusB = await prisma.campus.create({
    data: { name: `M3-cron B 校区-${STAMP}`, organizationId: orgB.id, status: 1 },
  });

  const owner = await prisma.user.create({
    data: { username: OWNER_USER, nickname: `cron-owner-${STAMP}`, passwordHash: pwHash, status: 1 },
  });
  const franchiseAdmin = await prisma.user.create({
    data: { username: FRANCHISE_ADMIN_USER, nickname: `cron-admin-${STAMP}`, passwordHash: pwHash, status: 1 },
  });

  const hq = await prisma.organization.findUnique({ where: { code: "HQ" }, select: { id: true } });
  if (!hq) throw new Error("NO_HQ_ORG");
  const hqFin = await prisma.user.create({
    data: { username: HQ_FIN_USER, nickname: `cron-hqfin-${STAMP}`, passwordHash: pwHash, status: 1 },
  });
  await prisma.userOrganization.create({ data: { userId: hqFin.id, organizationId: hq.id, scopeRole: "hq_finance" } });
  await prisma.userRole.create({ data: { userId: hqFin.id, roleId: superRole.id } });

  Object.assign(cleanup, {
    orgIdA: orgA.id,
    orgIdB: orgB.id,
    campusAId: campusA.id,
    campusBId: campusB.id,
    agId: ag.id,
    studentId: stu.id,
    orderId: order.id,
    itemId: oi.id,
    periodId: oip.id,
    paymentId: pay.id,
    userIds: [owner.id, franchiseAdmin.id, hqFin.id],
  });

  return {
    orgIdA: orgA.id,
    orgIdB: orgB.id,
    ownerId: owner.id,
    adminId: franchiseAdmin.id,
    hqFinId: hqFin.id,
  };
}

async function notificationUserIds(where) {
  const rows = await prisma.notification.findMany({ where, select: { userId: true }, orderBy: { userId: "asc" } });
  return rows.map((r) => r.userId).filter(Boolean);
}

async function main() {
  note(`seed periodMonth=${PERIOD_MONTH} payDate=${PAY_DATE}`);
  const ids = await seed();
  ok(`seed 完成：orgA=${ids.orgIdA} orgB=${ids.orgIdB}`);

  try {
    const session = await login();
    ok(`HTTP 登录成功：admin userId=${session.userId}`);

    const detail = await jobDetail();
    if (detail.schedule?.cron === "0 2 1 * *") ok("Case 1.1 catalog 注册：cron='0 2 1 * *'");
    else fail(`Case 1.1 catalog schedule 异常：${JSON.stringify(detail.schedule)}`);

    const beforeInvalid = await jobDetail();
    await runJob({ periodMonth: "2026-13", organizationIds: [ids.orgIdA] });
    const invalidRejected = await waitForRejectedCount(beforeInvalid.counts ?? {});
    if (invalidRejected) {
      ok(
        `Case 1.2 非法 periodMonth 被 handler 拒绝，` +
        `failed ${beforeInvalid.counts.failed}→${invalidRejected.detail.counts.failed} / ` +
        `delayed ${beforeInvalid.counts.delayed}→${invalidRejected.detail.counts.delayed}`,
      );
    } else {
      fail("Case 1.2 非法 periodMonth 未进入 failed/delayed 队列");
    }
    const dirtyCount = await prisma.franchiseSettlement.count({ where: { periodMonth: { in: ["2026-13", "2026-00"] } } });
    if (dirtyCount === 0) ok("Case 1.3 非法 periodMonth 未写入脏月结");
    else fail(`Case 1.3 发现非法 periodMonth 脏数据：count=${dirtyCount}`);

    // organizationIds 白名单含 orgA+orgB（满足 Codex v8 手动守卫；orgB 无协议触发 Case 2.8 summary，不污染其他真实主体）
    const firstJobId = await runJob({ periodMonth: PERIOD_MONTH, organizationIds: [ids.orgIdA, ids.orgIdB] });
    const firstDone = await waitForJobInList(firstJobId, "recentCompleted");
    if (firstDone) ok(`Case 2.1 首次 cron 在 ${firstDone.waitedMs}ms 内完成`);
    else fail("Case 2.1 首次 cron 未完成");

    const settle = await prisma.franchiseSettlement.findUnique({
      where: { organizationId_periodMonth: { organizationId: cleanup.orgIdA, periodMonth: PERIOD_MONTH } },
      select: { id: true, status: true, totalPayableCents: true },
    });
    if (settle) {
      cleanup.settlementId = settle.id;
      if (settle.status === 1 && Number(settle.totalPayableCents) > 0) {
        ok(`Case 2.2 orgA 月结生成：id=${settle.id} status=1 totalPayable=${settle.totalPayableCents}`);
      } else {
        fail(`Case 2.2 月结字段异常：status=${settle.status} total=${settle.totalPayableCents}`);
      }
    } else fail("Case 2.2 orgA 月结未生成");

    const pendingBeforeAuth = await prisma.notification.count({
      where: { type: "franchise_settlement_pending", body: { path: ["settlementId"], equals: cleanup.settlementId } },
    });
    if (pendingBeforeAuth === 0) ok("Case 2.3 首次生成时无加盟商收件人，pending 通知缺失场景已构造");
    else fail(`Case 2.3 预期 pending 缺失，实际 ${pendingBeforeAuth}`);

    for (const [userId, scopeRole] of [[ids.ownerId, "franchisee_owner"], [ids.adminId, "franchisee_admin"]]) {
      const authResp = await api("/api/user-organizations", {
        method: "POST",
        body: JSON.stringify({ userId, organizationId: ids.orgIdA, scopeRole }),
      });
      if (authResp.status !== 200) throw new Error(`授权 ${scopeRole} 失败：${JSON.stringify(authResp.json)}`);
    }
    ok("Case 2.4 已通过 HTTP API 给 orgA 增加 franchisee_owner/admin 收件人");

    const refillJobId = await runJob({ periodMonth: PERIOD_MONTH, organizationIds: [ids.orgIdA] });
    const refillDone = await waitForJobInList(refillJobId, "recentCompleted");
    if (refillDone) ok("Case 2.5 ALREADY_EXISTS 分支完成并执行 pending 补发检查");
    else fail("Case 2.5 ALREADY_EXISTS 补发 job 未完成");

    const pendingRecipients = await notificationUserIds({
      type: "franchise_settlement_pending",
      body: { path: ["settlementId"], equals: cleanup.settlementId },
    });
    if (pendingRecipients.length === 2 && pendingRecipients.includes(ids.ownerId) && pendingRecipients.includes(ids.adminId)) {
      ok("Case 2.6 缺失 pending 通知已补发给 2 个加盟商角色");
    } else fail(`Case 2.6 pending 补发收件人异常：${JSON.stringify(pendingRecipients)}`);

    const repeatJobId = await runJob({ periodMonth: PERIOD_MONTH, organizationIds: [ids.orgIdA] });
    const repeatDone = await waitForJobInList(repeatJobId, "recentCompleted");
    if (!repeatDone) { fail(`Case 2.7 重复触发 job ${repeatJobId} 在 20s 内未完成 — 验证终止以防误通过`); return; }
    const pendingAfterRepeat = await prisma.notification.count({
      where: { type: "franchise_settlement_pending", body: { path: ["settlementId"], equals: cleanup.settlementId } },
    });
    if (pendingAfterRepeat === 2) ok("Case 2.7 ALREADY_EXISTS 再次触发保持幂等，pending 仍为 2 条");
    else fail(`Case 2.7 pending 应保持 2 条，实际 ${pendingAfterRepeat}`);

    const summaryCount = await prisma.notification.count({
      where: { type: "franchise_settlement_cron_summary", relatedId: { startsWith: `${PERIOD_MONTH}:` } },
    });
    if (summaryCount >= 1) ok(`Case 2.8 cron summary 告警已推送（orgB 无协议） count=${summaryCount}`);
    else fail(`Case 2.8 cron summary 应 ≥1 条，实际 ${summaryCount}`);

    const settlementCountBefore = await prisma.franchiseSettlement.count();
    const notifyCountBefore = await prisma.notification.count({ where: { type: { startsWith: "franchise_settlement" } } });
    const dryJobId = await runJob({ dryRun: true });
    const dryDone = await waitForJobInList(dryJobId, "recentCompleted");
    if (dryDone) ok("Case 3.1 dryRun 完成");
    else fail("Case 3.1 dryRun 未完成");
    const settlementCountAfter = await prisma.franchiseSettlement.count();
    const notifyCountAfter = await prisma.notification.count({ where: { type: { startsWith: "franchise_settlement" } } });
    if (settlementCountBefore === settlementCountAfter && notifyCountBefore === notifyCountAfter) {
      ok("Case 3.2 dryRun 零副作用断言通过");
    } else fail(`Case 3.2 dryRun 应零副作用，但 settlement: ${settlementCountBefore}→${settlementCountAfter}，notify: ${notifyCountBefore}→${notifyCountAfter}`);

    const confirmResp = await api(`/api/franchise-settlements/${cleanup.settlementId}/confirm`, { method: "POST" });
    if (confirmResp.status === 200) ok("Case 4.1 confirmSettlement API 200");
    else fail(`Case 4.1 confirm 失败：${JSON.stringify(confirmResp.json)}`);

    const confirmedRecipients = await notificationUserIds({
      type: "franchise_settlement_confirmed",
      relatedId: `confirmed:${cleanup.settlementId}`,
    });
    if (confirmedRecipients.includes(ids.hqFinId)) ok(`Case 4.2 confirmed 通知推送 HQ 财务（count=${confirmedRecipients.length}）`);
    else fail(`Case 4.2 confirmed 通知未到 hq_finance：${JSON.stringify(confirmedRecipients)}`);

    // Case 4.3：守卫 — settlement 已 status=2，删一条 pending 模拟丢失后 cron 不应补发过期 pending
    // 三段式防误通过：① 前置 pending=2（Case 2.6 已建） ② 删除断言 1（删除真生效） ③ status=2 断言（守卫前置条件正确） ④ cron 后仍 1（守卫拦截补发）
    const pendingBeforeGuard = await prisma.notification.count({
      where: { type: "franchise_settlement_pending", body: { path: ["settlementId"], equals: cleanup.settlementId } },
    });
    if (pendingBeforeGuard !== 2) { fail(`Case 4.3 前置失败：删除前 pending 应=2，实际 ${pendingBeforeGuard}`); return; }
    const settlementBeforeGuard = await prisma.franchiseSettlement.findUnique({
      where: { id: cleanup.settlementId }, select: { status: true },
    });
    if (settlementBeforeGuard?.status !== 2) { fail(`Case 4.3 前置失败：settlement.status 应=2，实际 ${settlementBeforeGuard?.status}`); return; }
    const deleted = await prisma.notification.deleteMany({
      where: {
        userId: ids.ownerId,
        type: "franchise_settlement_pending",
        body: { path: ["settlementId"], equals: cleanup.settlementId },
      },
    });
    if (deleted.count !== 1) { fail(`Case 4.3 前置失败：应删 1 条 owner pending，实际 ${deleted.count}`); return; }
    const pendingAfterDelete = await prisma.notification.count({
      where: { type: "franchise_settlement_pending", body: { path: ["settlementId"], equals: cleanup.settlementId } },
    });
    if (pendingAfterDelete !== 1) { fail(`Case 4.3 前置失败：删除后 pending 应=1，实际 ${pendingAfterDelete}`); return; }
    const guardJobId = await runJob({ periodMonth: PERIOD_MONTH, organizationIds: [ids.orgIdA] });
    const guardDone = await waitForJobInList(guardJobId, "recentCompleted");
    if (!guardDone) { fail(`Case 4.3 守卫 job ${guardJobId} 在 20s 内未完成 — 验证终止以防误通过（worker 挂或 redis 不通）`); return; }
    const pendingAfterGuard = await prisma.notification.count({
      where: { type: "franchise_settlement_pending", body: { path: ["settlementId"], equals: cleanup.settlementId } },
    });
    const ownerRefilled = await prisma.notification.count({
      where: { userId: ids.ownerId, type: "franchise_settlement_pending", body: { path: ["settlementId"], equals: cleanup.settlementId } },
    });
    if (pendingAfterGuard === 1 && ownerRefilled === 0) {
      ok("Case 4.3 status≠1 守卫生效：confirm 后删 owner pending → cron ALREADY_EXISTS 未回补（pending=1, owner=0）");
    } else fail(`Case 4.3 守卫失效：预期 pending=1 owner=0，实际 pending=${pendingAfterGuard} owner=${ownerRefilled}`);

    const paidResp = await api(`/api/franchise-settlements/${cleanup.settlementId}/paid`, {
      method: "POST",
      body: JSON.stringify({ invoiceNo: `INV-${Date.now()}` }),
    });
    if (paidResp.status === 200) ok("Case 5.1 markPaid API 200");
    else fail(`Case 5.1 markPaid 失败：${JSON.stringify(paidResp.json)}`);

    const paidRecipients = await notificationUserIds({
      type: "franchise_settlement_paid",
      relatedId: `paid:${cleanup.settlementId}`,
    });
    if (paidRecipients.includes(ids.hqFinId)) ok(`Case 5.2 paid 通知推送 HQ 财务（count=${paidRecipients.length}）`);
    else fail(`Case 5.2 paid 通知未到位：${JSON.stringify(paidRecipients)}`);

    const disputeResp = await api(`/api/franchise-settlements/${cleanup.settlementId}/dispute`, {
      method: "POST",
      body: JSON.stringify({ remark: "金额对不上请复核细节" }),
    });
    if (disputeResp.status === 200) ok("Case 6.1 markDispute API 200");
    else fail(`Case 6.1 dispute 失败：${JSON.stringify(disputeResp.json)}`);

    const disputedRecipients = await notificationUserIds({
      type: "franchise_settlement_disputed",
      relatedId: `disputed:${cleanup.settlementId}`,
    });
    if (disputedRecipients.includes(ids.hqFinId)) ok(`Case 6.2 disputed 通知推送 HQ 财务（count=${disputedRecipients.length}）`);
    else fail(`Case 6.2 disputed 通知未到位：${JSON.stringify(disputedRecipients)}`);

    const reopenResp = await api(`/api/franchise-settlements/${cleanup.settlementId}/reopen`, { method: "POST" });
    if (reopenResp.status === 200) ok("Case 7.1 reopenFromDispute API 200");
    else fail(`Case 7.1 reopen 失败：${JSON.stringify(reopenResp.json)}`);

    const reopenedRecipients = await notificationUserIds({
      type: "franchise_settlement_reopened",
      relatedId: `reopened:${cleanup.settlementId}`,
    });
    if (reopenedRecipients.length === 2 && reopenedRecipients.includes(ids.ownerId) && reopenedRecipients.includes(ids.adminId)) {
      ok("Case 7.2 reopened 通知推送 2 人（franchisee_owner + franchisee_admin）");
    } else fail(`Case 7.2 reopened 通知收件人异常：${JSON.stringify(reopenedRecipients)}`);

    await api(`/api/franchise-settlements/${cleanup.settlementId}/confirm`, { method: "POST" });
    await api(`/api/franchise-settlements/${cleanup.settlementId}/dispute`, {
      method: "POST",
      body: JSON.stringify({ remark: "二次争议测试用例" }),
    });
    await api(`/api/franchise-settlements/${cleanup.settlementId}/reopen`, { method: "POST" });
    const reopenedRound2 = await prisma.notification.count({
      where: { type: "franchise_settlement_reopened", relatedId: `reopened:${cleanup.settlementId}` },
    });
    if (reopenedRound2 === 2) ok("Case 7.3 reopen 二次触发：deleteMany 旧通知后重发，count 保持 2");
    else fail(`Case 7.3 reopened 二次触发后应仍为 2 条，实际 ${reopenedRound2}`);

    const titleRows = await prisma.notification.findMany({
      where: {
        relatedType: "franchise_settlement",
        relatedId: {
          in: [
            `pending:${cleanup.settlementId}`,
            `confirmed:${cleanup.settlementId}`,
            `paid:${cleanup.settlementId}`,
            `disputed:${cleanup.settlementId}`,
            `reopened:${cleanup.settlementId}`,
          ],
        },
      },
      select: { title: true },
    });
    const maxTitleLength = Math.max(0, ...titleRows.map((r) => r.title.length));
    if (maxTitleLength <= 200) ok(`Case 8 超长 Organization.name 通知标题长度安全：max=${maxTitleLength}`);
    else fail(`Case 8 通知标题超过 200 字符：max=${maxTitleLength}`);
  } finally {
    await doCleanup();
    await prisma.$disconnect();
    if (process.exitCode === 1) console.log("\n❌ P2 dev 验证存在失败项");
    else console.log("\n🎉 P2 dev 验证全部通过（cron payload + ALREADY_EXISTS 补通知 + 标题截断 + 通知链路）");
  }
}

main().catch(async (e) => {
  console.error(e);
  process.exitCode = 1;
  await doCleanup();
  await prisma.$disconnect();
});
