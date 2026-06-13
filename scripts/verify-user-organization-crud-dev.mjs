#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// M2.3c 验证（dev）：/api/user-organizations CRUD + scopeRole×orgType 兼容性 + minimum-1 守卫
//
// 用 test-admin（super_admin）登录避免自删风险；中间会借用 admin 那条 hq_admin 做"剩一条"链路测试，
// 最后用 psql 恢复 admin 的 hq_admin 关系，确保 dev 状态等幂。
//
// 跑法：node scripts/verify-user-organization-crud-dev.mjs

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

const TEST_ORG_CODE = `T_FR_M23C_${Date.now()}`;
const TEST_DIRECT_B_CODE = `T_DIRECT_B_${Date.now()}`;
let createdOrgId = null;
let createdDirectBId = null;
let createdUoId = null;
const restoreAdminHqAdmin = { needed: false, userId: null, organizationId: null };

async function cleanup() {
  try {
    if (createdUoId) {
      psql(`DELETE FROM user_organizations WHERE id = '${createdUoId}'`);
      note(`cleanup: 删测试授权 ${createdUoId}`);
    }
    if (createdOrgId) {
      psql(`DELETE FROM organizations WHERE id = '${createdOrgId}'`);
      note(`cleanup: 删测试主体 ${createdOrgId}`);
    }
    if (createdDirectBId) {
      psql(`DELETE FROM organizations WHERE id = '${createdDirectBId}'`);
      note(`cleanup: 删测试第二 direct 主体 ${createdDirectBId}`);
    }
    if (restoreAdminHqAdmin.needed) {
      psql(`INSERT INTO user_organizations (id, "userId", "organizationId", "scopeRole", "createdAt") VALUES ('cuid_restore_${Date.now()}', '${restoreAdminHqAdmin.userId}', '${restoreAdminHqAdmin.organizationId}', 'hq_admin', NOW()) ON CONFLICT ("userId", "organizationId") DO NOTHING`);
      note(`cleanup: 恢复 admin 的 HQ.hq_admin 授权`);
    }
  } catch (e) {
    console.error("[cleanup error]", e.message);
  }
}

