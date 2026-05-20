#!/usr/bin/env node
/**
 * dev 验证：M6-C 全仓 P0 越权守卫修复
 *
 * 用 test_sales（持 campus_1）越权传 campusId=campus_5 → 应 403。
 * 6 个 route 覆盖：leads / coupons / classrooms / promotion-codes / campus-qr-codes / students
 *
 * 同时验证持合法校区时正常通过（200 + data 是该校区的）
 */
import { chromium } from "playwright";

const BASE = process.env.BASE ?? "https://ems-dev-claude.ben-le.net";
const results = [];
const ok = (m) => { console.log(`✅ ${m}`); results.push({ ok: true }); };
const fail = (m) => { console.log(`❌ ${m}`); results.push({ ok: false }); process.exitCode = 1; };

async function login(page, username, password = "abc123") {
  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"], input[type="text"]', username);
  await page.fill('input[type="password"]', password);
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/$|home|dashboard|change-password/, { timeout: 15000 }).catch(() => {});
  await page.waitForLoadState("networkidle", { timeout: 5000 }).catch(() => {});
}

// 越权用 campusId=campus_5（test_sales 持 campus_1，不持 campus_5）
// 合法用 campusId=campus_1，并加默认 page/pageSize 满足 schema 校验
const ROUTES = [
  { path: "/api/leads", query: "campusId=campus_5&page=1&pageSize=10", label: "leads 列表", legitQuery: "campusId=campus_1&page=1&pageSize=10" },
  { path: "/api/coupons", query: "campusId=campus_5&page=1&pageSize=10", label: "coupons 列表", legitQuery: "campusId=campus_1&page=1&pageSize=10" },
  { path: "/api/promotion-codes", query: "campusId=campus_5&page=1&pageSize=10", label: "promotion-codes 列表", legitQuery: "campusId=campus_1&page=1&pageSize=10" },
  { path: "/api/campus-qr-codes", query: "campusId=campus_5", label: "campus-qr-codes 列表", legitQuery: "campusId=campus_1" },
  { path: "/api/students", query: "campusId=campus_5&page=1&pageSize=10", label: "students 列表", legitQuery: "campusId=campus_1&page=1&pageSize=10" },
  // classrooms 走 admin 角色测合法场景（test_sales 无 classes:read 权限），但越权场景仍用 test_sales
  { path: "/api/classrooms", query: "campusId=campus_5", label: "classrooms 列表", legitQuery: null /* test_sales 无权限，跳过合法 */ },
];

const browser = await chromium.launch();
const ctx = await browser.newContext();
const page = await ctx.newPage();

try {
  await login(page, "test_sales");
  ok("test_sales 登录（持 campus_1）");

  // ====== 越权场景：每个 route 传 campusId=campus_5 → 期望 403 ======
  for (const r of ROUTES) {
    const url = `${BASE}${r.path}?${r.query}`;
    const resp = await page.request.get(url);
    const json = await resp.json().catch(() => ({}));
    (resp.status() === 403 && (json.error?.code === "FORBIDDEN" || json.message?.includes("校区") || json.error?.message?.includes("校区")))
      ? ok(`${r.label} 越权 status=403 ✓`)
      : fail(`${r.label} 越权未拦截 status=${resp.status()}: ${JSON.stringify(json).slice(0, 150)}`);
  }

  // ====== 合法场景：test_sales 有权限的 route 传 campusId=campus_1 → 期望 200/分页响应 ======
  for (const r of ROUTES) {
    if (!r.legitQuery) continue;
    const url = `${BASE}${r.path}?${r.legitQuery}`;
    const resp = await page.request.get(url);
    const json = await resp.json().catch(() => ({}));
    (resp.status() === 200 && (json.success === true || json.data !== undefined))
      ? ok(`${r.label} 合法 campusId=campus_1 通过 status=${resp.status()}`)
      : fail(`${r.label} 合法 campusId=campus_1 失败 status=${resp.status()}: ${JSON.stringify(json).slice(0, 200)}`);
  }

  // ====== classrooms 合法场景换 admin（test_sales 无 classes:read 权限）======
  await ctx.clearCookies();
  await login(page, "admin");
  const r = await page.request.get(`${BASE}/api/classrooms?campusId=campus_1`);
  const j = await r.json();
  (r.status() === 200 && j.success)
    ? ok(`classrooms 合法 admin+campus_1 通过 status=${r.status()}`)
    : fail(`classrooms admin+campus_1 失败 status=${r.status()}: ${JSON.stringify(j).slice(0, 200)}`);
} catch (e) {
  fail(`脚本异常：${e?.message ?? e}`);
} finally {
  await ctx.close();
  await browser.close();
}

const pass = results.filter((r) => r.ok).length;
console.log(`\n===== ${pass}/${results.length} ${pass === results.length ? "全绿" : "有失败"} =====`);
process.exit(pass === results.length ? 0 : 1);
