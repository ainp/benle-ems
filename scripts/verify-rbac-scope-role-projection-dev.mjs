#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// M2.3d 验证（dev）：scopeRole 投影 + franchise:* 权限点（端到端）
//
// 4 段：
//   A. admin（super_admin）经新 withAuth({permission}) 链路访问 franchise:* → 200（旧路径不破坏）
//   B. sales 用户访问 franchise:* → 403（无 super_admin role + 无 hq_admin scope）
//   C. sales 用户临时挂 hq_admin scopeRole → 重登录 → 投影成 super_admin → 访问 franchise:* → 200
//   D. cleanup 删测试授权，确保 dev 状态等幂
//
// 跑法：node scripts/verify-rbac-scope-role-projection-dev.mjs

import { chromium } from "playwright";
import { execSync } from "node:child_process";

const BASE = process.env.BASE ?? "http://localhost:20300";
const ADMIN_USER = "admin";
const ADMIN_PASS = adminPass();

const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };
const note = (m) => console.log(`ℹ️  ${m}`);

function psql(sql) {
  return execSync(
    `docker exec postgres-claude psql -U ems -d ems -t -A -c ${JSON.stringify(sql)}`,
    { encoding: "utf8" }
  ).trim();
}

let tempUoId = null;

async function cleanup() {
  try {
    if (tempUoId) {
      psql(`DELETE FROM user_organizations WHERE id = '${tempUoId}'`);
      note(`cleanup: 删测试 hq_admin 授权 ${tempUoId}`);
    }
  } catch (e) { console.error("[cleanup]", e.message); }
}

// 0. 取夹具：用 test_sales（专用测试账号，密码固定 abc123 + mustChangePassword=false）
const hqId = psql(`SELECT id FROM organizations WHERE code = 'HQ'`);
const salesUsername = "test_sales";
const salesUserId = psql(`SELECT id FROM users WHERE username='${salesUsername}' AND "deletedAt" IS NULL`);
if (!hqId || !salesUserId || !salesUsername) {
  fail(`夹具缺失：hqId=${hqId} salesUserId=${salesUserId} salesUsername=${salesUsername}`);
  process.exit(1);
}
note(`HQ=${hqId} sales=${salesUsername} (${salesUserId})`);

