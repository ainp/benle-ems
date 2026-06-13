#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// M0 验证（dev）：加盟模式底层数据层 backfill
//   1. baseline：14 张表 organizationId IS NULL 计数 → 与 dry-run 返回一致
//   2. execute：实际跑 backfill，验证 hqCreated=true + updatedCounts 与 baseline 一致
//   3. 二次 dry-run：所有 NULL count 应清零
//   4. CourseSku 必须保持全 null（语义=总部标准 SKU）
//
// 跑法：node scripts/verify-backfill-organization-layer-dev.mjs

import { chromium } from "playwright";
import { execSync } from "node:child_process";

const BASE = process.env.BASE ?? "http://localhost:20300";
const ADMIN_USER = "admin";
const ADMIN_PASS = adminPass();

const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };
const note = (m) => console.log(`ℹ️  ${m}`);

function psql(sql) {
  // SQL 来自硬编码白名单（无外部输入），JSON.stringify 防止 shell 吃掉 `"`/`$`
  return execSync(
    `docker exec postgres-claude psql -U ems -d ems -t -A -c ${JSON.stringify(sql)}`,
    { encoding: "utf8" },
  ).trim();
}

const TABLES = [
  "campuses", "leads", "visits", "students", "orders",
  "payments", "refunds", "agreements", "classes",
  "class_hours", "schedules", "attendances", "homeworks",
];

function nullCounts() {
  // 一次 docker exec 拿全部（13 表 NULL 计数 + course_skus null/total），避免 15× 进程冷启动
  const unions = [
    ...TABLES.map((t) => `SELECT '${t}' AS k, count(*) AS v FROM "${t}" WHERE "organizationId" IS NULL`),
    `SELECT 'course_skus_null' AS k, count(*) AS v FROM "course_skus" WHERE "organizationId" IS NULL`,
    `SELECT 'course_skus_total' AS k, count(*) AS v FROM "course_skus"`,
  ].join(" UNION ALL ");
  const out = {};
  for (const line of psql(unions).split("\n")) {
    const [k, v] = line.split("|");
    if (k) out[k.trim()] = parseInt(v, 10);
  }
  return out;
}

(async () => {
  // ===== 阶段 1: baseline =====
  const baseline = nullCounts();
  note(`baseline: campuses=${baseline.campuses}, orders=${baseline.orders}, payments=${baseline.payments}, class_hours=${baseline.class_hours}, course_skus(null/total)=${baseline.course_skus_null}/${baseline.course_skus_total}`);

  // ===== 阶段 2: 登录 admin =====
  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const page = await ctx.newPage();
  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"], input[type="text"]', ADMIN_USER);
  await page.fill('input[type="password"]', ADMIN_PASS);
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/$|dashboard|home/, { timeout: 15000 }).catch(() => {});
  await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
  const meCheck = await page.evaluate(async () => {
    const r = await fetch("/api/orders?status=5&page=1&pageSize=1");
    return { status: r.status };
  });
  if (meCheck.status !== 200) { fail(`session 未就绪：${JSON.stringify(meCheck)}`); await browser.close(); return; }
  ok("登录 admin（session ok）");

  // ===== 阶段 3: dry-run =====
  const dryRun = await page.evaluate(async () => {
    const r = await fetch("/api/admin/backfill-organization-layer", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ dryRun: true }),
    });
    return { status: r.status, json: await r.json() };
  });
  if (dryRun.status !== 200 || !dryRun.json?.success) {
    fail(`dry-run 失败: ${JSON.stringify(dryRun)}`); await browser.close(); return;
  }
  const dryCounts = dryRun.json.data.beforeCounts;
  ok(`dry-run 返回 success；hqExisted=${dryCounts.hqExisted}`);

  // 校验 dry-run 计数与 baseline 一致
  let dryMatch = true;
  for (const t of TABLES) {
    const dryKey = t === "class_hours" ? "classHours" : t;
    if (dryCounts[dryKey] !== baseline[t]) {
      fail(`dry-run 计数与 baseline 不一致：${t} dry=${dryCounts[dryKey]} baseline=${baseline[t]}`);
      dryMatch = false;
    }
  }
  if (dryMatch) ok("dry-run 计数与 baseline 全部一致");

  // ===== 阶段 4: 实际执行 =====
  const execute = await page.evaluate(async () => {
    const r = await fetch("/api/admin/backfill-organization-layer", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ dryRun: false }),
    });
    return { status: r.status, json: await r.json() };
  });
  if (execute.status !== 200 || !execute.json?.success) {
    fail(`execute 失败: ${JSON.stringify(execute)}`); await browser.close(); return;
  }
  const d = execute.json.data;
  ok(`execute success；hqCreated=${d.hqCreated}, hqOrgId=${d.hqOrgId}`);
  note(`updatedCounts: ${JSON.stringify(d.updatedCounts)}`);

  // 校验 updatedCounts 与 baseline 一致（dry-run 计数即将被更新的行数）
  for (const t of TABLES) {
    const upKey = t === "class_hours" ? "classHours" : t;
    if (d.updatedCounts[upKey] !== baseline[t]) {
      fail(`update 行数与 baseline 不一致：${t} updated=${d.updatedCounts[upKey]} baseline=${baseline[t]}`);
    }
  }
  ok("updatedCounts 行数与 baseline 全部一致");

  // ===== 阶段 5: 二次 dry-run（所有 NULL 应清零）=====
  const verify = nullCounts();
  let allZero = true;
  for (const t of TABLES) {
    if (verify[t] !== 0) { fail(`${t} 仍有 ${verify[t]} 行 NULL（应清零）`); allZero = false; }
  }
  if (allZero) ok("13 张业务表 organizationId 全部回填，无 NULL 残留");

  // ===== 阶段 6: CourseSku 必须保持 null =====
  if (verify.course_skus_null !== verify.course_skus_total) {
    fail(`course_skus.organizationId 应全 NULL（=总部标准 SKU 语义），实际 null/total=${verify.course_skus_null}/${verify.course_skus_total}`);
  } else {
    ok(`course_skus 全 NULL（${verify.course_skus_total} 行），语义=总部标准 SKU`);
  }

  // ===== 阶段 7: HQ Organization 单例校验 =====
  const hqCount = parseInt(psql(`SELECT count(*) FROM organizations WHERE code = 'HQ'`), 10);
  if (hqCount !== 1) {
    fail(`HQ Organization 应恰有 1 条，实际 ${hqCount} 条`);
  } else {
    ok("HQ Organization 单例存在");
  }

  // ===== 阶段 8: 抽查关联一致性（campus.organizationId == business.organizationId）=====
  const ordersInconsistent = parseInt(psql(`SELECT count(*) FROM orders o JOIN campuses c ON o."campusId" = c.id WHERE o."organizationId" != c."organizationId"`), 10);
  if (ordersInconsistent !== 0) {
    fail(`orders.organizationId 与 campus 不一致：${ordersInconsistent} 行`);
  } else {
    ok("orders.organizationId 与 campus 一致性校验通过");
  }

  await browser.close();

  // 结尾汇总：避免末尾 ✅ 视觉色淹没中段失败
  if (process.exitCode === 1) {
    console.log("\n❌ 存在失败项，详见上方 ❌ 行");
  } else {
    console.log("\n🎉 全部断言通过");
  }
})();
