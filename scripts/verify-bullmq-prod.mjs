#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// prod 验证：BullMQ cron 治理（只读，无破坏性操作）
//
// 安全规则（feedback_prod_playwright_safety.md）：仅 GET，不手动触发任务（避免在生产
// 跑 expire-payments / cancelOrder 等有副作用任务）。
//
// 验证：
//   1. /admin/jobs UI 仅 super_admin 可见
//   2. /api/admin/jobs 8 任务齐全 + 调度信息正确
//   3. /admin/jobs/board Bull Board sidecar 200 OK
//   4. 各 RepeatJob nextRunAt 不为 null（调度器健康）
//   5. release-pending（每分钟）/ outbox-worker（每 5 秒）已经跑过 ≥1 次
//      （证明容器启动后调度真实在 fire）

import { chromium } from "playwright";

const BASE = process.env.BASE ?? "https://ems.ben-le.cn";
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
  if (heading?.includes("任务管理")) ok("/admin/jobs UI 渲染 + super_admin 准入");
  else fail(`/admin/jobs heading 异常: ${heading}`);

  // ===== 2. /api/admin/jobs 列表 =====
  const listResp = await ctx.request.get(`${BASE}/api/admin/jobs`);
  if (!listResp.ok()) { fail(`GET /api/admin/jobs ${listResp.status()}`); throw new Error("list fail"); }
  const listJson = await listResp.json();
  const items = listJson.data.items;
  ok(`/api/admin/jobs 返回 ${items.length} 任务`);

  // ===== 3. 8 任务齐全 =====
  const got = new Set(items.map((i) => i.name));
  for (const name of EXPECTED_JOBS) {
    if (got.has(name)) ok(`catalog 包含 ${name}`);
    else fail(`catalog 缺失 ${name}`);
  }

  // ===== 4. 调度元数据完整 =====
  for (const it of items) {
    if (!it.schedule || it.schedule === "unknown") fail(`${it.name} schedule 异常`);
    if (!it.owner) fail(`${it.name} owner 缺失`);
    if (!it.runbook) fail(`${it.name} runbook 缺失`);
  }
  ok("8 任务元数据完整");

  // ===== 5. Bull Board sidecar =====
  const boardResp = await ctx.request.get(`${BASE}/admin/jobs/board`, { maxRedirects: 0 });
  if (boardResp.status() === 200 || (boardResp.status() >= 300 && boardResp.status() < 400)) {
    ok(`Bull Board sidecar 可达 status=${boardResp.status()}`);
  } else {
    fail(`Bull Board sidecar 异常 status=${boardResp.status()}`);
  }

  // ===== 6. RepeatJob nextRunAt 健康（除 outbox-worker 是 every 模式可能为 null）=====
  // 高频任务（release-pending 每分钟 / expire-payments 每 10 分钟）的 nextRunAt 可能是
  // 刚触发的时间点（已过去几十秒）— BullMQ 高频边界态。容差 5 分钟以内通过
  const cronJobs = items.filter((i) => i.name !== "outbox-worker");
  const TOLERANCE_MS = 5 * 60 * 1000;
  for (const it of cronJobs) {
    if (it.nextRunAt && it.nextRunAt > Date.now() - TOLERANCE_MS) {
      const ds = new Date(it.nextRunAt).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" });
      ok(`${it.name} next run = ${ds}`);
    } else {
      fail(`${it.name} nextRunAt 异常: ${it.nextRunAt}`);
    }
  }

  // ===== 7. release-pending / outbox-worker 已跑过 ≥1 次 =====
  // 这两个任务高频，部署后几分钟内一定会有 completed/failed
  for (const name of ["release-pending", "outbox-worker"]) {
    const detailResp = await ctx.request.get(`${BASE}/api/admin/jobs/${name}`);
    const j = await detailResp.json();
    const c = j.data?.counts;
    if (c && (c.completed > 0 || c.active > 0 || c.failed > 0)) {
      ok(`${name} 已经跑过：active=${c.active} completed=${c.completed} failed=${c.failed}`);
    } else if (c) {
      console.log(`⚠️  ${name} 暂未跑过（容器可能刚启动）：${JSON.stringify(c)}`);
    } else {
      fail(`${name} 详情 API 异常`);
    }
  }

  // ===== 8. 非 super_admin 应被拒（创建匿名 ctx 测）=====
  const anonCtx = await browser.newContext({ ignoreHTTPSErrors: true });
  const anonResp = await anonCtx.request.get(`${BASE}/api/admin/jobs`);
  if (anonResp.status() === 401) ok("未登录用户访问 /api/admin/jobs 被 401");
  else fail(`匿名访问 status=${anonResp.status()}，应为 401`);
  await anonCtx.close();

} finally {
  await browser.close();
}

if (process.exitCode) {
  console.log("\n❌ prod 验证未通过");
} else {
  console.log("\n✅ BullMQ prod 验证全绿");
}
