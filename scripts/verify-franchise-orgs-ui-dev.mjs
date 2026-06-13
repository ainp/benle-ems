#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// M2.3+M2.4 阶段 6.5 UI 重构验证（dev）：
//   - 列表页 /admin/franchise/organizations 渲染 + 跳转
//   - 详情页 /admin/franchise/organizations/[id] 4 tab 渲染
//   - GET /api/organizations/[id] 单详情
//   - GET /api/user-organizations?organizationId 过滤
//   - GET /api/franchise-agreements?organizationId 过滤
//   - GET /api/admin/campuses/by-organization 按 org 列校区
//   - PATCH /api/admin/campuses/[id]/organization HQ↔franchisee 单向重派
//     · same-org 拒绝
//     · franchisee↔franchisee 拒绝（D1）
//     · 成功路径双向
//   - 越权：sales 用户访问别人 org / 校区 by-organization 403
//
// 跑法：node scripts/verify-franchise-orgs-ui-dev.mjs

import { chromium } from "playwright";
import { execSync } from "node:child_process";

const BASE = process.env.BASE ?? "http://localhost:20300";
const ADMIN_USER = "admin";
const ADMIN_PASS = adminPass();
const SALES_USER = process.env.SALES_USER ?? "sales01";
const SALES_PASS = process.env.SALES_PASS ?? "abc123";

const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };
const note = (m) => console.log(`ℹ️  ${m}`);

function psql(sql) {
  return execSync(
    `docker exec postgres-claude psql -U ems -d ems -t -A -c ${JSON.stringify(sql)}`,
    { encoding: "utf8" }
  ).trim();
}

const stamp = Date.now();
const ORG_A_CODE = `T_FOU_A_${stamp}`;
const ORG_B_CODE = `T_FOU_B_${stamp}`;
const CAMPUS_NAME = `T_FOU_CAMPUS_${stamp}`;
let orgAId = null;
let orgBId = null;
let testCampusId = null;

const hqId = psql(`SELECT id FROM organizations WHERE code = 'HQ'`);
if (!hqId) { fail("夹具缺失：HQ"); process.exit(1); }

async function cleanup() {
  try {
    if (testCampusId) psql(`DELETE FROM campuses WHERE id = '${testCampusId}'`);
    if (orgAId) psql(`DELETE FROM user_organizations WHERE "organizationId" = '${orgAId}'`);
    if (orgBId) psql(`DELETE FROM user_organizations WHERE "organizationId" = '${orgBId}'`);
    if (orgAId) psql(`DELETE FROM organizations WHERE id = '${orgAId}'`);
    if (orgBId) psql(`DELETE FROM organizations WHERE id = '${orgBId}'`);
    note("cleanup 完成");
  } catch (e) { console.error("[cleanup]", e.message); }
}

