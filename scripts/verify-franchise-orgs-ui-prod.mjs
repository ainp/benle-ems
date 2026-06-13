#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// M2.3+M2.4 阶段 6.5 UI 重构 prod smoke（只读 8-10 case）：
//   - admin 登录
//   - /api/organizations 列表字段契约
//   - /api/organizations/[id] HQ 单详情
//   - /api/admin/campuses/by-organization?organizationId=HQ
//   - /api/user-organizations?organizationId=HQ 过滤
//   - /api/franchise-agreements 列表字段契约
//   - UI: /admin/franchise/organizations 列表页渲染
//   - UI: HQ 详情页 4 tab + campuses/agreements disabled
//   - 越权：sales 用户访问 by-organization 应 403（如 sales 账号配置则跑）
//
// 跑法：node scripts/verify-franchise-orgs-ui-prod.mjs

import { chromium } from "playwright";

const BASE = process.env.BASE ?? "https://ems.ben-le.cn";
const ADMIN_USER = "admin";
const ADMIN_PASS = adminPass();
const SALES_USER = process.env.SALES_USER ?? "sales01";
const SALES_PASS = process.env.SALES_PASS ?? "abc123abc";

const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };
const note = (m) => console.log(`ℹ️  ${m}`);

const browser = await chromium.launch({ headless: true });
await (async () => {
try {
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 }, ignoreHTTPSErrors: true });
  const page = await ctx.newPage();
  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"], input[type="text"]', ADMIN_USER);
  await page.fill('input[type="password"]', ADMIN_PASS);
  await page.click('button[type="submit"]');
  await page.waitForLoadState("networkidle", { timeout: 12000 }).catch(() => {});

  const ready = await page.evaluate(async () => (await fetch("/api/organizations")).status);
  if (ready !== 200) { fail(`session 未就绪 status=${ready}`); return; }
  ok("登录 admin + /api/organizations 可访问");

  // ===== Case 1: /api/organizations 列表字段契约 =====
  const c1 = await page.evaluate(async () => {
    const r = await fetch("/api/organizations");
    return { status: r.status, json: await r.json() };
  });
  if (c1.status === 200 && Array.isArray(c1.json?.data) && c1.json.data.length >= 1) {
    const hq = c1.json.data.find((o) => o.code === "HQ");
    if (hq && hq.id && hq.code === "HQ" && (hq.type === "direct" || hq.type === "hq")) {
      ok(`Case1 列表含 HQ id=${hq.id.slice(0,8)} type=${hq.type} 总数=${c1.json.data.length}`);
    } else { fail(`Case1 HQ 缺失或字段异常: ${JSON.stringify(hq)}`); }
  } else { fail(`Case1 列表异常: ${JSON.stringify({ status: c1.status, count: c1.json?.data?.length })}`); }

  const hqRow = c1.json.data.find((o) => o.code === "HQ");
  const hqId = hqRow.id;

  // ===== Case 2: /api/organizations/[id] HQ 单详情 =====
  const c2 = await page.evaluate(async (id) => {
    const r = await fetch(`/api/organizations/${id}`);
    return { status: r.status, json: await r.json() };
  }, hqId);
  if (c2.status === 200 && c2.json?.success && c2.json.data?.code === "HQ") {
    ok(`Case2 HQ 单详情字段正确 name=${c2.json.data.name}`);
  } else { fail(`Case2 HQ 单详情异常: ${JSON.stringify(c2)}`); }

  // ===== Case 3: /api/admin/campuses/by-organization?HQ =====
  const c3 = await page.evaluate(async (id) => {
    const r = await fetch(`/api/admin/campuses/by-organization?organizationId=${id}`);
    return { status: r.status, json: await r.json() };
  }, hqId);
  if (c3.status === 200 && Array.isArray(c3.json?.data)) {
    ok(`Case3 by-organization HQ 返回 ${c3.json.data.length} 校区`);
  } else { fail(`Case3 by-organization 异常: ${JSON.stringify({ status: c3.status })}`); }

  // ===== Case 4: /api/user-organizations?organizationId=HQ 过滤 =====
  const c4 = await page.evaluate(async (id) => {
    const r = await fetch(`/api/user-organizations?organizationId=${id}`);
    return { status: r.status, json: await r.json() };
  }, hqId);
  if (c4.status === 200 && Array.isArray(c4.json?.data) && c4.json.data.every((m) => m.organizationId === hqId)) {
    ok(`Case4 user-organizations 过滤生效 count=${c4.json.data.length}`);
  } else { fail(`Case4 过滤异常: ${JSON.stringify(c4)}`); }

  // ===== Case 5: /api/franchise-agreements 字段契约 =====
  const c5 = await page.evaluate(async () => {
    const r = await fetch("/api/franchise-agreements");
    return { status: r.status, json: await r.json() };
  });
  if (c5.status === 200 && Array.isArray(c5.json?.data)) {
    ok(`Case5 franchise-agreements 列表 count=${c5.json.data.length}`);
  } else { fail(`Case5 列表异常: ${JSON.stringify({ status: c5.status })}`); }

  // ===== Case 6: UI 列表页 /admin/franchise/organizations =====
  await page.goto(`${BASE}/admin/franchise/organizations`);
  await page.waitForLoadState("networkidle", { timeout: 12000 }).catch(() => {});
  const hasHQ = await page.locator(`text=HQ`).count();
  if (hasHQ >= 1) ok(`Case6 列表页渲染含 HQ`);
  else fail(`Case6 列表页缺 HQ`);

  // ===== Case 7: HQ 详情页 4 tab + campuses/agreements disabled =====
  await page.goto(`${BASE}/admin/franchise/organizations/${hqId}`);
  await page.waitForLoadState("networkidle", { timeout: 12000 }).catch(() => {});
  await page.waitForSelector(`button[role="tab"]:has-text("基本信息")`, { timeout: 8000 }).catch(() => {});
  const basicTab = page.locator(`button[role="tab"]:has-text("基本信息")`).first();
  const memberTab = page.locator(`button[role="tab"]:has-text("成员管理")`).first();
  const campusTab = page.locator(`button[role="tab"]:has-text("校区分配")`).first();
  const agreementTab = page.locator(`button[role="tab"]:has-text("加盟协议")`).first();
  const basicOk = (await basicTab.count()) >= 1;
  const memberOk = (await memberTab.count()) >= 1;
  const campusDisabled = (await campusTab.count()) >= 1 ? !(await campusTab.isEnabled()) : false;
  const agreementDisabled = (await agreementTab.count()) >= 1 ? !(await agreementTab.isEnabled()) : false;
  if (basicOk && memberOk && campusDisabled && agreementDisabled) {
    ok(`Case7 HQ 详情页 4 tab 渲染正确（基本信息/成员 可点；校区/合同 disabled）`);
  } else fail(`Case7 HQ 详情页 tab 异常 basic=${basicOk} member=${memberOk} campusD=${campusDisabled} agreementD=${agreementDisabled}`);

  // ===== Case 8: sidebar 入口 "加盟商管理" 存在 =====
  await page.goto(`${BASE}/`);
  await page.waitForLoadState("networkidle", { timeout: 12000 }).catch(() => {});
  const sidebarEntry = await page.locator(`a[href="/admin/franchise/organizations"], a[href$="/admin/franchise/organizations"]`).count();
  if (sidebarEntry >= 1) ok(`Case8 sidebar 「加盟商管理」入口存在`);
  else fail(`Case8 sidebar 缺入口`);

  // ===== Case 9: settings 页 已无「加盟商」tab（已迁移）=====
  await page.goto(`${BASE}/settings`);
  await page.waitForLoadState("networkidle", { timeout: 12000 }).catch(() => {});
  const oldTab = await page.locator(`button[role="tab"]:has-text("加盟商")`).count();
  if (oldTab === 0) ok(`Case9 settings 旧「加盟商」tab 已下线`);
  else fail(`Case9 settings 仍有「加盟商」tab count=${oldTab}`);

  // ===== Case 10: 越权 — sales 403（可选）=====
  const ctxSales = await browser.newContext({ viewport: { width: 1600, height: 1000 }, ignoreHTTPSErrors: true });
  const sPage = await ctxSales.newPage();
  await sPage.goto(`${BASE}/login`);
  await sPage.fill('input[name="username"], input[type="text"]', SALES_USER);
  await sPage.fill('input[type="password"]', SALES_PASS);
  await sPage.click('button[type="submit"]');
  await sPage.waitForLoadState("networkidle", { timeout: 12000 }).catch(() => {});
  const salesReady = await sPage.evaluate(async () => (await fetch("/api/auth/me")).status);
  if (salesReady === 200) {
    const c10 = await sPage.evaluate(async (id) => {
      const r = await fetch(`/api/admin/campuses/by-organization?organizationId=${id}`);
      return { status: r.status };
    }, hqId);
    if (c10.status === 403 || c10.status >= 400) {
      ok(`Case10 sales 越权访问 by-organization 被拒 status=${c10.status}`);
    } else fail(`Case10 sales 应该 403 实际 status=${c10.status}`);
  } else note(`sales 登录失败 status=${salesReady}，跳过 Case10`);
  await ctxSales.close();

} catch (e) {
  fail(`未捕获异常 ${e.message}`);
  console.error(e);
} finally {
  await browser.close();
}
})();

process.exit(process.exitCode ?? 0);
