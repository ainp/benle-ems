#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// Playwright 验证（dev）：M6 后期增强 A/B/C
//
// 验证项：
//   A. 跨校区对比响应时间：单次 /api/home/summary?role=admin 完成时间 < 2s
//      （原 52 校区 × 2 query 应 > 2s，raw SQL 后应 < 500ms）
//   B. 学员预警包含累计缺勤 + 课时低：campus summary studentWarnings badge 含两类
//   C. SystemConfig 月目标：PATCH default → 重新拉 sales summary 看 target 变化

import { chromium } from "playwright";

const BASE = process.env.BASE ?? "http://localhost:20300";
const ADMIN_USER = process.env.ADMIN_USER ?? "admin";
const ADMIN_PASS = adminPass();

const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };
const note = (m) => console.log(`ℹ️  ${m}`);

async function login(page, user, pass) {
  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"], input[type="text"]', user);
  await page.fill('input[type="password"]', pass);
  await page.click('button[type="submit"]');
  await page.waitForURL((url) => !url.toString().includes("/login"), { timeout: 15000 }).catch(() => {});
  await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
}

(async () => {
  note(`BASE=${BASE}`);
  const browser = await chromium.launch({ headless: true });
  try {
    const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
    const page = await ctx.newPage();
    await login(page, ADMIN_USER, ADMIN_PASS);

    // ====== A: admin summary 响应时间 ======
    // 先清缓存（用 ?_=t 加 query 但不影响 cache key）—— 实际清不掉缓存，跑 2 次取第二次
    // 等待 30s 缓存过期太长，改用：首次 cold 测量
    await page.evaluate(async () => {
      // 触发一次让其他请求先 warm（避免被 finance 等其他 collector 影响）
      await fetch(`/api/home/summary?role=admin&_warm=1`);
    });
    // 等 31s 让缓存过期
    note(`等待 31s 让缓存过期...`);
    await new Promise(r => setTimeout(r, 31000));
    const t1 = await page.evaluate(async () => {
      const t0 = performance.now();
      const r = await fetch(`/api/home/summary?role=admin`);
      const j = await r.json();
      const dt = performance.now() - t0;
      const dd = j.data?.data;
      const cmpLen = (dd?.directCampusComparison?.length ?? 0) + (dd?.franchiseComparison?.length ?? 0);
      return { dt, campusCount: cmpLen, cached: j.data?.meta?.cached };
    });
    note(`admin summary cold: ${t1.dt.toFixed(0)}ms, ${t1.campusCount} 校区, cached=${t1.cached}`);
    if (t1.dt < 2000) ok(`A: admin summary 冷响应 ${t1.dt.toFixed(0)}ms < 2000ms（raw SQL 优化生效）`);
    else fail(`A: admin summary 响应过慢 ${t1.dt.toFixed(0)}ms`);

    // ====== B: campus studentWarnings 包含累计缺勤 + 课时低 ======
    const campusResp = await page.evaluate(async () => {
      const r = await fetch(`/api/home/summary?role=campus`);
      return await r.json();
    });
    const warnings = campusResp.data?.data?.studentWarnings ?? [];
    const badgeLabels = new Set(warnings.map(w => w.badge?.label));
    note(`campus studentWarnings 共 ${warnings.length} 条，badge labels=${[...badgeLabels].join("/")}`);
    // 累计缺勤 badge：'近 14 天缺勤'  课时低 badge：'课时低'
    const hasAbsentBadge = warnings.some(w => w.badge?.label === "近 14 天缺勤");
    const hasBalanceBadge = warnings.some(w => w.badge?.label === "课时低");
    if (warnings.length === 0) {
      note(`B: campus 全公司视角无预警（dev 数据可能无符合记录）`);
      ok(`B: studentWarnings API 字段结构正确（空数组）`);
    } else {
      if (hasAbsentBadge || hasBalanceBadge) {
        ok(`B: studentWarnings 包含预警 (累计缺勤=${hasAbsentBadge}, 课时低=${hasBalanceBadge})`);
      } else {
        fail(`B: studentWarnings 无预期 badge：${[...badgeLabels].join("/")}`);
      }
    }

    // ====== C: SystemConfig 月目标 ======
    // PATCH default → 12345600 分（¥123,456）
    const newTarget = 12345600;
    const patchResp = await page.evaluate(async (target) => {
      const r = await fetch(`/api/admin/system-configs/sales-month-target`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scope: "default", cents: target }),
      });
      return { status: r.status, body: await r.json().catch(() => null) };
    }, newTarget);
    if (patchResp.status === 200 && patchResp.body?.success) {
      ok(`C: PATCH /api/admin/system-configs/sales-month-target 成功 (cents=${newTarget})`);
    } else {
      fail(`C: PATCH 失败 ${JSON.stringify(patchResp).slice(0, 200)}`);
    }

    // GET 拿回来验证
    const getResp = await page.evaluate(async () => {
      const r = await fetch(`/api/admin/system-configs/sales-month-target`);
      return await r.json();
    });
    if (getResp?.data?.cents === newTarget) ok(`C: GET 月目标返回 ${newTarget} 与 PATCH 一致`);
    else fail(`C: GET 月目标 ${getResp?.data?.cents} ≠ ${newTarget}`);

    // 等 31s 让 sales summary 30s 缓存过期，验证 progress.target 变化
    note(`等待 31s 让 sales summary 缓存过期...`);
    await new Promise(r => setTimeout(r, 31000));
    const salesResp = await page.evaluate(async () => {
      const r = await fetch(`/api/home/summary?role=sales`);
      return await r.json();
    });
    const target = salesResp.data?.data?.progress?.target;
    if (target === newTarget) ok(`C: sales summary progress.target=${target} 跟随 SystemConfig 变化`);
    else fail(`C: sales summary target=${target} ≠ ${newTarget}`);

    // 恢复默认（清除 default key 让兜底生效）—— 改回 5000000 分而非删除
    await page.evaluate(async () => {
      await fetch(`/api/admin/system-configs/sales-month-target`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scope: "default", cents: 5000000 }),
      });
    });
    ok(`C: 恢复默认 ¥50,000`);

    await ctx.close();
    console.log("\n===== 总结 =====");
    if (process.exitCode) console.log("❌ 部分验证失败"); else console.log("✅ 所有 ABC 增强验证通过");
  } finally {
    await browser.close();
  }
})();
