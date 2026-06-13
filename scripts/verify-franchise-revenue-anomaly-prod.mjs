#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// M3-A 第四批 prod smoke：营收异常告警 cron 通路验证（零副作用）
//
// 策略（对齐 lessons #189）：只用 dryRun + 远期 periodMonth，service 内部走完检测路径但不写通知。
//   - 远期 periodMonth：未来 24 月，prod 月结表不可能预先存在 → service scan=0 → 即使 dryRun 出问题也不会污染
//   - dryRun=true：cron handler 不会调用 notifyHqFinance/notifyFranchiseeUsers，零通知副作用
//   - 非法 periodMonth：Zod 拒绝在 handler 入口，根本不进 service
//
// 跑法：node scripts/verify-franchise-revenue-anomaly-prod.mjs

const BASE = process.env.BASE ?? "https://ems.ben-le.cn";
const ADMIN_USER = process.env.ADMIN_USER ?? "admin";
const ADMIN_PASS = adminPass();
const JOB_NAME = "franchise-revenue-anomaly";

const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };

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
  if (text) { try { json = JSON.parse(text); } catch {} }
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

const STAMP = Date.now();

// 远期 periodMonth（未来 24 月），prod 月结表中绝不会有
function shiftMonth(periodMonth, delta) {
  const [y, m] = periodMonth.split("-").map(Number);
  const totalIdx = y * 12 + (m - 1) + delta;
  const newY = Math.floor(totalIdx / 12);
  const newM = (totalIdx % 12 + 12) % 12 + 1;
  return `${newY}-${String(newM).padStart(2, "0")}`;
}

function thisMonth() {
  const now = new Date();
  const sh = new Date(now.toLocaleString("en-US", { timeZone: "Asia/Shanghai" }));
  return `${sh.getFullYear()}-${String(sh.getMonth() + 1).padStart(2, "0")}`;
}

const REMOTE_FUTURE = shiftMonth(thisMonth(), 24);

