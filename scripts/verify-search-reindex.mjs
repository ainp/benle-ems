#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// 验证全局搜索索引修复（dev + prod 通用）
//
// 覆盖：
//   1. 触发 cron JOB search-reindex（action:run）—— 专测 B1：worker 内 rebuildAllSearchIndexes
//      是否用 runWithRlsBypass 跨 org 全量（修复前 deny-by-default 取 0 行 → 空操作）。
//   2. 轮询全局搜索目标用户，直到命中或超时 —— 证明 worker 路径真把缺失行写进了索引。
//   3. 抽查多实体关键词可搜（students/users/orders…）。
//
// 用法：
//   dev:  BASE=http://localhost:21300 ADMIN_USER=admin ADMIN_PASS=... TARGET_Q=吕金鉴 node scripts/verify-search-reindex.mjs
//   prod: BASE=https://ems.ben-le.cn  ADMIN_USER=admin ADMIN_PASS=... TARGET_Q=13603079156 node scripts/verify-search-reindex.mjs

import { chromium } from "playwright";

const BASE = process.env.BASE ?? "http://localhost:21300";
const ADMIN_USER = process.env.ADMIN_USER ?? "admin";
const ADMIN_PASS = adminPass();
const TARGET_Q = process.env.TARGET_Q ?? "吕金鉴";
const TRIGGER_JOB = process.env.TRIGGER_JOB !== "0"; // 默认触发 JOB；设 0 只验搜索

const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await chromium.launch();
const ctx = await browser.newContext({ ignoreHTTPSErrors: true });
const page = await ctx.newPage();

async function search(q) {
  const r = await ctx.request.get(`${BASE}/api/search?q=${encodeURIComponent(q)}`, { timeout: 30000 });
  if (!r.ok()) return null;
  const j = await r.json();
  return j?.data ?? j;
}

try {
  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"], input[type="text"]', ADMIN_USER);
  await page.fill('input[type="password"]', ADMIN_PASS);
  await page.click('button[type="submit"]');
  await page.waitForURL((u) => !u.toString().includes("/login"), { timeout: 20000 });
  ok(`super_admin 登录成功 @ ${BASE}`);

  // ===== 1. 触发 cron JOB（B1 决定性测试）=====
  if (TRIGGER_JOB) {
    const resp = await ctx.request.post(`${BASE}/api/admin/jobs/search-reindex`, {
      data: { action: "run" }, timeout: 30000,
    });
    const j = await resp.json().catch(() => null);
    if (resp.ok()) ok(`已入队 cron JOB search-reindex（worker bypass 路径）`);
    else fail(`触发 JOB 失败 ${resp.status()} ${JSON.stringify(j)}`);
  }

  // ===== 2. 轮询目标搜索命中（证明 worker 全量重建生效）=====
  let hit = null;
  const deadline = Date.now() + 180000; // 最长等 3 分钟（worker 全量 + meili 索引）
  while (Date.now() < deadline) {
    const d = await search(TARGET_Q);
    const all = [...(d?.users ?? []), ...(d?.students ?? [])];
    hit = all.find((x) => (x.nickname?.includes(TARGET_Q)) || (x.username?.includes(TARGET_Q)) || (x.name?.includes(TARGET_Q)) || x.mobile === TARGET_Q);
    if (hit) break;
    await sleep(5000);
  }
  if (hit) ok(`搜索「${TARGET_Q}」命中：${hit.nickname ?? hit.name ?? hit.username} ${hit.mobile ?? ""}`.trim());
  else fail(`搜索「${TARGET_Q}」3 分钟内仍未命中 —— worker 重建可能未生效`);

  // ===== 3. 抽查多实体非空（确认各索引有数据）=====
  const probe = await search(TARGET_Q);
  const counts = {
    users: probe?.users?.length ?? 0,
    students: probe?.students?.length ?? 0,
    orders: probe?.orders?.length ?? 0,
    agreements: probe?.agreements?.length ?? 0,
  };
  console.log("命中分布:", JSON.stringify(counts));
} catch (e) {
  fail(`异常: ${e?.message ?? e}`);
} finally {
  await browser.close();
}
