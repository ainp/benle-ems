#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// 全局搜索索引一次性全量重建（止血 + 验证修复）
//
// 背景（2026-06-05 诊断）：Meili 索引冻结在 06-03 快照，迁移/新建数据全缺（吕金鉴搜不到）。
// 根因：cron rebuildAllSearchIndexes 未包 runWithRlsBypass → 阶段7 后 ems_app 落 deny-by-default
//       取 0 行 → addDocuments([]) 空操作。已修；本脚本以 super_admin 触发修好的 bypass 通道全量重建。
//
// 安全：只写 Meilisearch 索引，不碰 DB/schema。走 /api/admin/search/init（withAuth 注入 bypass
//       + 路由内 runWithRlsBypass），仅 super_admin 可调。
//
// 用法：
//   dev:  BASE=http://localhost:21300 ADMIN_USER=admin ADMIN_PASS=... node scripts/reindex-search.mjs
//   prod: BASE=https://ems.ben-le.cn  ADMIN_USER=admin ADMIN_PASS=... node scripts/reindex-search.mjs

import { chromium } from "playwright";

const BASE = process.env.BASE ?? "http://localhost:21300";
const ADMIN_USER = process.env.ADMIN_USER ?? "admin";
const ADMIN_PASS = adminPass();

const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };

const browser = await chromium.launch();
const ctx = await browser.newContext({ ignoreHTTPSErrors: true });
const page = await ctx.newPage();

try {
  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"], input[type="text"]', ADMIN_USER);
  await page.fill('input[type="password"]', ADMIN_PASS);
  await page.click('button[type="submit"]');
  await page.waitForURL((u) => !u.toString().includes("/login"), { timeout: 20000 });
  ok(`super_admin 登录成功 @ ${BASE}`);

  console.log("⏳ 触发全量重建（POST /api/admin/search/init，最长等 5 分钟）...");
  const resp = await ctx.request.post(`${BASE}/api/admin/search/init`, { timeout: 300000 });
  const json = await resp.json().catch(() => null);
  if (!resp.ok()) { fail(`POST /api/admin/search/init ${resp.status()} ${JSON.stringify(json)}`); throw new Error("reindex fail"); }

  const d = json?.data ?? json;
  ok(`重建完成，耗时 ${d.elapsedMs}ms`);
  console.table({
    students: d.studentCount, leads: d.leadCount, orders: d.orderCount,
    classes: d.classCount, agreements: d.agreementCount, users: d.userCount,
    refunds: d.refundCount, policies: d.policyCount, skus: d.skuCount,
    reconciliations: d.reconciliationCount,
  });
} catch (e) {
  fail(`异常: ${e?.message ?? e}`);
} finally {
  await browser.close();
}
