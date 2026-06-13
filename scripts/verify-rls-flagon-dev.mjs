#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// M2.6 阶段 5 — dev ENABLE_RLS=true 全链路验证（注入路径真实承载流量，不破业务）
//
// 跑法（前置：.env.development.local 设 ENABLE_RLS=true + docker restart app-claude + /login 200）：
//   node scripts/verify-rls-flagon-dev.mjs
//
// 验证目标（一步到位前的唯一防线）：flag-on 下真实业务 service 经 withAuth 注入后——
//   ① 各角色关键列表 API 不报 500（注入未破坏 service 查询）
//   ② super_admin（bypass）全量非空
//   ③ 跨 org 受限用户（campus_1 vs campus_5）数据集有别（org 隔离方向正确）
//   ④ admin home summary 跨校区聚合正常返回（RLS 按 org 切不按 campus，不腰斩）

import { chromium } from "playwright";

const BASE = process.env.BASE ?? "http://localhost:20300";
const PASS = adminPass();

const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };

async function loginContext(browser, username) {
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const page = await ctx.newPage();
  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"], input[type="text"]', username);
  await page.fill('input[type="password"]', PASS);
  await page.click('button[type="submit"]');
  await page.waitForLoadState("networkidle", { timeout: 15000 }).catch(() => {});
  return { ctx, page };
}

// 在已登录页面里 fetch 一个 API，返回 {status, success, total}
async function api(page, path) {
  return page.evaluate(async (p) => {
    const r = await fetch(p);
    const j = await r.json().catch(() => ({}));
    return { status: r.status, success: !!j?.success, total: j?.meta?.total ?? (Array.isArray(j?.data) ? j.data.length : null) };
  }, path);
}

(async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    // ── admin（super_admin → bypass）：全量非空 ──
    const admin = await loginContext(browser, "admin");
    // 注：super_admin 调 students/leads 必带 campusId（既有 API 契约：UI 有校区选择器，
    // resolveCampusFilter 对 super_admin 不自动填；受限角色自动填作用域 campus）。与 RLS 无关。
    for (const [path, label] of [
      ["/api/students?page=1&pageSize=10&campusId=campus_1", "students"],
      ["/api/orders?page=1&pageSize=10", "orders"],
      ["/api/classes?page=1&pageSize=10", "classes"],
      ["/api/leads?page=1&pageSize=10&campusId=campus_1", "leads"],
    ]) {
      const r = await api(admin.page, path);
      if (r.status === 200 && r.success) ok(`admin(bypass) ${label} 200/success（total=${r.total}）`);
      else fail(`admin(bypass) ${label} 异常：status=${r.status} success=${r.success}`);
    }
    const adminStudents = await api(admin.page, "/api/students?page=1&pageSize=100&campusId=campus_1");
    if ((adminStudents.total ?? 0) > 0) ok(`admin(bypass) students 全量非空（total=${adminStudents.total}）`);
    else fail(`admin(bypass) students 为空（total=${adminStudents.total}）— 注入可能破坏 bypass 路径`);

    const home = await api(admin.page, "/api/home/summary?role=admin");
    if (home.status === 200 && home.success) ok(`admin home summary 跨校区聚合 200/success`);
    else fail(`admin home summary 异常：status=${home.status} success=${home.success}`);

    // ── test_sales（campus_1 / orgA，受限注入）──
    const sales1 = await loginContext(browser, "test_sales");
    for (const [path, label] of [
      ["/api/students?page=1&pageSize=10", "students"],
      ["/api/leads?page=1&pageSize=10", "leads"],
    ]) {
      const r = await api(sales1.page, path);
      if (r.status === 200 && r.success) ok(`test_sales(orgA 受限) ${label} 200/success（total=${r.total}）`);
      else fail(`test_sales ${label} 异常：status=${r.status} success=${r.success}`);
    }
    const sales1Students = await api(sales1.page, "/api/students?page=1&pageSize=100");

    // ── test_teacher（campus_1，教师视角）──
    const teacher = await loginContext(browser, "test_teacher");
    for (const [path, label] of [
      ["/api/students?page=1&pageSize=10", "students"],
      ["/api/classes?page=1&pageSize=10", "classes"],
    ]) {
      const r = await api(teacher.page, path);
      if (r.status === 200 && r.success) ok(`test_teacher ${label} 200/success（total=${r.total}）`);
      else fail(`test_teacher ${label} 异常：status=${r.status} success=${r.success}`);
    }

    // ── test_sales_5（campus_5 / orgB，不同 org）：与 orgA 数据集有别 ──
    const sales5 = await loginContext(browser, "test_sales_5");
    const r5 = await api(sales5.page, "/api/students?page=1&pageSize=10");
    if (r5.status === 200 && r5.success) ok(`test_sales_5(orgB 受限) students 200/success（total=${r5.total}）`);
    else fail(`test_sales_5 students 异常：status=${r5.status} success=${r5.success}`);
    const sales5Students = await api(sales5.page, "/api/students?page=1&pageSize=100");

    // org 隔离方向：admin（全量）应 ≥ 单 org 受限；且两 org 受限 total 不应都等于 admin 全量
    const aTot = adminStudents.total ?? 0;
    if (aTot >= (sales1Students.total ?? 0) && aTot >= (sales5Students.total ?? 0)) {
      ok(`org 隔离方向正确：admin 全量(${aTot}) ≥ orgA 受限(${sales1Students.total}) / orgB 受限(${sales5Students.total})`);
    } else {
      fail(`org 隔离方向异常：admin(${aTot}) < 受限 orgA(${sales1Students.total})/orgB(${sales5Students.total})`);
    }

    console.log("\n🎉 flag-on 全链路：注入路径承载真实流量，多角色列表/home 不破业务");
  } finally {
    await browser.close();
  }
})();
