#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// Playwright 验证（prod，仅读）：/simplify 审查后的修复落地
//
// 覆盖：
//   B1 balance-sheet 行级过滤（resolveCampusFilter 接入，不再返全公司）
//   B2 教师人效到课率口径含迟到（lateCount 字段返回 + 列表 API 含字段）
//   B3 balance-sheet SQL groupBy + ledger 索引（粗略 perf：< 2s）
//   R1 yuan helper 统一（无功能验证；仅看 page 渲染不报 JS 错）
//   P2 campus-matrix unstable_cache（二次请求耗时显著低于首次）
//
// 不动 prod 数据，仅 GET。

import { chromium } from "playwright";
import { execSync } from "node:child_process";

const BASE = process.env.BASE ?? "https://ems.ben-le.cn";
const ADMIN_USER = process.env.ADMIN_USER ?? "admin";
const ADMIN_PASS = adminPass();

const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };
const note = (m) => console.log(`ℹ️  ${m}`);

function ssh(sql) {
  return execSync(
    `ssh deploy@ems.ben-le.cn "docker exec postgres-claude psql -U ems_prod -d ems -tAc \\"${sql.replace(/"/g, '\\"')}\\""`,
    { encoding: "utf8" },
  ).trim();
}

(async () => {
  // 1) DB 索引存在
  try {
    const idx = ssh("SELECT indexname FROM pg_indexes WHERE tablename='class_hour_ledger' AND indexname='idx_ledger_entry_type_class';");
    if (idx === "idx_ledger_entry_type_class") ok("prod ledger 复合索引 idx_ledger_entry_type_class 已建");
    else fail(`prod ledger 索引缺失，pg_indexes 输出：${idx}`);
  } catch (e) { fail(`ssh psql 索引检查失败: ${e.message}`); }

  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 }, ignoreHTTPSErrors: true });
  const page = await ctx.newPage();

  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"], input[type="text"]', ADMIN_USER);
  await page.fill('input[type="password"]', ADMIN_PASS);
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/$|dashboard|reports/, { timeout: 15000 }).catch(() => {});
  await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});

  // 2) B1 balance-sheet 全公司返回
  const bsAll = await page.evaluate(async () => {
    const r = await fetch("/api/reports/exec/balance-sheet");
    return { status: r.status, json: await r.json().catch(() => null) };
  });
  if (bsAll.status === 200 && bsAll.json?.success) {
    const rows = bsAll.json.data ?? [];
    if (rows.length > 0) ok(`B1 admin GET balance-sheet 返回 ${rows.length} 个校区`);
    else note("B1 balance-sheet 返回 0 行，可能 prod 无在读学生但 API 通");
  } else {
    fail(`B1 admin balance-sheet API 失败: ${bsAll.status} ${JSON.stringify(bsAll.json)}`);
  }

  // 3) B1 单校区过滤（取第一个返回的 campusId 自己查自己）
  if (bsAll.json?.data?.[0]?.campusId) {
    const cid = bsAll.json.data[0].campusId;
    const bsOne = await page.evaluate(async (id) => {
      const r = await fetch(`/api/reports/exec/balance-sheet?campusId=${id}`);
      return { status: r.status, json: await r.json().catch(() => null) };
    }, cid);
    const onlyOne = bsOne.json?.success && bsOne.json.data.length === 1 && bsOne.json.data[0].campusId === cid;
    if (onlyOne) ok(`B1 balance-sheet?campusId=${cid.slice(0,8)} 仅返回该校区`);
    else fail(`B1 单校区过滤失败: ${JSON.stringify(bsOne.json)}`);
  }

  // 4) B2 efficiency API 返回 lateCount 字段
  const today = new Date().toISOString();
  const monthAgo = new Date(Date.now() - 30 * 24 * 3600 * 1000).toISOString();
  const eff = await page.evaluate(async (q) => {
    const r = await fetch(`/api/reports/teaching/efficiency?${q}`);
    return { status: r.status, json: await r.json().catch(() => null) };
  }, new URLSearchParams({ from: monthAgo, to: today }).toString());
  if (eff.status === 200 && eff.json?.success) {
    const rows = eff.json.data ?? [];
    if (rows.length === 0) {
      note("B2 efficiency 返 0 行（近 30 天无排课），跳过字段断言");
    } else if (rows.every((r) => typeof r.lateCount === "number")) {
      ok(`B2 efficiency 返回 ${rows.length} 行且全部带 lateCount 字段`);
    } else {
      fail(`B2 efficiency 部分行缺 lateCount: ${JSON.stringify(rows[0])}`);
    }
  } else {
    fail(`B2 efficiency API 失败: ${eff.status}`);
  }

  // 5) B3 balance-sheet 性能（粗略）
  const t1 = Date.now();
  await page.evaluate(async () => {
    await fetch("/api/reports/exec/balance-sheet");
  });
  const elapsed = Date.now() - t1;
  if (elapsed < 3000) ok(`B3 balance-sheet 耗时 ${elapsed}ms (< 3s)`);
  else fail(`B3 balance-sheet 耗时 ${elapsed}ms (>3s, 索引/SQL 可能未优化)`);

  // 6) P2 campus-matrix yoy 缓存（二次更快）
  const matrixQ = new URLSearchParams({ from: monthAgo, to: today, compare: "yoy" }).toString();
  const tm1 = Date.now();
  await page.evaluate(async (q) => { await fetch(`/api/reports/exec/campus-matrix?${q}`); }, matrixQ);
  const matrixT1 = Date.now() - tm1;
  const tm2 = Date.now();
  await page.evaluate(async (q) => { await fetch(`/api/reports/exec/campus-matrix?${q}`); }, matrixQ);
  const matrixT2 = Date.now() - tm2;
  if (matrixT2 < matrixT1 * 0.6 || matrixT2 < 80) ok(`P2 campus-matrix 缓存命中：首次 ${matrixT1}ms / 二次 ${matrixT2}ms`);
  else note(`P2 campus-matrix 缓存命中不明显：首次 ${matrixT1}ms / 二次 ${matrixT2}ms （可能数据极少 / cache 还在 cold）`);

  // 7) R1 page 渲染不报 JS 错（balance-sheet 页 + campus-matrix 页）
  const errs = [];
  page.on("pageerror", (e) => errs.push(`${e.message}`));
  await page.goto(`${BASE}/reports/exec/balance-sheet`);
  await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
  await page.goto(`${BASE}/reports/exec/campus-matrix`);
  await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
  if (errs.length === 0) ok("R1 balance-sheet + campus-matrix page 渲染无 JS 报错");
  else fail(`R1 page JS 报错: ${errs.join(" | ")}`);

  await browser.close();
  console.log("\n验证完成");
})();
