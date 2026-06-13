#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// M2.3c 验证（prod smoke）：/api/user-organizations CRUD
//
// 不触碰 prod 现有 HQ.hq_admin（不测 minimum-1 守卫，避免破坏 prod 状态）
// 仅做：列表读 + 临时 franchisee 主体 + 临时授权（写后即删） + tab 可见
//
// 跑法：node scripts/verify-user-organization-crud-prod.mjs

import { chromium } from "playwright";
import { execSync } from "node:child_process";

const BASE = process.env.BASE ?? "https://ems.ben-le.cn";
const ADMIN_USER = process.env.ADMIN_USER ?? "admin";
const ADMIN_PASS = adminPass();
const VPS_HOST = process.env.VPS_HOST ?? "ems.ben-le.cn";
const VPS_USER = process.env.VPS_USER ?? "deploy";
const VPS_PORT = process.env.VPS_PORT ?? "22";
const PG_USER = process.env.PG_USER ?? "ems_prod";
const PG_DB = process.env.PG_DB ?? "ems";

const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };
const note = (m) => console.log(`ℹ️  ${m}`);

function psqlRemote(sql) {
  const dockerCmd = `docker exec postgres-claude psql -U ${PG_USER} -d ${PG_DB} -t -A -c ${JSON.stringify(sql)}`;
  return execSync(`ssh -p ${VPS_PORT} ${VPS_USER}@${VPS_HOST} ${JSON.stringify(dockerCmd)}`, { encoding: "utf8" }).trim();
}

const TEST_ORG_CODE = `T_FR_PROD_${Date.now()}`;
const TEST_DIRECT_B_CODE = `T_DIRECT_B_PROD_${Date.now()}`;
let createdOrgId = null;
let createdDirectBId = null;
let createdUoId = null;

async function cleanup() {
  try {
    if (createdUoId) {
      psqlRemote(`DELETE FROM user_organizations WHERE id = '${createdUoId}'`);
      note(`cleanup: 删测试授权 ${createdUoId}`);
    }
    if (createdOrgId) {
      psqlRemote(`DELETE FROM organizations WHERE id = '${createdOrgId}'`);
      note(`cleanup: 删测试主体 ${createdOrgId}`);
    }
    if (createdDirectBId) {
      psqlRemote(`DELETE FROM organizations WHERE id = '${createdDirectBId}'`);
      note(`cleanup: 删测试第二 direct 主体 ${createdDirectBId}`);
    }
  } catch (e) {
    console.error("[cleanup]", e.message);
  }
}

