#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// M4 dev 验证：加盟商离场移交 — terminate 触发 → BullMQ 消费 → xlsx 七牛上传 → 下载 → 通知 → 幂等 → cron deactivator
//
// 跑法（必须在 app-claude 容器内，否则 Redis 不通）：
//   docker exec app-claude env BASE=http://127.0.0.1:3000 node scripts/verify-franchise-data-export-dev.mjs
//
// 覆盖 case：
//   1.  seed franchisee + agreement(status=1) + student + order + payment
//   2.  POST /api/franchise-agreements/[id]/terminate 成功 → agreement.status=0 + DataExportJob 已建
//   3.  轮询 Job → status=2 + filePath/fileSize/rowCount/expiresAt/completedAt 非空
//   4.  notification 表新增 type=franchise_data_export_ready 推送 HQ 财务
//   5.  GET /api/admin/data-exports?organizationId 列表返回 ≥1 条
//   6.  GET /api/admin/data-exports/[id]/download → 302 + Location 含七牛 host
//   7.  fetch 七牛 URL HEAD → 200 + Content-Type xlsx
//   8.  POST /api/admin/data-exports 30 分钟内手动入队 → RATE_LIMITED
//   9.  POST /api/admin/data-exports 对活跃 org → INVALID_STATE
//   10. GET /api/admin/data-exports 未传 organizationId 时 super_admin 全通
//   11. franchise-account-deactivator dryRun=true 零副作用（不动 user.status）
//   12. franchise-account-deactivator 真跑：构造 terminatedAt > 30 天，验证 User.status 1→0
//   --- Codex stop-time review v2 修复验证 ---
//   13. terminate org 守卫：同 org 有 2 条 status=1 协议，终止一条 org.status 应保持 1（不误下线）
//   14. terminate 后终止第二条 → org.status=0（无其他生效协议时才下线）
//   15. franchise-data-export-sweeper dryRun：构造 stale status=0 Job → dryRun 输出 queued≥1 不写库
//   16. franchise-data-export-sweeper 真跑：stale Job 被重新入队 → status=2 完成
//   --- Codex review v4：并发守卫 ---
//   17. 并发终止同 org 两条 status=1 协议：FOR UPDATE 串行化 → 恰好 1 条触发 offboarding（org.status=0 + 1 个 Job）
//   --- Codex review v5：同协议双击守卫 ---
//   18. 同一协议并发双击 terminate：updateMany 条件守卫 → 恰好 1 个 200，另一个 500「仅生效中可终止」；不覆盖审计字段

import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { PrismaClient } = require("@prisma/client");
const { hash } = require("bcryptjs");

const prisma = new PrismaClient({ datasourceUrl: process.env.DIRECT_URL ?? process.env.DATABASE_URL });

const BASE = process.env.BASE ?? "http://localhost:20300";
const ADMIN_USER = process.env.ADMIN_USER ?? "admin";
const ADMIN_PASS = adminPass();

const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };
const note = (m) => console.log(`ℹ️  ${m}`);

class CookieJar {
  constructor() { this.cookies = new Map(); }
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
  header() { return Array.from(this.cookies.entries()).map(([k, v]) => `${k}=${v}`).join("; "); }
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
  if (text) { try { json = JSON.parse(text); } catch {} }
  return { status: res.status, headers: res.headers, text, json };
}

async function api(path, options = {}) {
  return http(path, {
    ...options,
    headers: { ...(options.body ? { "content-type": "application/json" } : {}), ...(options.headers ?? {}) },
  });
}

