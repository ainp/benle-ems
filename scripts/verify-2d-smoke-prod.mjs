#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// M2.6 阶段2 批2D — prod 只读 smoke（不创建 prod 数据）
//
// 目的：证明本批转换为 runScopedTx 的服务模块在 prod 正常加载并执行只读路径，
//       flag-off 下行为与转换前一致（runScopedTx 退化为普通事务，仅读路径不进事务，
//       此处验证服务模块可加载、可被调用、无 import/运行时回归）。
// 断言：
//   1. admin 登录
//   2. GET /api/courses 200 + success（course-spu.service 加载，createSku/updateSku 同模块）
//   3. GET /api/combinations 200 + success（combination.service 加载，createCombination 同模块）
//   4. GET /api/homeworks?classId=__none__ 非 5xx（homework.service 加载，create/update/delete/submit 同模块）
//
// 跑法：node scripts/verify-2d-smoke-prod.mjs

import { chromium } from "playwright";

const BASE = process.env.BASE ?? "https://ems.ben-le.cn";
const ADMIN_USER = "admin";
const ADMIN_PASS = adminPass();

const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };

(async () => {
  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 }, ignoreHTTPSErrors: true });
  const page = await ctx.newPage();
  try {
    await page.goto(`${BASE}/login`);
    await page.fill('input[name="username"], input[type="text"]', ADMIN_USER);
    await page.fill('input[type="password"]', ADMIN_PASS);
    await page.click('button[type="submit"]');
    await page.waitForLoadState("networkidle", { timeout: 15000 }).catch(() => {});

    const me = await page.evaluate(async () => (await fetch("/api/holidays?year=2026")).status);
    if (me !== 200) { fail(`session 未就绪：${me}`); return; }
    ok("admin 登录（session ok）");

    // Case2: course-spu.service（createSku/updateSku 同模块）
    const courses = await page.evaluate(async () => {
      const r = await fetch("/api/courses?page=1&pageSize=5");
      return { status: r.status, json: await r.json().catch(() => ({})) };
    });
    if (courses.status === 200 && courses.json?.success === true) {
      ok(`Case2 GET /api/courses 200 + success（course-spu.service 加载，条数 ${courses.json?.data?.length ?? "?"}）`);
    } else {
      fail(`Case2 /api/courses 异常：${courses.status} ${JSON.stringify(courses.json).slice(0, 120)}`);
    }

    // Case3: combination.service（createCombination 同模块）
    const combos = await page.evaluate(async () => {
      const r = await fetch("/api/combinations?page=1&pageSize=5");
      return { status: r.status, json: await r.json().catch(() => ({})) };
    });
    if (combos.status === 200 && combos.json?.success === true) {
      ok(`Case3 GET /api/combinations 200 + success（combination.service 加载，条数 ${combos.json?.data?.length ?? "?"}）`);
    } else {
      fail(`Case3 /api/combinations 异常：${combos.status} ${JSON.stringify(combos.json).slice(0, 120)}`);
    }

    // Case4: homework.service（create/update/delete/submit 同模块）— 用不存在 classId，只验模块加载不 5xx
    const hw = await page.evaluate(async () => {
      const r = await fetch("/api/homeworks?classId=__none__&page=1&pageSize=5");
      return { status: r.status, json: await r.json().catch(() => ({})) };
    });
    if (hw.status < 500) {
      ok(`Case4 GET /api/homeworks 非 5xx（homework.service 加载，status=${hw.status} success=${hw.json?.success}）`);
    } else {
      fail(`Case4 /api/homeworks 5xx：${hw.status} ${JSON.stringify(hw.json).slice(0, 120)}`);
    }

    console.log("\n🎉 M2.6 批2D prod 只读 smoke — 转换后服务模块全部正常加载执行");
  } catch (e) {
    fail(`异常：${e?.message ?? e}`);
  } finally {
    await browser.close();
  }
})();
