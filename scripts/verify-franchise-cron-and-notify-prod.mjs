#!/usr/bin/env node
// P2 prod smoke：
//   1. 非法 periodMonth 手动 payload 被 cron handler 拒绝
//   2. ALREADY_EXISTS 分支在 pending 通知缺失时补发，重复触发不重复发送
//   3. 200 字符 Organization.name 不会让 Notification.title 超过 200
//
// 跑法：node scripts/verify-franchise-cron-and-notify-prod.mjs

import { execSync } from "node:child_process";

const BASE = process.env.BASE ?? "https://ems.ben-le.cn";
const ADMIN_USER = process.env.ADMIN_USER ?? "admin";
const ADMIN_PASS = process.env.ADMIN_PASS ?? "abc123abc";
const JOB_NAME = "franchise-monthly-settlement";

const VPS_HOST = process.env.VPS_HOST ?? "ems.ben-le.cn";
const VPS_USER = process.env.VPS_USER ?? "deploy";
const VPS_PORT = process.env.VPS_PORT ?? "22";
const APP_CONTAINER = process.env.APP_CONTAINER ?? "app-claude";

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

function ssh(cmd) {
  return execSync(`ssh -p ${VPS_PORT} ${VPS_USER}@${VPS_HOST} ${JSON.stringify(cmd)}`, { encoding: "utf8" }).trim();
}

function remotePrismaExec(script) {
  const wrapped = `const { PrismaClient } = require('@prisma/client');
  const p = new PrismaClient();
  (async () => { ${script} await p.$disconnect(); })().catch(e => { console.error('ERR:'+e.message+'\\n'+e.stack); process.exit(1); });`;
  const b64 = Buffer.from(wrapped).toString("base64");
  return ssh(`docker exec ${APP_CONTAINER} node -e "eval(Buffer.from('${b64}','base64').toString())"`);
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

async function waitForJobInList(jobId, listName, timeoutMs = 25000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const detail = await jobDetail();
    const list = detail[listName] ?? [];
    const found = list.find((j) => String(j.id) === String(jobId));
    if (found) return { detail, job: found, waitedMs: Date.now() - t0 };
    await new Promise((r) => setTimeout(r, 700));
  }
  return null;
}

async function waitForRejectedCount(prevCounts, timeoutMs = 25000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const detail = await jobDetail();
    if (
      (detail.counts?.failed ?? 0) > (prevCounts.failed ?? 0) ||
      (detail.counts?.delayed ?? 0) > (prevCounts.delayed ?? 0)
    ) {
      return { detail, waitedMs: Date.now() - t0 };
    }
    await new Promise((r) => setTimeout(r, 700));
  }
  return null;
}

async function myNotifications(type) {
  const res = await api(`/api/notifications?type=${encodeURIComponent(type)}&page=1&pageSize=50`);
  if (res.status !== 200) throw new Error(`读取通知失败：${JSON.stringify(res.json)}`);
  return res.json?.data?.items ?? [];
}

const STAMP = Date.now();
const TEST_CODE = `P2_SMOKE_${STAMP}`;
const PERIOD_MONTH = (() => {
  const now = new Date();
  const sh = new Date(now.toLocaleString("en-US", { timeZone: "Asia/Shanghai" }));
  const lastMonthYear = sh.getMonth() === 0 ? sh.getFullYear() - 1 : sh.getFullYear();
  const lastMonth1 = sh.getMonth() === 0 ? 12 : sh.getMonth();
  return `${lastMonthYear}-${String(lastMonth1).padStart(2, "0")}`;
})();

const cleanup = {
  orgId: null,
  agreementId: null,
  settlementId: null,
  userOrganizationId: null,
};

function cleanupRemote() {
  if (!cleanup.orgId && !cleanup.settlementId) return;
  try {
    remotePrismaExec(`
      const orgId = ${JSON.stringify(cleanup.orgId)};
      const settlementId = ${JSON.stringify(cleanup.settlementId)};
      const agreementId = ${JSON.stringify(cleanup.agreementId)};
      const userOrganizationId = ${JSON.stringify(cleanup.userOrganizationId)};
      if (settlementId) {
        await p.notification.deleteMany({ where: { relatedType: 'franchise_settlement', relatedId: { in: ['pending:' + settlementId, 'confirmed:' + settlementId, 'paid:' + settlementId, 'disputed:' + settlementId, 'reopened:' + settlementId] } } });
        await p.franchiseSettlement.deleteMany({ where: { id: settlementId } });
      }
      if (orgId) {
        await p.notification.deleteMany({ where: { relatedType: 'franchise_settlement', body: { path: ['organizationId'], equals: orgId } } }).catch(() => {});
        await p.franchiseSettlement.deleteMany({ where: { organizationId: orgId } });
      }
      if (userOrganizationId) await p.userOrganization.deleteMany({ where: { id: userOrganizationId } });
      if (agreementId) await p.franchiseAgreement.deleteMany({ where: { id: agreementId } });
      if (orgId) await p.organization.deleteMany({ where: { id: orgId } });
    `);
    note("prod smoke 临时数据清理完成");
  } catch (e) {
    console.error("[cleanup]", e.message);
  }
}