async function main() {
  console.log(`BASE=${BASE} STAMP=${STAMP} REMOTE_FUTURE=${REMOTE_FUTURE}`);

  const session = await login();
  ok(`Case 1 prod admin HTTP 登录成功：userId=${session.userId}`);

  const detail = await jobDetail();
  if (detail.schedule?.cron === "0 3 1 * *") {
    ok(`Case 2 catalog 注册：cron='0 3 1 * *' tz=${detail.schedule?.tz}`);
  } else {
    fail(`Case 2 catalog 不可见或 cron 异常：${JSON.stringify(detail.schedule)}`);
    return;
  }

  if (detail.manualTriggerable === true) ok("Case 3 manualTriggerable=true");
  else fail("Case 3 manualTriggerable 应为 true");

  // Case 4: 非法 periodMonth 被 handler 拒绝（不进入 service）
  const beforeInvalid = await jobDetail();
  await runJob({ periodMonth: "2026-13" });
  const invalidRejected = await waitForRejectedCount(beforeInvalid.counts ?? {});
  if (invalidRejected) {
    ok(
      `Case 4 非法 periodMonth=2026-13 被 handler 拒绝，` +
      `failed ${beforeInvalid.counts.failed}→${invalidRejected.detail.counts.failed} / ` +
      `delayed ${beforeInvalid.counts.delayed}→${invalidRejected.detail.counts.delayed}`,
    );
  } else {
    fail("Case 4 非法 periodMonth 未进入 failed/delayed 队列");
    return;
  }

  // Case 5: dryRun + 远期 periodMonth → cron handler 走完 service 0 scan，零副作用
  // dryRun=true 同时满足 Codex v8 手动守卫（dryRun/orgIds/confirmFullRun 三选一）
  const beforeDryRun = await jobDetail();
  const dryRunCompleted = beforeDryRun.counts?.completed ?? 0;
  const dryRunJobId = await runJob({ periodMonth: REMOTE_FUTURE, dryRun: true });
  const dryDone = await waitForJobInList(dryRunJobId, "recentCompleted");
  if (!dryDone) {
    fail(`Case 5 dryRun job ${dryRunJobId} 在 25s 内未完成 — 通路异常`);
    return;
  }
  const afterDryRun = await jobDetail();
  if ((afterDryRun.counts?.completed ?? 0) <= dryRunCompleted) {
    fail(`Case 5 dryRun completed 计数未递增 ${dryRunCompleted}→${afterDryRun.counts?.completed}`);
    return;
  }
  ok(
    `Case 5 dryRun + 远期 ${REMOTE_FUTURE} 走完 service 通路 ` +
    `completed ${dryRunCompleted}→${afterDryRun.counts?.completed} waited=${dryDone.waitedMs}ms`,
  );

  // Case 6: dryRun + 白名单空数组 → 立即返回 0 scan（防误传退化为全量保护）
  const beforeEmpty = await jobDetail();
  const emptyCompleted = beforeEmpty.counts?.completed ?? 0;
  const emptyJobId = await runJob({ periodMonth: REMOTE_FUTURE, dryRun: true, organizationIds: [] });
  const emptyDone = await waitForJobInList(emptyJobId, "recentCompleted");
  if (!emptyDone) {
    fail(`Case 6 empty whitelist job ${emptyJobId} 在 25s 内未完成`);
    return;
  }
  const afterEmpty = await jobDetail();
  if ((afterEmpty.counts?.completed ?? 0) <= emptyCompleted) {
    fail(`Case 6 empty whitelist completed 未递增 ${emptyCompleted}→${afterEmpty.counts?.completed}`);
    return;
  }
  ok(`Case 6 空白名单守卫生效 — handler 顺利退出 completed ${emptyCompleted}→${afterEmpty.counts?.completed}`);

  // Case 7-8: payload schema 严格校验（Codex stop-time review v7）
  // 真实坑：手动补跑时把 dryRun:true 写成 dryRun:"true"，旧版会退化为 dryRun=false → 真的写通知
  for (const [caseName, badPayload] of [
    ["Case 7 dryRun 字符串", { periodMonth: REMOTE_FUTURE, dryRun: "true" }],
    ["Case 8 organizationIds 非数组", { periodMonth: REMOTE_FUTURE, organizationIds: "abc" }],
  ]) {
    const before = await jobDetail();
    const failedBefore = before.counts?.failed ?? 0;
    const delayedBefore = before.counts?.delayed ?? 0;
    await runJob(badPayload);
    const t0 = Date.now();
    let after = before;
    while (Date.now() - t0 < 25000) {
      after = await jobDetail();
      const f = after.counts?.failed ?? 0;
      const d = after.counts?.delayed ?? 0;
      if (f > failedBefore || d > delayedBefore) break;
      await new Promise((r) => setTimeout(r, 700));
    }
    const failedAfter = after.counts?.failed ?? 0;
    const delayedAfter = after.counts?.delayed ?? 0;
    if (failedAfter <= failedBefore && delayedAfter <= delayedBefore) {
      fail(`${caseName}：应被 Zod 严格校验拒绝，实际 failed ${failedBefore}→${failedAfter} delayed ${delayedBefore}→${delayedAfter}`);
      return;
    }
    ok(`${caseName}：被 Zod 严格拒绝 failed ${failedBefore}→${failedAfter} delayed ${delayedBefore}→${delayedAfter}`);
  }

  // Case 9-10: 手动触发守卫（Codex stop-time review v8）
  // 关键防御：手动从 UI/API 点「立即运行」时若空 payload → 旧版静默全量真跑（默认 periodMonth=上月，全量扫所有加盟商，真发告警）
  // 新版强制三选一：dryRun=true / organizationIds 非空 / confirmFullRun=true，否则 throw 进 failed 队列
  for (const [caseName, badPayload] of [
    ["Case 9 手动 + 空 payload", {}],
    ["Case 10 手动 + 仅 periodMonth（无 dryRun/orgIds/confirmFullRun）", { periodMonth: REMOTE_FUTURE }],
  ]) {
    const before = await jobDetail();
    const failedBefore = before.counts?.failed ?? 0;
    const delayedBefore = before.counts?.delayed ?? 0;
    await runJob(badPayload);
    const t0 = Date.now();
    let after = before;
    while (Date.now() - t0 < 25000) {
      after = await jobDetail();
      const f = after.counts?.failed ?? 0;
      const d = after.counts?.delayed ?? 0;
      if (f > failedBefore || d > delayedBefore) break;
      await new Promise((r) => setTimeout(r, 700));
    }
    const failedAfter = after.counts?.failed ?? 0;
    const delayedAfter = after.counts?.delayed ?? 0;
    if (failedAfter <= failedBefore && delayedAfter <= delayedBefore) {
      fail(`${caseName}：应被守卫拒绝（failed/delayed 计数+1），实际 failed ${failedBefore}→${failedAfter} delayed ${delayedBefore}→${delayedAfter}`);
      return;
    }
    ok(`${caseName}：守卫拒绝 failed ${failedBefore}→${failedAfter} delayed ${delayedBefore}→${delayedAfter}`);
  }

  if (process.exitCode === 1) {
    fail("总结：有断言失败");
  } else {
    ok("总结：M3-A 第四批 anomaly cron prod smoke 10/10 全绿（含 Codex v8 手动守卫，零副作用，零通知，零数据写入）");
  }
}

main().catch((e) => {
  console.error("[main]", e);
  process.exitCode = 1;
});
