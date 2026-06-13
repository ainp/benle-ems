#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// M2.4 验证（dev）：FranchiseAgreement CRUD + terminate + 编辑严格守卫 + 加盟商类型约束
//
// 跑法：node scripts/verify-franchise-agreement-crud-dev.mjs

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

const TEST_ORG_CODE = `T_FA_${Date.now()}`;
const TEST_CONTRACT_NO_A = `FA-DEV-${Date.now()}-A`;
const TEST_CONTRACT_NO_B = `FA-DEV-${Date.now()}-B`;
let testOrgId = null;
let pendingAgreementId = null;
let activeAgreementId = null;

async function cleanup() {
  try {
    if (pendingAgreementId) psql(`DELETE FROM franchise_agreements WHERE id = '${pendingAgreementId}'`);
    if (activeAgreementId) psql(`DELETE FROM franchise_agreements WHERE id = '${activeAgreementId}'`);
    if (testOrgId) psql(`DELETE FROM organizations WHERE id = '${testOrgId}'`);
    note("cleanup 完成");
  } catch (e) { console.error("[cleanup]", e.message); }
}

const hqId = psql(`SELECT id FROM organizations WHERE code = 'HQ'`);
if (!hqId) { fail("夹具缺失：HQ"); process.exit(1); }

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

  const ready = await page.evaluate(async () => (await fetch("/api/franchise-agreements")).status);
  if (ready !== 200) { fail(`session/路由未就绪 status=${ready}`); return; }
  ok("登录 admin + /api/franchise-agreements 可访问");

  // ===== Case 1: 准备测试 franchisee =====
  const orgRes = await page.evaluate(async (code) => {
    const r = await fetch("/api/organizations", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ code, name: `测试加盟商-${code}`, type: "franchisee" }),
    });
    return { status: r.status, json: await r.json() };
  }, TEST_ORG_CODE);
  if (orgRes.json?.success && orgRes.json.data?.id) {
    testOrgId = orgRes.json.data.id;
    ok(`Case1 准备 franchisee ${TEST_ORG_CODE}`);
  } else { fail(`Case1 创建测试 franchisee 失败: ${JSON.stringify(orgRes)}`); return; }

  // ===== Case 2: POST 创建 status=2 待签协议 =====
  const c2 = await page.evaluate(async ({ orgId, contractNo }) => {
    const r = await fetch("/api/franchise-agreements", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        organizationId: orgId, contractNo,
        effectiveFrom: "2026-06-01T00:00:00.000Z",
        effectiveTo: "2027-05-31T00:00:00.000Z",
        status: 2, royaltyRate: 0.15, royaltyBase: "gross_revenue",
        monthlyManagementFee: 3000, settlementDay: 10,
      }),
    });
    return { status: r.status, json: await r.json() };
  }, { orgId: testOrgId, contractNo: TEST_CONTRACT_NO_A });
  if (c2.status === 200 && c2.json?.success && c2.json.data?.id) {
    pendingAgreementId = c2.json.data.id;
    ok(`Case2 POST 创建待签协议 ${TEST_CONTRACT_NO_A}`);
  } else { fail(`Case2 POST 失败: ${JSON.stringify(c2)}`); }

  // ===== Case 3: POST 拒绝挂到 HQ（type=direct） =====
  const c3 = await page.evaluate(async ({ hqId }) => {
    const r = await fetch("/api/franchise-agreements", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        organizationId: hqId, contractNo: `FA-INVALID-${Date.now()}`,
        effectiveFrom: "2026-06-01T00:00:00.000Z",
        effectiveTo: "2027-05-31T00:00:00.000Z",
        status: 2, royaltyRate: 0.10, royaltyBase: "net_revenue",
        monthlyManagementFee: 0, settlementDay: 15,
      }),
    });
    return { status: r.status, json: await r.json() };
  }, { hqId });
  if (c3.status !== 200 || !c3.json?.success) {
    ok(`Case3 拒绝挂 HQ（${c3.json?.error?.message ?? "—"}）`);
  } else {
    fail("Case3 应拒绝挂 HQ");
    if (c3.json?.data?.id) psql(`DELETE FROM franchise_agreements WHERE id = '${c3.json.data.id}'`);
  }

  // ===== Case 4: POST effectiveFrom >= effectiveTo → 400 VALIDATION_ERROR =====
  const c4 = await page.evaluate(async ({ orgId }) => {
    const r = await fetch("/api/franchise-agreements", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        organizationId: orgId, contractNo: `FA-INVALID-${Date.now()}`,
        effectiveFrom: "2027-01-01T00:00:00.000Z",
        effectiveTo: "2026-01-01T00:00:00.000Z",
        status: 2, royaltyRate: 0.15, royaltyBase: "gross_revenue",
        monthlyManagementFee: 0, settlementDay: 10,
      }),
    });
    return { status: r.status, json: await r.json() };
  }, { orgId: testOrgId });
  if (c4.status === 400 && c4.json?.error?.code === "VALIDATION_ERROR") {
    ok("Case4 effectiveFrom>=To 被 Zod refine 拒（VALIDATION_ERROR）");
  } else {
    fail(`Case4 应 400 VALIDATION_ERROR: ${JSON.stringify(c4)}`);
  }

  // ===== Case 5: POST 注入字段 → FORBIDDEN_FIELD =====
  const c5 = await page.evaluate(async ({ orgId }) => {
    const r = await fetch("/api/franchise-agreements", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        organizationId: orgId, contractNo: `FA-INJECT-${Date.now()}`,
        effectiveFrom: "2026-06-01T00:00:00.000Z",
        effectiveTo: "2027-05-31T00:00:00.000Z",
        status: 2, royaltyRate: 0.15, royaltyBase: "gross_revenue",
        monthlyManagementFee: 0, settlementDay: 10,
        id: "fake-id-injection",
      }),
    });
    return { status: r.status, json: await r.json() };
  }, { orgId: testOrgId });
  if (c5.status === 400 && c5.json?.error?.code === "FORBIDDEN_FIELD") {
    ok("Case5 注入 id 被 Zod strict 拒（FORBIDDEN_FIELD）");
  } else {
    fail(`Case5 应 400 FORBIDDEN_FIELD: ${JSON.stringify(c5)}`);
  }

  // ===== Case 6: PUT 修改待签协议（应成功） =====
  if (pendingAgreementId) {
    const c6 = await page.evaluate(async (id) => {
      const r = await fetch("/api/franchise-agreements", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          id, royaltyRate: 0.20, monthlyManagementFee: 5000, settlementDay: 15,
        }),
      });
      return { status: r.status, json: await r.json() };
    }, pendingAgreementId);
    if (c6.status === 200 && c6.json?.success && Number(c6.json.data.royaltyRate) === 0.2) {
      ok("Case6 PUT 待签协议 royaltyRate→0.20 成功");
    } else {
      fail(`Case6 PUT 失败: ${JSON.stringify(c6)}`);
    }
  }

  // ===== Case 7: 准备 status=1 协议测试编辑严格守卫 =====
  const c7Setup = await page.evaluate(async ({ orgId, contractNo }) => {
    const r = await fetch("/api/franchise-agreements", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        organizationId: orgId, contractNo,
        effectiveFrom: "2026-06-01T00:00:00.000Z",
        effectiveTo: "2027-05-31T00:00:00.000Z",
        status: 1, royaltyRate: 0.18, royaltyBase: "tuition_only",
        monthlyManagementFee: 4000, settlementDay: 5,
      }),
    });
    return { status: r.status, json: await r.json() };
  }, { orgId: testOrgId, contractNo: TEST_CONTRACT_NO_B });
  if (c7Setup.json?.success && c7Setup.json.data?.id) {
    activeAgreementId = c7Setup.json.data.id;
    ok(`Case7 准备 status=1 协议 ${TEST_CONTRACT_NO_B}`);
  } else { fail(`Case7 准备失败: ${JSON.stringify(c7Setup)}`); }

  // ===== Case 8: PUT 修改 status=1 协议应拒 =====
  if (activeAgreementId) {
    const c8 = await page.evaluate(async (id) => {
      const r = await fetch("/api/franchise-agreements", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id, royaltyRate: 0.30 }),
      });
      return { status: r.status, json: await r.json() };
    }, activeAgreementId);
    if (c8.status !== 200 || !c8.json?.success) {
      ok(`Case8 PUT status=1 协议被守卫拒（${c8.json?.error?.message ?? "—"}）`);
    } else {
      fail("Case8 应拒绝 PUT status=1 协议");
    }
  }

  // ===== Case 9: terminate reason<10 字 → 400 =====
  if (activeAgreementId) {
    const c9 = await page.evaluate(async (id) => {
      const r = await fetch(`/api/franchise-agreements/${id}/terminate`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ reason: "短" }),
      });
      return { status: r.status, json: await r.json() };
    }, activeAgreementId);
    if (c9.status === 400 && c9.json?.error?.code === "VALIDATION_ERROR") {
      ok("Case9 terminate reason<10 字被拒（VALIDATION_ERROR）");
    } else {
      fail(`Case9 应 400 VALIDATION_ERROR: ${JSON.stringify(c9)}`);
    }
  }

  // ===== Case 10: terminate 合法 reason → 成功 → status=0 + terminatedAt =====
  if (activeAgreementId) {
    const c10 = await page.evaluate(async (id) => {
      const r = await fetch(`/api/franchise-agreements/${id}/terminate`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ reason: "测试场景终止，双方协商一致结清" }),
      });
      return { status: r.status, json: await r.json() };
    }, activeAgreementId);
    if (c10.status === 200 && c10.json?.success && c10.json.data?.status === 0 && c10.json.data?.terminatedAt) {
      ok("Case10 terminate 成功 → status=0 + terminatedAt 写入");
    } else {
      fail(`Case10 terminate 失败: ${JSON.stringify(c10)}`);
    }
  }

  // ===== Case 11: terminate status=0 再次终止应拒 =====
  if (activeAgreementId) {
    const c11 = await page.evaluate(async (id) => {
      const r = await fetch(`/api/franchise-agreements/${id}/terminate`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ reason: "重复终止试探攻击场景模拟操作" }),
      });
      return { status: r.status, json: await r.json() };
    }, activeAgreementId);
    if (c11.status !== 200 || !c11.json?.success) {
      ok(`Case11 重复 terminate 被守卫拒（${c11.json?.error?.message ?? "—"}）`);
    } else {
      fail("Case11 应拒绝重复 terminate");
    }
  }

  // ===== Case 12: 七牛 PDF 上传（合同存储） =====
  const c12 = await page.evaluate(async () => {
    // 构造最小 PDF 字节
    const minimalPdf = "%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj 3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]>>endobj xref\n0 4\n0000000000 65535 f trailer<</Size 4/Root 1 0 R>>startxref 0 %%EOF";
    const blob = new Blob([minimalPdf], { type: "application/pdf" });
    const fd = new FormData();
    fd.append("file", blob, "test.pdf");
    fd.append("folder", "franchise/agreements");
    const r = await fetch("/api/upload", { method: "POST", body: fd });
    return { status: r.status, json: await r.json() };
  });
  if (c12.status === 200 && c12.json?.success && c12.json.data?.url) {
    ok(`Case12 七牛 PDF 上传成功 → ${c12.json.data.url.slice(0, 60)}...`);
  } else {
    fail(`Case12 PDF 上传失败: ${JSON.stringify(c12)}`);
  }

  // ===== Case 13: 设置页 franchise tab 内有「加盟协议」sub-tab =====
  await page.goto(`${BASE}/settings`);
  await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
  const franTab = page.locator('button[role="tab"]:has-text("加盟商")').first();
  if (await franTab.count() === 0) {
    fail("Case13 设置页未找到加盟商 tab");
  } else {
    await franTab.click();
    await page.waitForTimeout(300);
    const agSub = await page.locator('button[role="tab"]:has-text("加盟协议")').count();
    if (agSub > 0) ok("Case13 加盟商 tab 内含「加盟协议」sub-tab");
    else fail("Case13 加盟商 tab 下未找到「加盟协议」sub-tab");
  }

} finally {
  await browser.close();
  await cleanup();
}
})();

if (process.exitCode === 1) console.log("\n❌ 存在失败项");
else console.log("\n🎉 M2.4 FranchiseAgreement CRUD dev 全部断言通过");
