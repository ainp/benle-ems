#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// P2 prod smoke：
//   1. 非法 periodMonth 手动 payload 被 cron handler 拒绝
//   2. ALREADY_EXISTS 分支在 pending 通知缺失时补发，重复触发不重复发送
//   3. 200 字符 Organization.name 不会让 Notification.title 超过 200
//
// 跑法：node scripts/verify-franchise-cron-and-notify-prod.mjs

import { execSync } from "node:child_process";

const BASE = process.env.BASE ?? "https://ems.ben-le.cn";
const ADMIN_USER = process.env.ADMIN_USER ?? "admin";
const ADMIN_PASS = adminPass();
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
  const p = new PrismaClient({ datasourceUrl: process.env.DIRECT_URL ?? process.env.DATABASE_URL });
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
  // 三层 cleanup 保障 prod 零残留：
  //   (1) 硬删 Notification/Settlement/UserOrganization/Agreement/Organization
  //   (2) 二次校验：再次查询确认全部 count=0
  //   (3) 任一失败 → process.exitCode=1（smoke 报红） + 把残留 ID 打到日志便于人工清理
  // Why: 上一版只 console.error 就返回，cleanup 失败仍报"smoke 通过"，定时 cron `0 2 1 * *`
  //      会扫到 type=franchisee+status=1+activeAgreement 的测试加盟商真生成月结。
  try {
    const out = remotePrismaExec(`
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
      // 二次校验：所有 ID 都应查无
      const leftover = {
        org: orgId ? await p.organization.count({ where: { id: orgId } }) : 0,
        agreement: agreementId ? await p.franchiseAgreement.count({ where: { id: agreementId } }) : 0,
        userOrg: userOrganizationId ? await p.userOrganization.count({ where: { id: userOrganizationId } }) : 0,
        settlement: settlementId ? await p.franchiseSettlement.count({ where: { id: settlementId } }) : 0,
        orgSettlements: orgId ? await p.franchiseSettlement.count({ where: { organizationId: orgId } }) : 0,
      };
      console.log('CLEANUP_LEFTOVER=' + JSON.stringify(leftover));
    `);
    const m = out.match(/CLEANUP_LEFTOVER=(\{.*\})/);
    if (!m) {
      process.exitCode = 1;
      console.error(`❌ [cleanup] 未能解析 leftover 校验输出 — 残留风险，请人工核查 orgId=${cleanup.orgId} agreementId=${cleanup.agreementId} settlementId=${cleanup.settlementId} userOrganizationId=${cleanup.userOrganizationId}`);
      return;
    }
    const leftover = JSON.parse(m[1]);
    const totalLeft = Object.values(leftover).reduce((a, b) => a + Number(b), 0);
    if (totalLeft > 0) {
      process.exitCode = 1;
      console.error(`❌ [cleanup] 残留未清干净 ${JSON.stringify(leftover)} — 请人工到 prod DB 删除 orgId=${cleanup.orgId} agreementId=${cleanup.agreementId} settlementId=${cleanup.settlementId} userOrganizationId=${cleanup.userOrganizationId}`);
      return;
    }
    note("prod smoke 临时数据清理 + 二次校验完成（无残留）");
  } catch (e) {
    process.exitCode = 1;
    console.error(`❌ [cleanup] 执行失败：${e.message}`);
    console.error(`❌ [cleanup] 残留待人工清理：orgId=${cleanup.orgId} agreementId=${cleanup.agreementId} settlementId=${cleanup.settlementId} userOrganizationId=${cleanup.userOrganizationId}`);
    console.error(`❌ [cleanup] 同时定时 cron 触达兜底 — 加盟协议可能仍 status=1，请立即跑：curl -X POST ${BASE}/api/franchise-agreements/${cleanup.agreementId}/terminate -d '{"reason":"prod smoke cleanup 失败兜底终止"}'`);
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
    // 三段兜底 cleanup（无论 try 是否抛错都跑）：
    //   ① HTTP 软删：terminate 协议 + 撤销 UserOrganization — 即便 hard cleanup 失败，
    //      定时 cron `0 2 1 * *` 因无生效协议也扫不到，admin 也不挂 franchisee_owner
    //   ② SSH+Prisma 硬删：物理删除全部测试记录
    //   ③ 二次校验 + 残留时 process.exitCode=1
    await softCleanupViaHttp();
    cleanupRemote();
    if (process.exitCode === 1) console.log("\n❌ P2 prod smoke 存在失败项");
    else console.log("\n🎉 P2 prod smoke 全部通过（payload 校验 + ALREADY_EXISTS 补通知 + 标题长度）");
  }
}

async function softCleanupViaHttp() {
  if (cleanup.agreementId) {
    try {
      const termResp = await api(`/api/franchise-agreements/${cleanup.agreementId}/terminate`, {
        method: "POST",
        body: JSON.stringify({ reason: "prod smoke 测试结束自动终止以防定时 cron 触达污染" }),
      });
      if (termResp.status === 200 && termResp.json?.data?.status === 0) {
        note(`协议 ${cleanup.agreementId} 已 HTTP terminate（status 1→0），定时 cron 兜底生效`);
      } else {
        // 协议本就被 terminate（status=0）算成功；其它失败设 exitCode 但继续走 hard cleanup
        const msg = termResp.json?.error?.message ?? JSON.stringify(termResp.json);
        if (/status.*0|已终止|不在|生效/.test(String(msg))) {
          note(`协议 ${cleanup.agreementId} 已是终止态，跳过`);
        } else {
          process.exitCode = 1;
          console.error(`❌ [soft-cleanup] 协议 terminate 失败（hard cleanup 是唯一兜底）：${msg}`);
        }
      }
    } catch (e) {
      process.exitCode = 1;
      console.error(`❌ [soft-cleanup] 协议 terminate 抛错：${e.message}`);
    }
  }
  if (cleanup.userOrganizationId) {
    try {
      const delResp = await api(`/api/user-organizations?id=${cleanup.userOrganizationId}`, { method: "DELETE" });
      if (delResp.status === 200) {
        note(`UserOrganization ${cleanup.userOrganizationId} 已 HTTP 撤销`);
      } else {
        process.exitCode = 1;
        console.error(`❌ [soft-cleanup] UserOrganization 撤销失败：${JSON.stringify(delResp.json)}`);
      }
    } catch (e) {
      process.exitCode = 1;
      console.error(`❌ [soft-cleanup] UserOrganization 撤销抛错：${e.message}`);
    }
  }
}

main().catch((e) => { console.error(e); process.exitCode = 1; cleanupRemote(); });