const browser = await chromium.launch({ headless: true });
try {
  // ===== 段 A: admin 仍 200 =====
  const adminCtx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const adminPage = await adminCtx.newPage();
  await adminPage.goto(`${BASE}/login`);
  await adminPage.fill('input[name="username"], input[type="text"]', ADMIN_USER);
  await adminPage.fill('input[type="password"]', ADMIN_PASS);
  await adminPage.click('button[type="submit"]');
  await adminPage.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});

  const a1 = await adminPage.evaluate(async () => {
    const r = await fetch("/api/organizations");
    return { status: r.status };
  });
  if (a1.status === 200) ok("A1 admin GET /api/organizations → 200");
  else fail(`A1 admin GET 期望 200，实际 ${a1.status}`);

  const a2 = await adminPage.evaluate(async () => {
    const r = await fetch("/api/user-organizations");
    return { status: r.status };
  });
  if (a2.status === 200) ok("A2 admin GET /api/user-organizations → 200");
  else fail(`A2 admin GET 期望 200，实际 ${a2.status}`);

  // ===== 段 B: sales 用户越权拦截 =====
  const salesCtx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const salesPage = await salesCtx.newPage();
  await salesPage.goto(`${BASE}/login`);
  await salesPage.fill('input[name="username"], input[type="text"]', salesUsername);
  await salesPage.fill('input[type="password"]', "abc123");
  await salesPage.click('button[type="submit"]');
  await salesPage.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});

  const sessionCheck = await salesPage.evaluate(async () => {
    const r = await fetch("/api/students?page=1&pageSize=1");
    return { status: r.status };
  });
  if (sessionCheck.status !== 200) {
    fail(`B sales 登录失败 status=${sessionCheck.status}（密码可能不是 abc123）— 跳过段 B/C`);
  } else {
    ok(`B0 sales 用户 ${salesUsername} 登录成功`);

    const b1 = await salesPage.evaluate(async () => {
      const r = await fetch("/api/organizations");
      return { status: r.status, json: await r.json() };
    });
    if (b1.status === 403) ok("B1 sales GET /api/organizations → 403");
    else fail(`B1 sales 应 403：${b1.status} ${JSON.stringify(b1.json)}`);

    const b2 = await salesPage.evaluate(async () => {
      const r = await fetch("/api/user-organizations");
      return { status: r.status, json: await r.json() };
    });
    if (b2.status === 403) ok("B2 sales GET /api/user-organizations → 403");
    else fail(`B2 sales 应 403：${b2.status} ${JSON.stringify(b2.json)}`);

    const b3 = await salesPage.evaluate(async () => {
      const r = await fetch("/api/organizations", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ code: "T_INJECT_FAIL", name: "x", type: "franchisee" }),
      });
      return { status: r.status };
    });
    if (b3.status === 403) ok("B3 sales POST /api/organizations → 403");
    else fail(`B3 sales 应 403：${b3.status}`);

    // ===== 段 C: 给 sales 挂 hq_admin scope → 重新登录 → 投影生效 =====
    const cuid = `cuid_test_${Date.now()}`;
    psql(`INSERT INTO user_organizations (id, "userId", "organizationId", "scopeRole", "createdAt") VALUES ('${cuid}', '${salesUserId}', '${hqId}', 'hq_admin', NOW()) ON CONFLICT ("userId", "organizationId") DO UPDATE SET "scopeRole" = 'hq_admin' RETURNING id`);
    tempUoId = psql(`SELECT id FROM user_organizations WHERE "userId"='${salesUserId}' AND "organizationId"='${hqId}'`);
    note(`段 C 准备：sales 临时挂 HQ.hq_admin（${tempUoId}）`);

    // 必须用新 context 完整重登录，让 jwt callback 重新算 scopeRoles
    const salesCtx2 = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
    const salesPage2 = await salesCtx2.newPage();
    await salesPage2.goto(`${BASE}/login`);
    await salesPage2.fill('input[name="username"], input[type="text"]', salesUsername);
    await salesPage2.fill('input[type="password"]', "abc123");
    await salesPage2.click('button[type="submit"]');
    await salesPage2.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});

    const c1 = await salesPage2.evaluate(async () => {
      const r = await fetch("/api/organizations");
      return { status: r.status, json: await r.json() };
    });
    if (c1.status === 200 && c1.json?.success) ok("C1 sales+hq_admin GET /api/organizations → 200（投影生效）");
    else fail(`C1 投影未生效：${c1.status} ${JSON.stringify(c1.json)}`);

    const c2 = await salesPage2.evaluate(async () => {
      const r = await fetch("/api/user-organizations");
      return { status: r.status, json: await r.json() };
    });
    if (c2.status === 200 && c2.json?.success) ok("C2 sales+hq_admin GET /api/user-organizations → 200（投影生效）");
    else fail(`C2 投影未生效：${c2.status} ${JSON.stringify(c2.json)}`);

    // 验证 ctx 的精度：sales 用户即便挂了 hq_admin，roles 仍是 ["sales"]，isSuperAdmin 应该 false
    // 间接验证：访问需要 settings:read 的端点（campus_admin 在矩阵里），sales+hq_admin 投影后应 200
    const c3 = await salesPage2.evaluate(async () => {
      const r = await fetch("/api/users?simple=true");
      return { status: r.status };
    });
    if (c3.status === 200) ok("C3 sales+hq_admin GET /api/users?simple=true → 200（simple 模式仅需登录）");
    else fail(`C3 sales+hq_admin 即便 simple 模式也失败：${c3.status}`);

    // ===== 段 D: franchisee_* 撤回投影守护（Codex review #187）=====
    // 撤换 sales 的 scopeRole 为 franchisee_owner → 重登录 → franchise:* 应继续 403
    psql(`UPDATE user_organizations SET "scopeRole" = 'franchisee_owner' WHERE id = '${tempUoId}'`);
    note(`段 D 准备：sales 改挂 franchisee_owner（${tempUoId}），验证未被投影成 campus_admin`);

    const salesCtx3 = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
    const salesPage3 = await salesCtx3.newPage();
    await salesPage3.goto(`${BASE}/login`);
    await salesPage3.fill('input[name="username"], input[type="text"]', salesUsername);
    await salesPage3.fill('input[type="password"]', "abc123");
    await salesPage3.click('button[type="submit"]');
    await salesPage3.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});

    const d1 = await salesPage3.evaluate(async () => {
      const r = await fetch("/api/organizations");
      return { status: r.status };
    });
    if (d1.status === 403) ok("D1 sales+franchisee_owner GET /api/organizations → 403（撤回投影守护）");
    else fail(`D1 franchisee_* 被错误投影：${d1.status}`);

    // 同时验证 sales+franchisee_owner 不会越权拿 campus_admin 等价权限
    // settings:write 矩阵 = [super_admin, campus_admin]
    // 用 holidays POST（permission: settings:write）做越权探测
    const d2 = await salesPage3.evaluate(async () => {
      const r = await fetch("/api/holidays", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "FAIL_TEST_HOLIDAY", date: "2099-01-01" }),
      });
      return { status: r.status };
    });
    if (d2.status === 403) {
      ok(`D2 sales+franchisee_owner POST /api/holidays (settings:write) → 403（未被错升为 campus_admin）`);
    } else {
      fail(`D2 franchisee_* 被错误投影成 campus_admin：${d2.status}（应 403）`);
    }
  }

} finally {
  await browser.close();
  await cleanup();
}

if (process.exitCode === 1) console.log("\n❌ 存在失败项");
else console.log("\n🎉 M2.3d RBAC scopeRole 投影 dev 全部断言通过");