(async () => {
  // 0. 取夹具
  const hqId = psqlRemote(`SELECT id FROM organizations WHERE code = 'HQ'`);
  const adminUserId = psqlRemote(`SELECT id FROM users WHERE username = 'admin'`);
  if (!hqId || !adminUserId) {
    fail(`prod 夹具缺失：hqId=${hqId} adminUserId=${adminUserId}`);
    return;
  }
  note(`prod HQ=${hqId} admin=${adminUserId}`);

  const browser = await chromium.launch({ headless: true });
  try {
    const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 }, ignoreHTTPSErrors: true });
    const page = await ctx.newPage();
    await page.goto(`${BASE}/login`);
    await page.fill('input[name="username"], input[type="text"]', ADMIN_USER);
    await page.fill('input[type="password"]', ADMIN_PASS);
    await page.click('button[type="submit"]');
    await page.waitForLoadState("networkidle", { timeout: 10000 }).catch(() => {});
    const meCheck = await page.evaluate(async () => {
      const r = await fetch("/api/organizations");
      return { status: r.status };
    });
    if (meCheck.status !== 200) { fail(`prod session 未就绪：${JSON.stringify(meCheck)}`); return; }
    ok("prod 登录 admin");

    // ===== Case 1: GET 列表至少 1 条 HQ.hq_admin =====
    const c1 = await page.evaluate(async () => {
      const r = await fetch("/api/user-organizations");
      return { status: r.status, json: await r.json() };
    });
    if (c1.status === 200 && c1.json?.success && Array.isArray(c1.json.data)) {
      const hqAdmins = c1.json.data.filter((r) => r.organization?.code === "HQ" && r.scopeRole === "hq_admin");
      if (hqAdmins.length >= 1) ok(`Case1 prod GET 列表 ${c1.json.data.length} 条，HQ.hq_admin ${hqAdmins.length} 条`);
      else fail(`Case1 prod HQ.hq_admin 应 ≥ 1 条`);
    } else {
      fail(`Case1 prod GET 列表失败: ${JSON.stringify(c1)}`);
    }

    // ===== Case 2: 准备测试 franchisee =====
    const orgRes = await page.evaluate(async (code) => {
      const r = await fetch("/api/organizations", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ code, name: `prod 烟测加盟商-${code}`, type: "franchisee" }),
      });
      return { status: r.status, json: await r.json() };
    }, TEST_ORG_CODE);
    if (orgRes.status === 200 && orgRes.json?.success && orgRes.json.data?.id) {
      createdOrgId = orgRes.json.data.id;
      ok(`Case2 prod 准备测试 franchisee ${TEST_ORG_CODE}`);
    } else {
      fail(`Case2 prod 创建测试 franchisee 失败: ${JSON.stringify(orgRes)}`);
      return;
    }

    // ===== Case 3: POST 合法授权 admin × test-franchisee × franchisee_owner =====
    const c3 = await page.evaluate(async ({ userId, organizationId }) => {
      const r = await fetch("/api/user-organizations", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ userId, organizationId, scopeRole: "franchisee_owner" }),
      });
      return { status: r.status, json: await r.json() };
    }, { userId: adminUserId, organizationId: createdOrgId });
    if (c3.status === 200 && c3.json?.success && c3.json.data?.id) {
      createdUoId = c3.json.data.id;
      ok(`Case3 prod POST 合法授权（franchisee_owner）：${createdUoId}`);
    } else {
      fail(`Case3 prod POST 应成功: ${JSON.stringify(c3)}`);
    }

    // ===== Case 4: POST 兼容性拒：franchisee_owner 不能挂 HQ =====
    const c4 = await page.evaluate(async ({ userId, hqId }) => {
      const r = await fetch("/api/user-organizations", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ userId, organizationId: hqId, scopeRole: "franchisee_owner" }),
      });
      return { status: r.status, json: await r.json() };
    }, { userId: adminUserId, hqId });
    if (c4.status !== 200 || !c4.json?.success) {
      ok(`Case4 prod 拒绝 franchisee_owner → HQ`);
    } else {
      fail("Case4 应拒绝 franchisee_owner 挂 HQ");
      if (c4.json?.data?.id) psqlRemote(`DELETE FROM user_organizations WHERE id = '${c4.json.data.id}'`);
    }

    // ===== Case 5: POST 注入字段 → FORBIDDEN_FIELD =====
    const c5 = await page.evaluate(async ({ userId, orgId }) => {
      const r = await fetch("/api/user-organizations", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ userId, organizationId: orgId, scopeRole: "hq_finance", id: "fake-id" }),
      });
      return { status: r.status, json: await r.json() };
    }, { userId: adminUserId, orgId: hqId });
    if (c5.status === 400 && c5.json?.error?.code === "FORBIDDEN_FIELD") {
      ok("Case5 prod 注入 id 被 Zod strict 拒（FORBIDDEN_FIELD）");
    } else {
      fail(`Case5 prod 应 400 FORBIDDEN_FIELD：${JSON.stringify(c5)}`);
    }

    // ===== Case 6: DELETE 撤销刚建的授权 =====
    if (createdUoId) {
      const c6 = await page.evaluate(async (id) => {
        const r = await fetch(`/api/user-organizations?id=${id}`, { method: "DELETE" });
        return { status: r.status, json: await r.json() };
      }, createdUoId);
      if (c6.status === 200 && c6.json?.success) {
        ok("Case6 prod DELETE 撤销 franchisee_owner 成功");
        createdUoId = null;
      } else {
        fail(`Case6 prod DELETE 应成功: ${JSON.stringify(c6)}`);
      }
    }

    // ===== Case 8: 越权防御 — hq_admin 挂到第二个 type='direct' 主体（非 HQ）应拒 =====
    const directBRes = await page.evaluate(async (code) => {
      const r = await fetch("/api/organizations", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ code, name: `prod 烟测分公司-${code}`, type: "direct" }),
      });
      return { status: r.status, json: await r.json() };
    }, TEST_DIRECT_B_CODE);
    if (directBRes.status === 200 && directBRes.json?.success && directBRes.json.data?.id) {
      createdDirectBId = directBRes.json.data.id;
      const c8 = await page.evaluate(async ({ userId, orgId }) => {
        const r = await fetch("/api/user-organizations", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ userId, organizationId: orgId, scopeRole: "hq_admin" }),
        });
        return { status: r.status, json: await r.json() };
      }, { userId: adminUserId, orgId: createdDirectBId });
      if (c8.status !== 200 || !c8.json?.success) {
        ok(`Case8 prod 越权防御：拒绝 hq_admin → 第二 direct 主体`);
      } else {
        fail(`Case8 prod ❌ 越权未拦截`);
        if (c8.json?.data?.id) psqlRemote(`DELETE FROM user_organizations WHERE id = '${c8.json.data.id}'`);
      }
    } else {
      fail(`Case8 prod 准备第二 direct 主体失败: ${JSON.stringify(directBRes)}`);
    }

    // ===== Case 7: 设置页 加盟商 tab 内有「用户授权」sub-tab =====
    await page.goto(`${BASE}/settings`);
    await page.waitForLoadState("networkidle", { timeout: 10000 }).catch(() => {});
    const franTab = page.locator('button[role="tab"]:has-text("加盟商")').first();
    if (await franTab.count() === 0) {
      fail("Case7 prod 设置页未找到加盟商 tab");
    } else {
      await franTab.click();
      await page.waitForTimeout(500);
      const authSub = await page.locator('button[role="tab"]:has-text("用户授权")').count();
      if (authSub > 0) ok("Case7 prod 设置页加盟商 tab 内含「用户授权」sub-tab");
      else fail("Case7 prod 加盟商 tab 下未发现「用户授权」sub-tab");
    }

  } finally {
    await browser.close();
    await cleanup();
  }

  if (process.exitCode === 1) console.log("\n❌ prod 存在失败项");
  else console.log("\n🎉 M2.3c UserOrganization CRUD prod smoke 全部断言通过");
})();