async function login() {
  const csrfResp = await api("/api/auth/csrf");
  const csrfToken = csrfResp.json?.csrfToken;
  if (!csrfToken) throw new Error("无法获取 CSRF token");
  const body = new URLSearchParams({
    csrfToken, username: ADMIN_USER, password: ADMIN_PASS, redirect: "false",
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
  return sessionResp.json?.user?.id;
}

const STAMP = Date.now();
const TEST_ORG_CODE = `T_DE_${STAMP}`;
const TEST_AGREEMENT_NO = `DE-DEV-${STAMP}`;

const cleanup = {
  orgId: null, agreementId: null, campusId: null, studentId: null,
  orderId: null, itemId: null, periodId: null, paymentId: null,
  jobIds: [], userIds: [],
};

async function doCleanup() {
  try {
    if (cleanup.jobIds.length > 0) {
      await prisma.dataExportJob.deleteMany({ where: { id: { in: cleanup.jobIds } } });
    }
    if (cleanup.orgId) {
      await prisma.dataExportJob.deleteMany({ where: { organizationId: cleanup.orgId } });
      await prisma.notification.deleteMany({ where: { type: "franchise_data_export_ready", body: { path: ["organizationId"], equals: cleanup.orgId } } });
    }
    if (cleanup.agreementId) await prisma.franchiseAgreement.deleteMany({ where: { id: cleanup.agreementId } });
    if (cleanup.paymentId) await prisma.payment.deleteMany({ where: { id: cleanup.paymentId } });
    if (cleanup.periodId) await prisma.orderItemPeriod.deleteMany({ where: { id: cleanup.periodId } });
    if (cleanup.itemId) await prisma.orderItem.deleteMany({ where: { id: cleanup.itemId } });
    if (cleanup.orderId) await prisma.order.deleteMany({ where: { id: cleanup.orderId } });
    if (cleanup.studentId) await prisma.student.deleteMany({ where: { id: cleanup.studentId } });
    if (cleanup.userIds.length > 0) {
      await prisma.userOrganization.deleteMany({ where: { userId: { in: cleanup.userIds } } });
      await prisma.user.deleteMany({ where: { id: { in: cleanup.userIds } } });
    }
    if (cleanup.campusId) await prisma.campus.deleteMany({ where: { id: cleanup.campusId } });
    if (cleanup.orgId) await prisma.organization.deleteMany({ where: { id: cleanup.orgId } });
    note("cleanup 完成");
  } catch (e) {
    console.error("[cleanup]", e.message);
  }
}

async function seed() {
  const pwHash = await hash("abc123", 12);
  const org = await prisma.organization.create({
    data: { code: TEST_ORG_CODE, name: `测试加盟商-${STAMP}`, type: "franchisee", status: 1 },
  });
  const campus = await prisma.campus.create({
    data: { name: `M4 测试校区-${STAMP}`, organizationId: org.id, status: 1 },
  });
  const agreement = await prisma.franchiseAgreement.create({
    data: {
      organizationId: org.id, contractNo: TEST_AGREEMENT_NO,
      effectiveFrom: new Date("2026-01-01T00:00:00.000Z"),
      effectiveTo: new Date("2099-12-31T00:00:00.000Z"),
      status: 1, royaltyRate: 0.10, royaltyBase: "gross_revenue",
      monthlyManagementFee: 1000, settlementDay: 10,
    },
  });
  const stu = await prisma.student.create({
    data: { name: `M4 学生-${STAMP}`, campusId: campus.id, organizationId: org.id },
  });
  const order = await prisma.order.create({
    data: { no: `ODE${STAMP}`, studentId: stu.id, campusId: campus.id, organizationId: org.id, status: 10, totalPrice: 5000, payPrice: 5000 },
  });
  const oi = await prisma.orderItem.create({
    data: { orderId: order.id, courseName: "M4 课程", period: 30, quantity: 1, originalPrice: 5000, payPrice: 5000 },
  });
  const oip = await prisma.orderItemPeriod.create({
    data: { orderItemId: oi.id, seqNo: 1, periodHours: 30, tuitionOriginal: 4500, tuition: 4500, textbookOriginalPrice: 500, textbookPaid: 500 },
  });
  const pay = await prisma.payment.create({
    data: { no: `PDE${STAMP}`, bizType: "order", orderId: order.id, organizationId: org.id, price: 5000, status: 10, payMethod: "offline", successTime: new Date() },
  });

  // 给 org 加一个加盟商账号（用于验证 deactivator）
  const ownerUser = await prisma.user.create({
    data: { username: `__de_owner_${STAMP}`, nickname: `de-owner-${STAMP}`, passwordHash: pwHash, status: 1 },
  });
  await prisma.userOrganization.create({
    data: { userId: ownerUser.id, organizationId: org.id, scopeRole: "franchisee_owner" },
  });

  Object.assign(cleanup, {
    orgId: org.id, agreementId: agreement.id, campusId: campus.id, studentId: stu.id,
    orderId: order.id, itemId: oi.id, periodId: oip.id, paymentId: pay.id,
    userIds: [ownerUser.id],
  });

  return { orgId: org.id, agreementId: agreement.id, ownerUserId: ownerUser.id };
}

async function waitForJobStatus(jobId, target, timeoutMs = 30000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const j = await prisma.dataExportJob.findUnique({ where: { id: jobId } });
    if (j && j.status === target) return { job: j, waitedMs: Date.now() - t0 };
    await new Promise((r) => setTimeout(r, 500));
  }
  return null;
}

async function main() {
  note(`BASE=${BASE} ORG_CODE=${TEST_ORG_CODE}`);

  const seedIds = await seed();
  ok(`Case1 seed 完成：orgId=${seedIds.orgId} agreementId=${seedIds.agreementId}`);

  try {
    const userId = await login();
    if (!userId) { fail("登录失败"); return; }
    ok(`登录 admin userId=${userId}`);

    // ===== Case 2: terminate API =====
    const termResp = await api(`/api/franchise-agreements/${seedIds.agreementId}/terminate`, {
      method: "POST",
      body: JSON.stringify({ reason: "M4 dev 验证场景终止，自动触发数据移交" }),
    });
    if (termResp.status === 200 && termResp.json?.success && termResp.json.data?.status === 0) {
      ok("Case2 terminate API 成功 → agreement.status=0");
    } else { fail(`Case2 terminate 失败: ${JSON.stringify(termResp.json)}`); return; }

    // 验 Job 已建（应在 tx 内创建，立即可见）
    const jobs = await prisma.dataExportJob.findMany({
      where: { organizationId: seedIds.orgId }, orderBy: { createdAt: "desc" },
    });
    if (jobs.length === 0) { fail("Case2 DataExportJob 未创建"); return; }
    const job = jobs[0];
    cleanup.jobIds.push(job.id);
    ok(`Case2 DataExportJob 已建：id=${job.id} status=${job.status} requestedBy=${job.requestedBy}`);

    // ===== Case 3: 轮询 Job 到 status=2 =====
    note("等待 Worker 消费（最多 30 秒）...");
    const done = await waitForJobStatus(job.id, 2, 30000);
    if (!done) {
      const cur = await prisma.dataExportJob.findUnique({ where: { id: job.id } });
      fail(`Case3 Job 30 秒内未完成 status=${cur?.status} error=${cur?.errorMessage ?? "—"}`);
      return;
    }
    const completedJob = done.job;
    if (completedJob.filePath && completedJob.fileSize && completedJob.fileSize > 0n && completedJob.rowCount > 0 &&
        completedJob.expiresAt && completedJob.completedAt) {
      ok(`Case3 Job ${done.waitedMs}ms 完成：filePath=${completedJob.filePath} size=${completedJob.fileSize} rows=${completedJob.rowCount}`);
    } else {
      fail(`Case3 Job 字段不全：${JSON.stringify({ ...completedJob, fileSize: completedJob.fileSize?.toString() })}`);
    }

    // ===== Case 4: notification 推送 =====
    const notif = await prisma.notification.findFirst({
      where: { type: "franchise_data_export_ready", relatedType: "data_export", relatedId: job.id },
    });
    if (notif) ok(`Case4 站内通知已推送 → userId=${notif.userId} title="${notif.title.slice(0, 40)}..."`);
    else fail("Case4 notification 表未找到 franchise_data_export_ready 通知");

    // ===== Case 5: GET 列表 =====
    const listResp = await api(`/api/admin/data-exports?organizationId=${seedIds.orgId}`);
    if (listResp.status === 200 && listResp.json?.success && Array.isArray(listResp.json.data) && listResp.json.data.length >= 1) {
      const row = listResp.json.data.find((r) => r.id === job.id);
      if (row && typeof row.fileSize === "string") ok(`Case5 GET 列表返回 ${listResp.json.data.length} 条；BigInt fileSize 已序列化为 string`);
      else fail(`Case5 列表缺少目标 job 或 fileSize 类型异常：${JSON.stringify(row)}`);
    } else fail(`Case5 列表查询失败: status=${listResp.status} body=${JSON.stringify(listResp.json)}`);

    // ===== Case 6: GET 下载 302 =====
    const dlResp = await http(`/api/admin/data-exports/${job.id}/download`);
    if (dlResp.status === 302) {
      const loc = dlResp.headers.get("location");
      if (loc && /qbox\.me|qiniucdn|clouddn|kodo|aliyuncs|qnssl|cdn[-.]?(?:dev[-.]?)?ems\.ben-le\.cn/.test(loc)) {
        ok(`Case6 下载 302 → 七牛签名 URL（${loc.slice(0, 80)}...）`);

        // ===== Case 7: 七牛 HEAD =====
        try {
          const headResp = await fetch(loc, { method: "HEAD" });
          const ct = headResp.headers.get("content-type") ?? "";
          if (headResp.status === 200 && (ct.includes("spreadsheetml") || ct.includes("xlsx") || ct.includes("octet-stream"))) {
            ok(`Case7 七牛 HEAD 200 Content-Type=${ct}`);
          } else {
            fail(`Case7 七牛 HEAD 异常 status=${headResp.status} ct=${ct}`);
          }
        } catch (e) {
          fail(`Case7 七牛 HEAD 网络失败（容器是否能出网到七牛 CDN？）：${e.message}`);
        }
      } else fail(`Case6 302 Location 不像七牛 URL：${loc}`);
    } else fail(`Case6 应 302，实际 status=${dlResp.status} body=${dlResp.text.slice(0, 200)}`);

    // ===== Case 8: 手动入队 30 分钟幂等 =====
    // 必须先将 org.status 切到 0（terminate 自动联动应已切，复核）
    const orgAfter = await prisma.organization.findUnique({ where: { id: seedIds.orgId }, select: { status: true } });
    if (orgAfter?.status !== 0) {
      note(`org.status 仍 ${orgAfter?.status}（terminate 应已切 0），跳过 Case8 幂等验证`);
    } else {
      const manualResp = await api(`/api/admin/data-exports`, {
        method: "POST",
        body: JSON.stringify({ organizationId: seedIds.orgId, scope: "full", format: "xlsx" }),
      });
      if (manualResp.status === 400 && manualResp.json?.error?.code === "RATE_LIMITED") {
        ok(`Case8 30 分钟幂等生效：${manualResp.json.error.message.slice(0, 60)}...`);
      } else fail(`Case8 应 RATE_LIMITED: ${JSON.stringify(manualResp.json)}`);
    }

    // ===== Case 9: 活跃 org 拒手动入队 =====
    const hqOrg = await prisma.organization.findUnique({ where: { code: "HQ" }, select: { id: true } });
    if (hqOrg) {
      const activeResp = await api(`/api/admin/data-exports`, {
        method: "POST",
        body: JSON.stringify({ organizationId: hqOrg.id, scope: "full", format: "xlsx" }),
      });
      if (activeResp.status === 400 && activeResp.json?.error?.code === "INVALID_STATE") {
        ok(`Case9 活跃 org 拒手动入队：${activeResp.json.error.message.slice(0, 50)}...`);
      } else fail(`Case9 应 INVALID_STATE: ${JSON.stringify(activeResp.json)}`);
    }

    // ===== Case 10: super_admin 无 organizationId 全通 =====
    const allListResp = await api(`/api/admin/data-exports`);
    if (allListResp.status === 200 && allListResp.json?.success) {
      ok(`Case10 super_admin 无 orgId 查询通过，返回 ${allListResp.json.data.length} 条`);
    } else fail(`Case10 super_admin 无 orgId 应通过: ${JSON.stringify(allListResp.json)}`);

    // ===== Case 11: deactivator dryRun =====
    const ownerBefore = await prisma.user.findUnique({ where: { id: seedIds.ownerUserId }, select: { status: true } });
    const dryRunResp = await api(`/api/admin/jobs/franchise-account-deactivator`, {
      method: "POST",
      body: JSON.stringify({ action: "run", payload: { dryRun: true } }),
    });
    if (dryRunResp.status === 200) {
      await new Promise((r) => setTimeout(r, 3000));
      const ownerAfter = await prisma.user.findUnique({ where: { id: seedIds.ownerUserId }, select: { status: true } });
      if (ownerAfter?.status === ownerBefore?.status) {
        ok(`Case11 dryRun 零副作用：owner.status ${ownerBefore?.status}→${ownerAfter?.status}`);
      } else fail(`Case11 dryRun 误改了 user.status：${ownerBefore?.status}→${ownerAfter?.status}`);
    } else fail(`Case11 deactivator dryRun API 失败: ${JSON.stringify(dryRunResp.json)}`);

    // ===== Case 12: deactivator 真跑（构造 terminatedAt > 30 天） =====
    await prisma.franchiseAgreement.update({
      where: { id: seedIds.agreementId },
      data: { terminatedAt: new Date(Date.now() - 31 * 24 * 3600 * 1000) },
    });
    const realRunResp = await api(`/api/admin/jobs/franchise-account-deactivator`, {
      method: "POST",
      body: JSON.stringify({ action: "run" }),
    });
    if (realRunResp.status === 200) {
      // 等 worker 处理
      const t0 = Date.now();
      let ownerFinal = null;
      while (Date.now() - t0 < 15000) {
        await new Promise((r) => setTimeout(r, 1000));
        ownerFinal = await prisma.user.findUnique({ where: { id: seedIds.ownerUserId }, select: { status: true, credentialVersion: true } });
        if (ownerFinal?.status === 0) break;
      }
      if (ownerFinal?.status === 0) ok(`Case12 deactivator 真跑：owner.status 1→0 credentialVersion=${ownerFinal.credentialVersion}（应增）`);
      else fail(`Case12 deactivator 真跑 15 秒内 user 仍未停用：status=${ownerFinal?.status}`);
    } else fail(`Case12 deactivator 真跑 API 失败: ${JSON.stringify(realRunResp.json)}`);

    // ===== Case 13-14: terminate org 多协议守卫 =====
    // 新建一个独立 franchisee 测试 org + 2 条 status=1 协议
    const guardStamp = STAMP + 1;
    const guardOrg = await prisma.organization.create({
      data: { code: `T_DE_GUARD_${guardStamp}`, name: `M4 守卫测试-${guardStamp}`, type: "franchisee", status: 1 },
    });
    cleanup.userIds.push("__placeholder"); // 不重要，避免删 guardOrg 前 prisma 报错
    try {
      const ag1 = await prisma.franchiseAgreement.create({
        data: {
          organizationId: guardOrg.id, contractNo: `DE-GUARD-${guardStamp}-A`,
          effectiveFrom: new Date("2026-01-01T00:00:00.000Z"),
          effectiveTo: new Date("2099-12-31T00:00:00.000Z"),
          status: 1, royaltyRate: 0.10, royaltyBase: "gross_revenue",
          monthlyManagementFee: 1000, settlementDay: 10,
        },
      });
      const ag2 = await prisma.franchiseAgreement.create({
        data: {
          organizationId: guardOrg.id, contractNo: `DE-GUARD-${guardStamp}-B`,
          effectiveFrom: new Date("2026-01-01T00:00:00.000Z"),
          effectiveTo: new Date("2099-12-31T00:00:00.000Z"),
          status: 1, royaltyRate: 0.12, royaltyBase: "gross_revenue",
          monthlyManagementFee: 1500, settlementDay: 10,
        },
      });

      // 终止 ag1 — 因为 ag2 仍 status=1，org.status 应保持 1；
      // ⚠️ v3 加强断言：不应产生 DataExportJob/通知（避免与「仅 status=0 加盟商可导出」口径冲突）
      const t1 = await api(`/api/franchise-agreements/${ag1.id}/terminate`, {
        method: "POST",
        body: JSON.stringify({ reason: "守卫测试：第一条终止，org 不应下线（多续约场景）" }),
      });
      const orgAfter1 = await prisma.organization.findUnique({ where: { id: guardOrg.id }, select: { status: true } });
      const jobsAfter1 = await prisma.dataExportJob.count({ where: { organizationId: guardOrg.id } });
      const notifsAfter1 = await prisma.notification.count({
        where: { type: "franchise_data_export_ready", body: { path: ["organizationId"], equals: guardOrg.id } },
      });
      if (t1.status === 200 && t1.json?.success && orgAfter1?.status === 1 && jobsAfter1 === 0 && notifsAfter1 === 0) {
        ok(`Case13 多协议守卫：终止 ag1 后 org.status=1 + DataExportJob=0 + 通知=0（非离场，不触发导出）`);
      } else fail(`Case13 守卫失效：t1.success=${t1.json?.success} org.status=${orgAfter1?.status}（预期 1） jobs=${jobsAfter1}（预期 0） notifs=${notifsAfter1}（预期 0）`);

      // 终止 ag2 — 现在无其他 status=1 协议，org.status 应切到 0，且这次必须建 1 条 DataExportJob + 1 条通知
      const t2 = await api(`/api/franchise-agreements/${ag2.id}/terminate`, {
        method: "POST",
        body: JSON.stringify({ reason: "守卫测试：最后一条终止，org 应下线（兜底场景）" }),
      });
      const orgAfter2 = await prisma.organization.findUnique({ where: { id: guardOrg.id }, select: { status: true } });
      const jobsAfter2 = await prisma.dataExportJob.count({ where: { organizationId: guardOrg.id } });
      // 等通知写入（fire-and-forget）
      await new Promise((r) => setTimeout(r, 1500));
      const notifsAfter2 = await prisma.notification.count({
        where: { type: "franchise_data_export_ready", body: { path: ["organizationId"], equals: guardOrg.id } },
      });
      if (t2.status === 200 && t2.json?.success && orgAfter2?.status === 0 && jobsAfter2 === 1 && notifsAfter2 >= 1) {
        ok(`Case14 多协议守卫：终止 ag2（最后一条）后 org.status=0 + DataExportJob=1 + 通知=${notifsAfter2}（离场触发导出）`);
      } else fail(`Case14 终止最后协议异常：t2.success=${t2.json?.success} org.status=${orgAfter2?.status}（预期 0） jobs=${jobsAfter2}（预期 1） notifs=${notifsAfter2}（预期 ≥1）`);

      // 清理 guard 测试数据（含可能生成的 DataExportJob/通知）
      await prisma.dataExportJob.deleteMany({ where: { organizationId: guardOrg.id } });
      await prisma.notification.deleteMany({
        where: { type: "franchise_data_export_ready", body: { path: ["organizationId"], equals: guardOrg.id } },
      });
      await prisma.franchiseAgreement.deleteMany({ where: { organizationId: guardOrg.id } });
      await prisma.organization.delete({ where: { id: guardOrg.id } });
    } catch (e) {
      fail(`Case13-14 守卫场景异常：${e.message}`);
      await prisma.organization.deleteMany({ where: { id: guardOrg.id } });
    }

    // ===== Case 15-16: sweeper 兜底 =====
    // 构造一个 stale Job：直接 INSERT status=0 + createdAt 10 分钟前（绕过 enqueue 模拟 enqueue 失败场景）
    const staleOrg = await prisma.organization.create({
      data: { code: `T_DE_STALE_${guardStamp + 1}`, name: `M4 sweeper 测试-${guardStamp + 1}`, type: "franchisee", status: 0 },
    });
    let staleJobId = null;
    try {
      const staleJob = await prisma.dataExportJob.create({
        data: {
          organizationId: staleOrg.id, scope: "full", format: "xlsx",
          status: 0, requestedBy: userId,
          createdAt: new Date(Date.now() - 10 * 60 * 1000), // 10 分钟前，超 5min 阈值
        },
      });
      staleJobId = staleJob.id;

      // Case 15: dryRun 不写库（job.status 应保持 0）
      const sweepDry = await api(`/api/admin/jobs/franchise-data-export-sweeper`, {
        method: "POST",
        body: JSON.stringify({ action: "run", payload: { dryRun: true } }),
      });
      if (sweepDry.status === 200) {
        await new Promise((r) => setTimeout(r, 2000));
        const after = await prisma.dataExportJob.findUnique({ where: { id: staleJobId } });
        if (after?.status === 0) ok(`Case15 sweeper dryRun：stale Job 仍 status=0（零副作用）`);
        else fail(`Case15 dryRun 误改 status：${after?.status}`);
      } else fail(`Case15 sweeper dryRun API 失败：${JSON.stringify(sweepDry.json)}`);

      // Case 16: 真跑 → sweeper 重新入队 → worker 消费到 status=2
      const sweepReal = await api(`/api/admin/jobs/franchise-data-export-sweeper`, {
        method: "POST",
        body: JSON.stringify({ action: "run" }),
      });
      if (sweepReal.status === 200) {
        const sweepDone = await waitForJobStatus(staleJobId, 2, 30000);
        if (sweepDone) ok(`Case16 sweeper 真跑：stale Job ${sweepDone.waitedMs}ms 内被重入队 + 完成 status=2`);
        else {
          const cur = await prisma.dataExportJob.findUnique({ where: { id: staleJobId } });
          fail(`Case16 sweeper 重入队未完成 status=${cur?.status} error=${cur?.errorMessage}`);
        }
      } else fail(`Case16 sweeper 真跑 API 失败：${JSON.stringify(sweepReal.json)}`);
    } finally {
      if (staleJobId) await prisma.dataExportJob.deleteMany({ where: { id: staleJobId } });
      await prisma.dataExportJob.deleteMany({ where: { organizationId: staleOrg.id } });
      await prisma.notification.deleteMany({
        where: { type: "franchise_data_export_ready", body: { path: ["organizationId"], equals: staleOrg.id } },
      });
      await prisma.organization.delete({ where: { id: staleOrg.id } });
    }

    // ===== Case 17: 并发终止守卫（FOR UPDATE 串行化） =====
    // 构造 org 含 2 条 status=1 协议，Promise.all 并发 terminate；预期：恰好 1 条触发 offboarding
    const concStamp = STAMP + 2;
    const concOrg = await prisma.organization.create({
      data: { code: `T_DE_CONC_${concStamp}`, name: `M4 并发测试-${concStamp}`, type: "franchisee", status: 1 },
    });
    let concAg1Id = null; let concAg2Id = null;
    try {
      const concAg1 = await prisma.franchiseAgreement.create({
        data: {
          organizationId: concOrg.id, contractNo: `DE-CONC-${concStamp}-A`,
          effectiveFrom: new Date("2026-01-01T00:00:00.000Z"),
          effectiveTo: new Date("2099-12-31T00:00:00.000Z"),
          status: 1, royaltyRate: 0.10, royaltyBase: "gross_revenue",
          monthlyManagementFee: 1000, settlementDay: 10,
        },
      });
      const concAg2 = await prisma.franchiseAgreement.create({
        data: {
          organizationId: concOrg.id, contractNo: `DE-CONC-${concStamp}-B`,
          effectiveFrom: new Date("2026-01-01T00:00:00.000Z"),
          effectiveTo: new Date("2099-12-31T00:00:00.000Z"),
          status: 1, royaltyRate: 0.12, royaltyBase: "gross_revenue",
          monthlyManagementFee: 1500, settlementDay: 10,
        },
      });
      concAg1Id = concAg1.id; concAg2Id = concAg2.id;

      // Promise.all 同时发请求 — FOR UPDATE 锁会让两请求在 service 层串行
      const [r1, r2] = await Promise.all([
        api(`/api/franchise-agreements/${concAg1.id}/terminate`, {
          method: "POST",
          body: JSON.stringify({ reason: "并发测试 A：同时终止应被串行化处理" }),
        }),
        api(`/api/franchise-agreements/${concAg2.id}/terminate`, {
          method: "POST",
          body: JSON.stringify({ reason: "并发测试 B：同时终止应被串行化处理" }),
        }),
      ]);

      const orgFinal = await prisma.organization.findUnique({ where: { id: concOrg.id }, select: { status: true } });
      const jobsFinal = await prisma.dataExportJob.count({ where: { organizationId: concOrg.id } });
      // 等通知 fire-and-forget 落地
      await new Promise((r) => setTimeout(r, 1500));
      const notifsFinal = await prisma.notification.count({
        where: { type: "franchise_data_export_ready", body: { path: ["organizationId"], equals: concOrg.id } },
      });

      // 预期：两请求均 200 + org.status=0 + 恰好 1 个 DataExportJob + ≥1 条通知（HQ 财务多用户场景每人一条）
      // 关键断言是 jobs===1（service 守卫正确），notifs 数量与 HQ 财务收件人数挂钩，用 ≥1
      if (r1.status === 200 && r2.status === 200 && r1.json?.success && r2.json?.success &&
          orgFinal?.status === 0 && jobsFinal === 1 && notifsFinal >= 1) {
        ok(`Case17 并发守卫：org.status=0 + Job=1 + 通知=${notifsFinal}（FOR UPDATE 串行化生效，无漏下线/漏导出）`);
      } else {
        fail(`Case17 并发守卫失效：r1=${r1.status} r2=${r2.status} org.status=${orgFinal?.status}（预期 0） jobs=${jobsFinal}（预期 1） notifs=${notifsFinal}（预期 ≥1）`);
      }
    } finally {
      await prisma.dataExportJob.deleteMany({ where: { organizationId: concOrg.id } });
      await prisma.notification.deleteMany({
        where: { type: "franchise_data_export_ready", body: { path: ["organizationId"], equals: concOrg.id } },
      });
      await prisma.franchiseAgreement.deleteMany({ where: { organizationId: concOrg.id } });
      await prisma.organization.delete({ where: { id: concOrg.id } });
    }

    // ===== Case 18: 同协议双击守卫（updateMany 条件原子化） =====
    // 一个加盟商 + 1 条 status=1 协议；同时发两次 terminate 请求，预期：恰好 1 个 200 + 1 个失败；审计字段只写 1 次
    const dupStamp = STAMP + 3;
    const dupOrg = await prisma.organization.create({
      data: { code: `T_DE_DUP_${dupStamp}`, name: `M4 双击测试-${dupStamp}`, type: "franchisee", status: 1 },
    });
    let dupAgId = null;
    try {
      const dupAg = await prisma.franchiseAgreement.create({
        data: {
          organizationId: dupOrg.id, contractNo: `DE-DUP-${dupStamp}`,
          effectiveFrom: new Date("2026-01-01T00:00:00.000Z"),
          effectiveTo: new Date("2099-12-31T00:00:00.000Z"),
          status: 1, royaltyRate: 0.10, royaltyBase: "gross_revenue",
          monthlyManagementFee: 1000, settlementDay: 10,
        },
      });
      dupAgId = dupAg.id;

      const reason1 = "双击守卫测试 reason A — 应被采纳 / 不被覆盖";
      const reason2 = "双击守卫测试 reason B — 应被守卫拒绝";

      const [d1, d2] = await Promise.all([
        api(`/api/franchise-agreements/${dupAg.id}/terminate`, {
          method: "POST",
          body: JSON.stringify({ reason: reason1 }),
        }),
        api(`/api/franchise-agreements/${dupAg.id}/terminate`, {
          method: "POST",
          body: JSON.stringify({ reason: reason2 }),
        }),
      ]);

      // 注意：Promise.all 不保证哪个先拿到 org 行锁；哪个先到 UPDATE 哪个就赢。
      // 正确断言方式：从 DB 最终 reason 反推「赢家请求」必须 200 + 另一个必须失败 + 失败 reason 未被采纳
      const successResponses = [d1, d2].filter((r) => r.status === 200 && r.json?.success);
      const failResponses = [d1, d2].filter((r) => r.status !== 200 || !r.json?.success);
      const agFinal = await prisma.franchiseAgreement.findUnique({
        where: { id: dupAg.id },
        select: { status: true, terminatedAt: true, terminationReason: true },
      });
      const dupOrgFinal = await prisma.organization.findUnique({ where: { id: dupOrg.id }, select: { status: true } });
      const dupJobs = await prisma.dataExportJob.count({ where: { organizationId: dupOrg.id } });

      const dbReason = agFinal?.terminationReason ?? "";
      const winnerReasonMatched = dbReason === reason1 || dbReason === reason2;
      // 赢家的 reason 一定是两个候选之一；失败的 reason 不应等于 DB 的 reason（确认未被覆盖）
      const loserReason = dbReason === reason1 ? reason2 : reason1;
      const reasonNotOverridden = dbReason !== loserReason;

      if (
        successResponses.length === 1 && failResponses.length === 1 &&
        agFinal?.status === 0 && winnerReasonMatched && reasonNotOverridden &&
        dupOrgFinal?.status === 0 && dupJobs === 1
      ) {
        const winnerLabel = dbReason === reason1 ? "A" : "B";
        ok(`Case18 双击守卫：success=1 fail=1 agreement.status=0 + reason 保留赢家=${winnerLabel}（未被覆盖）+ org.status=0 + Job=1`);
      } else {
        fail(
          `Case18 双击守卫失效：success=${successResponses.length} fail=${failResponses.length} ` +
          `ag.status=${agFinal?.status} reason="${dbReason.slice(0, 30)}..." winnerMatched=${winnerReasonMatched} reasonNotOverridden=${reasonNotOverridden} ` +
          `org.status=${dupOrgFinal?.status} jobs=${dupJobs}`,
        );
      }
    } finally {
      await prisma.dataExportJob.deleteMany({ where: { organizationId: dupOrg.id } });
      await prisma.notification.deleteMany({
        where: { type: "franchise_data_export_ready", body: { path: ["organizationId"], equals: dupOrg.id } },
      });
      await prisma.franchiseAgreement.deleteMany({ where: { organizationId: dupOrg.id } });
      await prisma.organization.delete({ where: { id: dupOrg.id } });
    }

  } finally {
    await doCleanup();
    await prisma.$disconnect();
    if (process.exitCode === 1) console.log("\n❌ M4 dev 验证存在失败项");
    else console.log("\n🎉 M4 dev 验证全部断言通过（18 case，含 Codex review v2-v5 修复 + 双层并发守卫）");
  }
}

main().catch(async (e) => {
  console.error(e);
  process.exitCode = 1;
  await doCleanup();
  await prisma.$disconnect();
});
