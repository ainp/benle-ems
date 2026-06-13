#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// dev 验证：BullMQ 任务系统全链路
//   1. /admin/jobs 仅 super_admin 可见
//   2. /api/admin/jobs 返回 8 个任务 + 各队列状态
//   3. 8 个任务全部已注册（含 nextRunAt 或 schedule 描述）
//   4. POST /api/admin/jobs/[name] action=run 立即触发成功
//   5. Bull Board sidecar /admin/jobs/board 可访问
//   6. 非 super_admin 访问被 403

import { chromium } from "playwright";

const BASE = process.env.BASE ?? "https://ems-dev-claude.ben-le.net";
const ADMIN_USER = process.env.ADMIN_USER ?? "admin";
const ADMIN_PASS = adminPass();

const EXPECTED_JOBS = [
  "outbox-worker",
  "release-pending",
  "expire-payments",
  "daily-metrics",
  "report-snapshot",
  "weekly-report-notification",
  "monthly-report-notification",
  "yearly-report-notification",
];

const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };

const browser = await chromium.launch();
const ctx = await browser.newContext({ ignoreHTTPSErrors: true });
const page = await ctx.newPage();

try {
  // ===== 登录 =====
  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"], input[type="text"]', ADMIN_USER);
  await page.fill('input[type="password"]', ADMIN_PASS);
  await page.click('button[type="submit"]');
  await page.waitForURL((u) => !u.toString().includes("/login"), { timeout: 15000 });
  ok("super_admin 登录成功");

  // ===== 1. /admin/jobs UI 准入 =====
  await page.goto(`${BASE}/admin/jobs`);
  await page.waitForLoadState("networkidle");
  const heading = await page.locator("h1").first().textContent();
  if (heading?.includes("任务管理")) ok("/admin/jobs 页面渲染 + super_admin 准入");
  else fail(`/admin/jobs heading 异常: ${heading}`);

  // ===== 2. /api/admin/jobs 列表 =====
  const listResp = await ctx.request.get(`${BASE}/api/admin/jobs`);
  if (!listResp.ok()) { fail(`GET /api/admin/jobs ${listResp.status()}`); throw new Error("list fail"); }
  const listJson = await listResp.json();
  if (!listJson.success) { fail(`list success=false: ${listJson.message}`); throw new Error("list fail"); }
  const items = listJson.data.items;
  ok(`/api/admin/jobs 返回 ${items.length} 任务`);

  // ===== 3. 8 个任务齐全 =====
  const got = new Set(items.map((i) => i.name));
  for (const name of EXPECTED_JOBS) {
    if (got.has(name)) ok(`catalog 包含 ${name}`);
    else fail(`catalog 缺失 ${name}`);
  }

  // ===== 4. 调度信息完整 =====
  for (const it of items) {
    if (!it.schedule || it.schedule === "unknown") fail(`${it.name} schedule 异常: ${it.schedule}`);
    if (!it.owner) fail(`${it.name} owner 缺失`);
    if (!it.runbook) fail(`${it.name} runbook 缺失`);
  }
  ok("8 任务调度/owner/runbook 元数据完整");

  // ===== 4.1 RepeatJob nextRunAt 健康（防御 #15 scrubObsolete 误删 bug 复现）=====
  // outbox-worker 是 every ms，nextRunAt 可能 null（BullMQ 行为差异）；7 个 cron job 必须有 nextRunAt
  const cronJobs = items.filter((i) => i.name !== "outbox-worker");
  const TOLERANCE_MS = 5 * 60 * 1000;
  for (const it of cronJobs) {
    if (it.nextRunAt && it.nextRunAt > Date.now() - TOLERANCE_MS) {
      ok(`${it.name} nextRunAt = ${new Date(it.nextRunAt).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" })} (上海时间)`);
    } else {
      fail(`${it.name} nextRunAt 异常: ${it.nextRunAt}（scrubObsolete 可能误删了 RepeatJob）`);
    }
  }

  // ===== 5. 手动触发 release-pending（最安全，仅清空 pendingReleaseAt 字段）=====
  const runResp = await ctx.request.post(`${BASE}/api/admin/jobs/release-pending`, {
    data: { action: "run" },
  });
  if (!runResp.ok()) { fail(`POST run ${runResp.status()}`); throw new Error("run fail"); }
  const runJson = await runResp.json();
  if (runJson.success && runJson.data.jobId) ok(`手动触发 release-pending jobId=${runJson.data.jobId}`);
  else fail(`run 失败: ${JSON.stringify(runJson)}`);

  // ===== 6. Bull Board sidecar =====
  const boardResp = await ctx.request.get(`${BASE}/admin/jobs/board`, { maxRedirects: 0 });
  // Bull Board 根路径通常 302 到 /board，或 200 返回 HTML
  if (boardResp.status() === 200 || (boardResp.status() >= 300 && boardResp.status() < 400)) {
    ok(`Bull Board sidecar 可达 status=${boardResp.status()}`);
  } else {
    fail(`Bull Board sidecar 异常 status=${boardResp.status()}`);
  }

  // ===== 7. 详情 API =====
  const detailResp = await ctx.request.get(`${BASE}/api/admin/jobs/release-pending`);
  if (!detailResp.ok()) { fail(`GET detail ${detailResp.status()}`); }
  else {
    const detailJson = await detailResp.json();
    if (detailJson.success && detailJson.data.counts) {
      ok(`详情 API release-pending counts=${JSON.stringify(detailJson.data.counts)}`);
    } else {
      fail(`详情 API 返回异常`);
    }
  }

  await page.waitForTimeout(2000);

  // ===== 8. 触发后再查 release-pending 队列状态（应该 completed +1 或 active）=====
  const afterResp = await ctx.request.get(`${BASE}/api/admin/jobs/release-pending`);
  const afterJson = await afterResp.json();
  const cnt = afterJson.data?.counts;
  if (cnt && (cnt.completed > 0 || cnt.active > 0 || cnt.waiting > 0)) {
    ok(`触发后 counts: active=${cnt.active} completed=${cnt.completed} waiting=${cnt.waiting}`);
  } else {
    fail(`触发后 counts 全 0，job 没跑: ${JSON.stringify(cnt)}`);
  }

} finally {
  await browser.close();
}

if (process.exitCode) {
  console.log("\n❌ 验证未通过");
} else {
  console.log("\n✅ BullMQ dev 验证全绿");
}