async function main() {
  const session = await login();
  ok(`Case 1 prod admin HTTP 登录成功：userId=${session.userId}`);

  try {
    const detail = await jobDetail();
    if (detail.schedule?.cron === "0 2 1 * *") ok(`Case 2 catalog 注册：cron='0 2 1 * *' schedule.tz=${detail.schedule?.tz}`);
    else fail(`Case 2 catalog 不可见或 schedule 异常：${JSON.stringify(detail.schedule)}`);

    if (detail.manualTriggerable === true) ok("Case 3 manualTriggerable=true");
    else fail("Case 3 manualTriggerable 应为 true");

    const beforeInvalid = await jobDetail();
    await runJob({ periodMonth: "2026-13", organizationIds: ["__NO_ORG__"] });
    const invalidRejected = await waitForRejectedCount(beforeInvalid.counts ?? {});
    if (invalidRejected) {
      ok(
        `Case 4 非法 periodMonth payload 被 handler 拒绝，` +
        `failed ${beforeInvalid.counts.failed}→${invalidRejected.detail.counts.failed} / ` +
        `delayed ${beforeInvalid.counts.delayed}→${invalidRejected.detail.counts.delayed}`,
      );
    } else {
      fail("Case 4 非法 periodMonth 未进入 failed/delayed 队列");
    }

    const orgResp = await api("/api/organizations", {
      method: "POST",
      body: JSON.stringify({
        code: TEST_CODE,
        name: "长".repeat(200),
        type: "franchisee",
        status: 1,
      }),
    });
    if (orgResp.status !== 200 || !orgResp.json?.data?.id) throw new Error(`创建临时 org 失败：${JSON.stringify(orgResp.json)}`);
    cleanup.orgId = orgResp.json.data.id;
    ok(`Case 5.1 创建临时超长名称加盟商：${cleanup.orgId}`);

    const agResp = await api("/api/franchise-agreements", {
      method: "POST",
      body: JSON.stringify({
        organizationId: cleanup.orgId,
        contractNo: `P2-${STAMP}`,
        effectiveFrom: `${PERIOD_MONTH}-01T00:00:00.000Z`,
        effectiveTo: "2099-12-31T00:00:00.000Z",
        status: 1,
        royaltyRate: 0.1,
        royaltyBase: "gross_revenue",
        monthlyManagementFee: 1000,
        settlementDay: 10,
      }),
    });
    if (agResp.status !== 200 || !agResp.json?.data?.id) throw new Error(`创建临时 agreement 失败：${JSON.stringify(agResp.json)}`);
    cleanup.agreementId = agResp.json.data.id;
    ok(`Case 5.2 创建临时生效加盟协议：${cleanup.agreementId}`);

    const genResp = await api("/api/franchise-settlements", {
      method: "POST",
      body: JSON.stringify({ organizationId: cleanup.orgId, periodMonth: PERIOD_MONTH, force: false }),
    });
    if (genResp.status !== 200 || !genResp.json?.data?.id) throw new Error(`生成临时 settlement 失败：${JSON.stringify(genResp.json)}`);
    cleanup.settlementId = genResp.json.data.id;
    ok(`Case 5.3 生成临时 settlement 成功且超长名称未导致通知写库异常：${cleanup.settlementId}`);

    const authResp = await api("/api/user-organizations", {
      method: "POST",
      body: JSON.stringify({ userId: session.userId, organizationId: cleanup.orgId, scopeRole: "franchisee_owner" }),
    });
    if (authResp.status !== 200 || !authResp.json?.data?.id) throw new Error(`创建临时用户授权失败：${JSON.stringify(authResp.json)}`);
    cleanup.userOrganizationId = authResp.json.data.id;
    ok("Case 5.4 生成 settlement 后再增加收件人，构造 pending 缺失场景");

    const refillJobId = await runJob({ periodMonth: PERIOD_MONTH, organizationIds: [cleanup.orgId] });
    const refillDone = await waitForJobInList(refillJobId, "recentCompleted");
    if (refillDone) ok("Case 6.1 ALREADY_EXISTS 补通知 job 完成");
    else fail("Case 6.1 ALREADY_EXISTS 补通知 job 未完成");

    const pending1 = (await myNotifications("franchise_settlement_pending"))
      .filter((n) => n?.body?.settlementId === cleanup.settlementId);
    if (pending1.length === 1) ok("Case 6.2 pending 缺失后已补发给当前 admin");
    else fail(`Case 6.2 pending 补发数量异常：${pending1.length}`);

    const repeatJobId = await runJob({ periodMonth: PERIOD_MONTH, organizationIds: [cleanup.orgId] });
    const repeatDone = await waitForJobInList(repeatJobId, "recentCompleted");
    if (!repeatDone) { fail(`Case 6.3 重复触发 job ${repeatJobId} 在 25s 内未完成 — 验证终止以防误通过`); return; }
    const pending2 = (await myNotifications("franchise_settlement_pending"))
      .filter((n) => n?.body?.settlementId === cleanup.settlementId);
    if (pending2.length === 1) ok("Case 6.3 ALREADY_EXISTS 重复触发保持幂等，pending 仍 1 条");
    else fail(`Case 6.3 pending 应保持 1 条，实际 ${pending2.length}`);

    const titleLength = pending2[0]?.title?.length ?? 0;
    if (titleLength > 0 && titleLength <= 200) ok(`Case 7 超长 Organization.name 的 pending 标题长度安全：len=${titleLength}`);
    else fail(`Case 7 pending 标题长度异常：len=${titleLength}`);

    const before = await jobDetail();
    const dryJobId = await runJob({ dryRun: true });
    const dryDone = await waitForJobInList(dryJobId, "recentCompleted");
    const after = await jobDetail();
    if (dryDone && after.counts.completed >= before.counts.completed) ok("Case 8 dryRun worker 健康，零副作用通路完成");
    else fail("Case 8 dryRun worker 未完成");
  } finally {
    cleanupRemote();
    if (process.exitCode === 1) console.log("\n❌ P2 prod smoke 存在失败项");
    else console.log("\n🎉 P2 prod smoke 全部通过（payload 校验 + ALREADY_EXISTS 补通知 + 标题长度）");
  }
}

main().catch((e) => { console.error(e); process.exitCode = 1; cleanupRemote(); });