const browser = await chromium.launch({ headless: true });
await (async () => {
try {
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const page = await ctx.newPage();
  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"], input[type="text"]', ADMIN_USER);
  await page.fill('input[type="password"]', ADMIN_PASS);
  await page.click('button[type="submit"]');
  await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});

  const ready = await page.evaluate(async () => (await fetch("/api/organizations")).status);
  if (ready !== 200) { fail(`session 未就绪 status=${ready}`); return; }
  ok("登录 admin + /api/organizations 可访问");

  // ===== 准备夹具 =====
  for (const code of [ORG_A_CODE, ORG_B_CODE]) {
    const r = await page.evaluate(async (c) => {
      const x = await fetch("/api/organizations", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ code: c, name: `测试加盟商-${c}`, type: "franchisee" }),
      });
      return { status: x.status, json: await x.json() };
    }, code);
    if (!r.json?.success) { fail(`准备 franchisee ${code} 失败: ${JSON.stringify(r)}`); return; }
    if (code === ORG_A_CODE) orgAId = r.json.data.id;
    else orgBId = r.json.data.id;
  }
  ok(`准备 ORG A=${orgAId.slice(0,8)} B=${orgBId.slice(0,8)}`);

  const campusRes = await page.evaluate(async (name) => {
    const r = await fetch("/api/campuses", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name, shortName: name.slice(-6) }),
    });
    return { status: r.status, json: await r.json() };
  }, CAMPUS_NAME);
  if (!campusRes.json?.success) { fail(`准备测试校区失败: ${JSON.stringify(campusRes)}`); return; }
  testCampusId = campusRes.json.data.id;
  ok(`准备测试校区 ${CAMPUS_NAME} id=${testCampusId.slice(0,8)}`);

  // 默认归 HQ（Extension 自动注入）
  const initOrgId = psql(`SELECT "organizationId" FROM campuses WHERE id = '${testCampusId}'`);
  if (initOrgId !== hqId) { fail(`新建校区 organizationId 默认应=HQ, 实际=${initOrgId}`); return; }
  ok("新建校区默认 organizationId=HQ（Extension 派生正确）");

  // ===== Case 1: GET /api/organizations/[id] 单详情 =====
  const c1 = await page.evaluate(async (id) => {
    const r = await fetch(`/api/organizations/${id}`);
    return { status: r.status, json: await r.json() };
  }, orgAId);
  if (c1.status === 200 && c1.json?.success && c1.json.data?.code === ORG_A_CODE) {
    ok(`Case1 GET /api/organizations/[id] 返回正确 code=${c1.json.data.code}`);
  } else { fail(`Case1 单详情失败: ${JSON.stringify(c1)}`); }

  // ===== Case 2: GET /api/organizations/[id] 不存在 → 404/404-like =====
  const c2 = await page.evaluate(async () => {
    const r = await fetch(`/api/organizations/notexistid_xxx_${Date.now()}`);
    return { status: r.status, json: await r.json() };
  });
  if (c2.status >= 400 && !c2.json?.success) {
    ok(`Case2 GET 不存在 org 返回错误 status=${c2.status}`);
  } else { fail(`Case2 不存在 org 应该返回错误, 实际: ${JSON.stringify(c2)}`); }

  // ===== Case 3: by-organization?organizationId=HQ 返回校区列表（含测试校区） =====
  const c3 = await page.evaluate(async (id) => {
    const r = await fetch(`/api/admin/campuses/by-organization?organizationId=${id}`);
    return { status: r.status, json: await r.json() };
  }, hqId);
  if (c3.status === 200 && Array.isArray(c3.json?.data) && c3.json.data.find((x) => x.id === testCampusId)) {
    ok(`Case3 by-organization HQ 返回 ${c3.json.data.length} 校区（含测试校区）`);
  } else { fail(`Case3 HQ by-organization 异常: ${JSON.stringify({ status: c3.status, count: c3.json?.data?.length })}`); }

  // ===== Case 4: PATCH 重派 testCampus HQ → orgA 成功 =====
  const c4 = await page.evaluate(async ({ campusId, targetId }) => {
    const r = await fetch(`/api/admin/campuses/${campusId}/organization`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ targetOrganizationId: targetId }),
    });
    return { status: r.status, json: await r.json() };
  }, { campusId: testCampusId, targetId: orgAId });
  if (c4.status === 200 && c4.json?.success && c4.json.data?.toOrg?.code === ORG_A_CODE) {
    ok(`Case4 HQ → orgA 重派成功 toOrg=${c4.json.data.toOrg.code}`);
  } else { fail(`Case4 重派失败: ${JSON.stringify(c4)}`); return; }

  // DB 验证
  const afterOrgId = psql(`SELECT "organizationId" FROM campuses WHERE id = '${testCampusId}'`);
  if (afterOrgId === orgAId) ok("Case4 DB 验证 campus.organizationId 已切到 orgA");
  else { fail(`Case4 DB 不一致: ${afterOrgId} vs ${orgAId}`); return; }

  // ===== Case 5: by-organization?organizationId=orgA 校区在里面 =====
  const c5 = await page.evaluate(async (id) => {
    const r = await fetch(`/api/admin/campuses/by-organization?organizationId=${id}`);
    return { status: r.status, json: await r.json() };
  }, orgAId);
  if (c5.json?.data?.find((x) => x.id === testCampusId)) {
    ok("Case5 by-organization orgA 含测试校区");
  } else { fail(`Case5 orgA 名下无该校区: ${JSON.stringify(c5)}`); }

  // ===== Case 6: 重派 same-org 拒绝 =====
  const c6 = await page.evaluate(async ({ campusId, targetId }) => {
    const r = await fetch(`/api/admin/campuses/${campusId}/organization`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ targetOrganizationId: targetId }),
    });
    return { status: r.status, json: await r.json() };
  }, { campusId: testCampusId, targetId: orgAId });
  if (c6.status >= 400 && !c6.json?.success && /相同|无需重派/.test(c6.json?.error?.message ?? "")) {
    ok(`Case6 same-org 重派被拒 msg="${c6.json?.error?.message}"`);
  } else { fail(`Case6 same-org 应该拒绝: ${JSON.stringify(c6)}`); }

  // ===== Case 7: franchisee → franchisee 重派被拒（D1）=====
  const c7 = await page.evaluate(async ({ campusId, targetId }) => {
    const r = await fetch(`/api/admin/campuses/${campusId}/organization`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ targetOrganizationId: targetId }),
    });
    return { status: r.status, json: await r.json() };
  }, { campusId: testCampusId, targetId: orgBId });
  if (c7.status >= 400 && /HQ.*加盟商|互划/.test(c7.json?.error?.message ?? "")) {
    ok(`Case7 franchisee↔franchisee 被拒 msg="${c7.json?.error?.message}"`);
  } else { fail(`Case7 加盟商互划应该拒绝: ${JSON.stringify(c7)}`); }

  // ===== Case 8: orgA → HQ 回收成功 =====
  const c8 = await page.evaluate(async ({ campusId, targetId }) => {
    const r = await fetch(`/api/admin/campuses/${campusId}/organization`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ targetOrganizationId: targetId }),
    });
    return { status: r.status, json: await r.json() };
  }, { campusId: testCampusId, targetId: hqId });
  if (c8.status === 200 && c8.json?.success && c8.json.data?.toOrg?.code === "HQ") {
    ok("Case8 orgA → HQ 回收成功");
  } else { fail(`Case8 回收失败: ${JSON.stringify(c8)}`); }

  // ===== Case 9: /api/user-organizations?organizationId 过滤 =====
  const c9 = await page.evaluate(async (id) => {
    const r = await fetch(`/api/user-organizations?organizationId=${id}`);
    return { status: r.status, json: await r.json() };
  }, orgAId);
  if (c9.status === 200 && Array.isArray(c9.json?.data) && c9.json.data.every((m) => m.organizationId === orgAId)) {
    ok(`Case9 user-organizations 过滤生效 count=${c9.json.data.length}`);
  } else { fail(`Case9 过滤异常: ${JSON.stringify(c9)}`); }

  // ===== Case 10: /api/franchise-agreements?organizationId 过滤 =====
  const c10 = await page.evaluate(async (id) => {
    const r = await fetch(`/api/franchise-agreements?organizationId=${id}`);
    return { status: r.status, json: await r.json() };
  }, orgAId);
  if (c10.status === 200 && Array.isArray(c10.json?.data) && c10.json.data.every((a) => a.organizationId === orgAId)) {
    ok(`Case10 franchise-agreements 过滤生效 count=${c10.json.data.length}`);
  } else { fail(`Case10 过滤异常: ${JSON.stringify(c10)}`); }

  // ===== Case 11: UI 列表页 /admin/franchise/organizations 渲染 =====
  await page.goto(`${BASE}/admin/franchise/organizations`);
  await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
  const hasOrgA = await page.locator(`text=${ORG_A_CODE}`).count();
  if (hasOrgA >= 1) ok(`Case11 列表页渲染含 ORG_A_CODE=${ORG_A_CODE}`);
  else { fail(`Case11 列表页缺 ORG_A_CODE`); }

  // ===== Case 12: 点击 ORG_A row 跳详情页 =====
  await Promise.all([
    page.waitForURL(`**/admin/franchise/organizations/${orgAId}`, { timeout: 8000 }).catch(() => {}),
    page.click(`tr:has-text("${ORG_A_CODE}") >> td:nth-child(1)`),
  ]);
  await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
  const url = page.url();
  if (url.includes(`/admin/franchise/organizations/${orgAId}`)) {
    ok(`Case12 跳转详情页成功 url=${url.split("/").slice(-2).join("/")}`);
  } else { fail(`Case12 跳转失败 url=${url}`); }

  // ===== Case 13: 详情页 4 个 tab 切换（franchisee 全可点）=====
  // tab label: "基本信息" / "成员管理" / "校区分配..." / "加盟协议..."
  await page.waitForSelector(`button[role="tab"]:has-text("基本信息")`, { timeout: 8000 }).catch(() => {});
  const tabsExpected = ["基本信息", "成员管理", "校区分配", "加盟协议"];
  let tabPass = 0;
  for (const t of tabsExpected) {
    const trigger = page.locator(`button[role="tab"]:has-text("${t}")`).first();
    const cnt = await trigger.count();
    if (cnt >= 1) {
      const enabled = await trigger.isEnabled();
      if (enabled) tabPass++;
    }
  }
  if (tabPass === tabsExpected.length) ok(`Case13 详情页 4 tab 全部可点（franchisee 模式）`);
  else fail(`Case13 tab 不全/不可点 pass=${tabPass}/${tabsExpected.length}`);

  // ===== Case 14: HQ 详情页 — 校区分配 & 加盟协议 应 disabled =====
  await page.goto(`${BASE}/admin/franchise/organizations/${hqId}`);
  await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
  const hqCampusTab = page.locator(`button[role="tab"]:has-text("校区分配")`).first();
  const hqAgreementTab = page.locator(`button[role="tab"]:has-text("加盟协议")`).first();
  const hqCampusDisabled = (await hqCampusTab.count()) >= 1 ? !(await hqCampusTab.isEnabled()) : false;
  const hqAgreementDisabled = (await hqAgreementTab.count()) >= 1 ? !(await hqAgreementTab.isEnabled()) : false;
  if (hqCampusDisabled && hqAgreementDisabled) ok("Case14 HQ 详情页 校区分配/加盟协议 tab 已禁用");
  else fail(`Case14 HQ tab disabled 异常 campus=${hqCampusDisabled} agreement=${hqAgreementDisabled}`);

  // ===== Case 14.5: lockedOrg 模式 UI 端到端新增成员（覆盖 Codex review 发现的 useEffect 清空 bug）=====
  // 回到 orgA 详情页 → 成员管理 tab → 「+ 新增成员」 → 选 user + scopeRole → 创建
  // 验证 POST /api/user-organizations 实际 body.organizationId 必须等于 orgA.id（不丢）
  await page.goto(`${BASE}/admin/franchise/organizations/${orgAId}`);
  await page.waitForSelector(`button[role="tab"]:has-text("成员管理")`, { timeout: 8000 }).catch(() => {});
  await page.click(`button[role="tab"]:has-text("成员管理")`);
  await page.waitForTimeout(500);

  const adminUserId = psql(`SELECT id FROM users WHERE username = '${ADMIN_USER}' LIMIT 1`);
  if (!adminUserId) { note("Case14.5 跳过 — 未找到 admin user_id"); }
  else {
    // 预先清理可能残留的 admin→orgA 绑定（避免 unique 冲突让本 case 误判）
    psql(`DELETE FROM user_organizations WHERE "userId" = '${adminUserId}' AND "organizationId" = '${orgAId}'`);

    let capturedPostBody = null;
    page.on("request", (req) => {
      if (req.method() === "POST" && req.url().includes("/api/user-organizations")) {
        try { capturedPostBody = JSON.parse(req.postData() ?? "{}"); } catch {}
      }
    });

    // 点击「+ 新增成员」按钮
    const openBtn = page.locator(`button:has-text("新增成员"), button:has-text("+ 新增成员")`).first();
    if ((await openBtn.count()) >= 1) {
      await openBtn.click();
      await page.waitForSelector(`[role="dialog"]:has-text("新增授权")`, { timeout: 5000 }).catch(() => {});

      // 选 user：第一个非 admin 的备选用户都行；这里用 admin 自己作 franchisee_admin
      // 触发 user select
      await page.locator(`[role="dialog"] button[role="combobox"]`).first().click();
      await page.waitForSelector(`[role="option"]`, { timeout: 3000 }).catch(() => {});
      await page.locator(`[role="option"]:has-text("admin")`).first().click().catch(async () => {
        // fallback：选第一个 option
        await page.locator(`[role="option"]`).first().click();
      });

      // 触发 scopeRole select
      await page.locator(`[role="dialog"] button[role="combobox"]`).nth(1).click();
      await page.waitForSelector(`[role="option"]:has-text("franchisee_admin")`, { timeout: 3000 }).catch(() => {});
      await page.locator(`[role="option"]:has-text("franchisee_admin")`).first().click();

      // 点击「创建」
      await page.locator(`[role="dialog"] button:has-text("创建")`).click();
      await page.waitForTimeout(1500);

      if (capturedPostBody && capturedPostBody.organizationId === orgAId) {
        ok(`Case14.5 lockedOrg UI 模式 POST body.organizationId 透传正确（无 useEffect 清空 bug 复发）`);
      } else if (capturedPostBody) {
        fail(`Case14.5 POST body 字段异常 captured=${JSON.stringify(capturedPostBody)}`);
      } else {
        fail(`Case14.5 未捕获到 POST 请求（可能 toast.error 拦下提交，复发 organizationId 丢失 bug）`);
      }
    } else { note("Case14.5 跳过 — 未找到「新增成员」按钮"); }
  }

  // ===== Case 15: 越权 — sales 用户访问 GET /api/admin/campuses/by-organization =====
  const ctxSales = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const sPage = await ctxSales.newPage();
  await sPage.goto(`${BASE}/login`);
  await sPage.fill('input[name="username"], input[type="text"]', SALES_USER);
  await sPage.fill('input[type="password"]', SALES_PASS);
  await sPage.click('button[type="submit"]');
  await sPage.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});

  const salesReady = await sPage.evaluate(async () => (await fetch("/api/auth/me")).status);
  if (salesReady === 200) {
    ok("sales 登录成功");
    const c15 = await sPage.evaluate(async (id) => {
      const r = await fetch(`/api/admin/campuses/by-organization?organizationId=${id}`);
      return { status: r.status, json: await r.json().catch(() => ({})) };
    }, orgAId);
    if (c15.status === 403 || (c15.status >= 400 && !c15.json?.success)) {
      ok(`Case15 sales 访问别人 org 校区列表被拒 status=${c15.status}`);
    } else { fail(`Case15 sales 应该 403 实际: ${JSON.stringify(c15)}`); }

    // ===== Case 16: 越权 — sales PATCH 校区重派应 403 =====
    const c16 = await sPage.evaluate(async ({ campusId, targetId }) => {
      const r = await fetch(`/api/admin/campuses/${campusId}/organization`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ targetOrganizationId: targetId }),
      });
      return { status: r.status, json: await r.json().catch(() => ({})) };
    }, { campusId: testCampusId, targetId: orgAId });
    if (c16.status === 403 || (c16.status >= 400 && !c16.json?.success)) {
      ok(`Case16 sales 重派校区被拒 status=${c16.status}`);
    } else { fail(`Case16 sales PATCH 应该 403 实际: ${JSON.stringify(c16)}`); }
  } else {
    note(`sales 登录失败 status=${salesReady}，跳过 Case15/16（账号未配置）`);
  }
  await ctxSales.close();

} catch (e) {
  fail(`未捕获异常 ${e.message}`);
  console.error(e);
} finally {
  await cleanup();
  await browser.close();
}
})();

process.exit(process.exitCode ?? 0);