(async () => {
  // 0. 取测试夹具：HQ id / admin id / test-admin id
  const hqId = psql(`SELECT id FROM organizations WHERE code = 'HQ'`);
  const adminUserId = psql(`SELECT id FROM users WHERE username = 'admin'`);
  const testAdminUserId = psql(`SELECT id FROM users WHERE username = 'test-admin'`);
  if (!hqId || !adminUserId || !testAdminUserId) {
    fail(`夹具缺失：hqId=${hqId} adminUserId=${adminUserId} testAdminUserId=${testAdminUserId}`);
    return;
  }
  note(`HQ=${hqId} admin=${adminUserId} test-admin=${testAdminUserId}`);

  const browser = await chromium.launch({ headless: true });
  try {
    const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
    const page = await ctx.newPage();
    await page.goto(`${BASE}/login`);
    await page.fill('input[name="username"], input[type="text"]', ADMIN_USER);
    await page.fill('input[type="password"]', ADMIN_PASS);
    await page.click('button[type="submit"]');
    await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
    const meCheck = await page.evaluate(async () => {
      const r = await fetch("/api/organizations");
      return { status: r.status };
    });
    if (meCheck.status !== 200) { fail(`session 未就绪：${JSON.stringify(meCheck)}`); return; }
    ok(`登录 ${ADMIN_USER}`);

    // ===== Case 1: GET 列表至少 2 条（M2.1 backfill 的 admin + test-admin） =====
    const c1 = await page.evaluate(async () => {
      const r = await fetch("/api/user-organizations");
      return { status: r.status, json: await r.json() };
    });
    if (c1.status === 200 && c1.json?.success && Array.isArray(c1.json.data) && c1.json.data.length >= 2) {
      const hqAdmins = c1.json.data.filter((r) => r.organization?.code === "HQ" && r.scopeRole === "hq_admin");
      if (hqAdmins.length >= 2) ok(`Case1 GET 列表 ${c1.json.data.length} 条，HQ.hq_admin ${hqAdmins.length} 条`);
      else fail(`Case1 HQ.hq_admin 应 ≥ 2 条，实际 ${hqAdmins.length}`);
    } else {
      fail(`Case1 GET 列表失败: ${JSON.stringify(c1)}`);
    }

    // ===== Case 2: 准备一个测试 franchisee 主体（POST /api/organizations） =====
    const orgRes = await page.evaluate(async (code) => {
      const r = await fetch("/api/organizations", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ code, name: `测试加盟商-${code}`, type: "franchisee" }),
      });
      return { status: r.status, json: await r.json() };
    }, TEST_ORG_CODE);
    if (orgRes.status === 200 && orgRes.json?.success && orgRes.json.data?.id) {
      createdOrgId = orgRes.json.data.id;
      ok(`Case2 准备测试 franchisee 主体 ${TEST_ORG_CODE}`);
    } else {
      fail(`Case2 创建测试 franchisee 失败: ${JSON.stringify(orgRes)}`);
      return;
    }

    // ===== Case 3: POST 合法授权：test-admin × test-franchisee × franchisee_owner =====
    const c3 = await page.evaluate(async ({ userId, organizationId }) => {
      const r = await fetch("/api/user-organizations", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ userId, organizationId, scopeRole: "franchisee_owner" }),
      });
      return { status: r.status, json: await r.json() };
    }, { userId: testAdminUserId, organizationId: createdOrgId });
    if (c3.status === 200 && c3.json?.success && c3.json.data?.id) {
      createdUoId = c3.json.data.id;
      ok(`Case3 POST 合法授权（franchisee_owner）：${createdUoId}`);
    } else {
      fail(`Case3 POST 应成功: ${JSON.stringify(c3)}`);
    }

    // ===== Case 4: POST 兼容性拒：franchisee_owner 不能挂 HQ =====
    const c4 = await page.evaluate(async ({ userId, hqId }) => {
      const r = await fetch("/api/user-organizations", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ userId, organizationId: hqId, scopeRole: "franchisee_owner" }),
      });
      return { status: r.status, json: await r.json() };
    }, { userId: testAdminUserId, hqId });
    if (c4.status !== 200 || !c4.json?.success) {
      ok(`Case4 拒绝 franchisee_owner → HQ（${c4.json?.error?.message ?? "—"}）`);
    } else {
      fail("Case4 应拒绝 franchisee_owner 挂 HQ");
      if (c4.json?.data?.id) psql(`DELETE FROM user_organizations WHERE id = '${c4.json.data.id}'`);
    }

    // ===== Case 5: POST 兼容性拒：hq_admin 不能挂 franchisee =====
    const c5 = await page.evaluate(async ({ userId, orgId }) => {
      const r = await fetch("/api/user-organizations", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ userId, organizationId: orgId, scopeRole: "hq_admin" }),
      });
      return { status: r.status, json: await r.json() };
    }, { userId: adminUserId, orgId: createdOrgId });
    if (c5.status !== 200 || !c5.json?.success) {
      ok(`Case5 拒绝 hq_admin → franchisee（${c5.json?.error?.message ?? "—"}）`);
    } else {
      fail("Case5 应拒绝 hq_admin 挂 franchisee");
      if (c5.json?.data?.id) psql(`DELETE FROM user_organizations WHERE id = '${c5.json.data.id}'`);
    }

    // ===== Case 6: POST 非白名单 scopeRole → 400 VALIDATION_ERROR =====
    const c6 = await page.evaluate(async ({ userId, orgId }) => {
      const r = await fetch("/api/user-organizations", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ userId, organizationId: orgId, scopeRole: "super_god" }),
      });
      return { status: r.status, json: await r.json() };
    }, { userId: testAdminUserId, orgId: hqId });
    if (c6.status === 400 && c6.json?.error?.code === "VALIDATION_ERROR") {
      ok("Case6 非白名单 scopeRole 被 Zod enum 拒（VALIDATION_ERROR）");
    } else {
      fail(`Case6 应 400 VALIDATION_ERROR：${JSON.stringify(c6)}`);
    }

    // ===== Case 7: POST 多传字段 → 400 FORBIDDEN_FIELD =====
    const c7 = await page.evaluate(async ({ userId, orgId }) => {
      const r = await fetch("/api/user-organizations", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          userId, organizationId: orgId, scopeRole: "hq_finance",
          id: "fake-id-injection",
        }),
      });
      return { status: r.status, json: await r.json() };
    }, { userId: testAdminUserId, orgId: hqId });
    if (c7.status === 400 && c7.json?.error?.code === "FORBIDDEN_FIELD") {
      ok("Case7 注入 id 被 Zod strict 拒（FORBIDDEN_FIELD）");
    } else {
      fail(`Case7 应 400 FORBIDDEN_FIELD：${JSON.stringify(c7)}`);
    }

    // ===== Case 8: POST 重复 (userId, organizationId) → 失败（@@unique） =====
    if (createdUoId) {
      const c8 = await page.evaluate(async ({ userId, orgId }) => {
        const r = await fetch("/api/user-organizations", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ userId, organizationId: orgId, scopeRole: "franchisee_admin" }),
        });
        return { status: r.status, json: await r.json() };
      }, { userId: testAdminUserId, orgId: createdOrgId });
      if (c8.status !== 200 || !c8.json?.success) {
        ok(`Case8 重复 (user×org) 授权被拒（${c8.json?.error?.code ?? "—"}）`);
      } else {
        fail("Case8 应拒绝重复 (user×org) 授权");
        if (c8.json?.data?.id) psql(`DELETE FROM user_organizations WHERE id = '${c8.json.data.id}'`);
      }
    }

    // ===== Case 9: DELETE 撤销刚建的合法授权 =====
    if (createdUoId) {
      const c9 = await page.evaluate(async (id) => {
        const r = await fetch(`/api/user-organizations?id=${id}`, { method: "DELETE" });
        return { status: r.status, json: await r.json() };
      }, createdUoId);
      if (c9.status === 200 && c9.json?.success) {
        ok("Case9 DELETE 撤销 franchisee_owner 成功");
        createdUoId = null;
      } else {
        fail(`Case9 DELETE 应成功: ${JSON.stringify(c9)}`);
      }
    }

    // ===== Case 10: minimum-1 守卫 — 先删 admin 的 hq_admin（剩 1 条），再删 test-admin 的 hq_admin（应拒） =====
    const adminUoRow = psql(`SELECT id FROM user_organizations WHERE "userId" = '${adminUserId}' AND "organizationId" = '${hqId}' AND "scopeRole" = 'hq_admin'`);
    const testAdminUoRow = psql(`SELECT id FROM user_organizations WHERE "userId" = '${testAdminUserId}' AND "organizationId" = '${hqId}' AND "scopeRole" = 'hq_admin'`);
    if (!adminUoRow || !testAdminUoRow) {
      fail(`Case10 夹具缺失：admin hq_admin=${adminUoRow} test-admin hq_admin=${testAdminUoRow}`);
    } else {
      // 10a: 删 admin 的 hq_admin → 还剩 1 条，应成功
      const c10a = await page.evaluate(async (id) => {
        const r = await fetch(`/api/user-organizations?id=${id}`, { method: "DELETE" });
        return { status: r.status, json: await r.json() };
      }, adminUoRow);
      if (c10a.status === 200 && c10a.json?.success) {
        restoreAdminHqAdmin.needed = true;
        restoreAdminHqAdmin.userId = adminUserId;
        restoreAdminHqAdmin.organizationId = hqId;
        ok("Case10a 删 admin 的 hq_admin（剩 1 条 test-admin）成功");
      } else {
        fail(`Case10a 应成功: ${JSON.stringify(c10a)}`);
      }

      // 10b: 删 test-admin 的 hq_admin → 这是最后 1 条，应被拒
      const c10b = await page.evaluate(async (id) => {
        const r = await fetch(`/api/user-organizations?id=${id}`, { method: "DELETE" });
        return { status: r.status, json: await r.json() };
      }, testAdminUoRow);
      if (c10b.status !== 200 || !c10b.json?.success) {
        ok(`Case10b minimum-1 守卫触发，拒绝删最后 1 条 HQ.hq_admin（${c10b.json?.error?.message ?? "—"}）`);
      } else {
        fail(`Case10b 应拒绝删最后 1 条 HQ.hq_admin: ${JSON.stringify(c10b)}`);
        // 守卫挂了 → 立即手工补回避免 dev 真没了 hq_admin
        psql(`INSERT INTO user_organizations (id, "userId", "organizationId", "scopeRole", "createdAt") VALUES ('cuid_emerg_${Date.now()}', '${testAdminUserId}', '${hqId}', 'hq_admin', NOW()) ON CONFLICT ("userId", "organizationId") DO NOTHING`);
      }
    }

    // ===== Case 12: 越权防御 — hq_admin 挂到第二个 type='direct' 主体（非 HQ）应拒 =====
    // 触发条件：当前 service 必须仅校验 org.code === 'HQ'，不能只看 type === 'direct'，
    // 否则该用户立即获得 orgScopeAll=true 派生 → 全局越权
    const directBRes = await page.evaluate(async (code) => {
      const r = await fetch("/api/organizations", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ code, name: `测试分公司-${code}`, type: "direct" }),
      });
      return { status: r.status, json: await r.json() };
    }, TEST_DIRECT_B_CODE);
    if (directBRes.status === 200 && directBRes.json?.success && directBRes.json.data?.id) {
      createdDirectBId = directBRes.json.data.id;
      const c12 = await page.evaluate(async ({ userId, orgId }) => {
        const r = await fetch("/api/user-organizations", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ userId, organizationId: orgId, scopeRole: "hq_admin" }),
        });
        return { status: r.status, json: await r.json() };
      }, { userId: adminUserId, orgId: createdDirectBId });
      if (c12.status !== 200 || !c12.json?.success) {
        ok(`Case12 越权防御：拒绝 hq_admin → 第二 direct 主体（${c12.json?.error?.message ?? "—"}）`);
      } else {
        fail(`Case12 ❌ 越权未拦截：hq_admin 挂到非 HQ direct 主体居然通过`);
        if (c12.json?.data?.id) psql(`DELETE FROM user_organizations WHERE id = '${c12.json.data.id}'`);
      }
    } else {
      fail(`Case12 准备第二 direct 主体失败: ${JSON.stringify(directBRes)}`);
    }

    // ===== Case 11: 设置页 加盟商 tab 内有「用户授权」sub-tab =====
    await page.goto(`${BASE}/settings`);
    await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
    const franTab = page.locator('button[role="tab"]:has-text("加盟商")').first();
    if (await franTab.count() === 0) {
      fail("Case11 设置页未找到加盟商 tab");
    } else {
      await franTab.click();
      await page.waitForTimeout(300);
      const authSub = await page.locator('button[role="tab"]:has-text("用户授权")').count();
      if (authSub > 0) ok("Case11 设置页加盟商 tab 内含「用户授权」sub-tab");
      else fail("Case11 加盟商 tab 下未发现「用户授权」sub-tab");
    }

  } finally {
    await browser.close();
    await cleanup();
  }

  if (process.exitCode === 1) console.log("\n❌ 存在失败项");
  else console.log("\n🎉 M2.3c UserOrganization CRUD dev 全部断言通过");
})();
