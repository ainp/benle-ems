#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// M2.4 验证（prod smoke）：FranchiseAgreement CRUD 主路径 + terminate + 七牛 PDF 上传
//
// 跑法：node scripts/verify-franchise-agreement-crud-prod.mjs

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

const TEST_ORG_CODE = `T_FA_PROD_${Date.now()}`;
const TEST_CONTRACT_NO = `FA-PROD-${Date.now()}`;
let testOrgId = null;
let testAgreementId = null;

async function cleanup() {
  try {
    if (testAgreementId) psqlRemote(`DELETE FROM franchise_agreements WHERE id = '${testAgreementId}'`);
    if (testOrgId) psqlRemote(`DELETE FROM organizations WHERE id = '${testOrgId}'`);
    note("prod cleanup 完成");
  } catch (e) { console.error("[cleanup]", e.message); }
}

const browser = await chromium.launch({ headless: true });
await (async () => {
  try {
    const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 }, ignoreHTTPSErrors: true });
    const page = await ctx.newPage();
    await page.goto(`${BASE}/login`);
    await page.fill('input[name="username"], input[type="text"]', ADMIN_USER);
    await page.fill('input[type="password"]', ADMIN_PASS);
    await page.click('button[type="submit"]');
    await page.waitForLoadState("networkidle", { timeout: 10000 }).catch(() => {});

    const ready = await page.evaluate(async () => (await fetch("/api/franchise-agreements")).status);
    if (ready !== 200) { fail(`prod session/路由未就绪 status=${ready}`); return; }
    ok("prod 登录 admin + /api/franchise-agreements 可访问");

    // 1. 准备 franchisee
    const orgRes = await page.evaluate(async (code) => {
      const r = await fetch("/api/organizations", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ code, name: `prod 烟测加盟商-${code}`, type: "franchisee" }),
      });
      return { status: r.status, json: await r.json() };
    }, TEST_ORG_CODE);
    if (orgRes.json?.success && orgRes.json.data?.id) {
      testOrgId = orgRes.json.data.id;
      ok("prod 准备 franchisee");
    } else { fail(`prod 创建 franchisee 失败: ${JSON.stringify(orgRes)}`); return; }

    // 2. POST 创建 status=1 协议
    const c2 = await page.evaluate(async ({ orgId, contractNo }) => {
      const r = await fetch("/api/franchise-agreements", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          organizationId: orgId, contractNo,
          effectiveFrom: "2026-06-01T00:00:00.000Z",
          effectiveTo: "2027-05-31T00:00:00.000Z",
          status: 1, royaltyRate: 0.15, royaltyBase: "gross_revenue",
          monthlyManagementFee: 3000, settlementDay: 10,
        }),
      });
      return { status: r.status, json: await r.json() };
    }, { orgId: testOrgId, contractNo: TEST_CONTRACT_NO });
    if (c2.json?.success && c2.json.data?.id) {
      testAgreementId = c2.json.data.id;
      ok("prod POST 创建 status=1 协议");
    } else { fail(`prod POST 失败: ${JSON.stringify(c2)}`); }

    // 3. PUT status=1 应拒（编辑严格守卫）
    if (testAgreementId) {
      const c3 = await page.evaluate(async (id) => {
        const r = await fetch("/api/franchise-agreements", {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ id, royaltyRate: 0.30 }),
        });
        return { status: r.status, json: await r.json() };
      }, testAgreementId);
      if (c3.status !== 200 || !c3.json?.success) ok("prod PUT status=1 被守卫拒");
      else fail("prod 应拒绝 PUT status=1");
    }

    // 4. terminate 合法
    if (testAgreementId) {
      const c4 = await page.evaluate(async (id) => {
        const r = await fetch(`/api/franchise-agreements/${id}/terminate`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ reason: "prod 烟测验证流程主动终止" }),
        });
        return { status: r.status, json: await r.json() };
      }, testAgreementId);
      if (c4.status === 200 && c4.json?.success && c4.json.data?.status === 0) {
        ok("prod terminate 成功 → status=0");
      } else { fail(`prod terminate 失败: ${JSON.stringify(c4)}`); }
    }

    // 5. 七牛 PDF 上传
    const c5 = await page.evaluate(async () => {
      const minimalPdf = "%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj 3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]>>endobj xref\n0 4\n0000000000 65535 f trailer<</Size 4/Root 1 0 R>>startxref 0 %%EOF";
      const blob = new Blob([minimalPdf], { type: "application/pdf" });
      const fd = new FormData();
      fd.append("file", blob, "prod-test.pdf");
      fd.append("folder", "franchise/agreements");
      const r = await fetch("/api/upload", { method: "POST", body: fd });
      return { status: r.status, json: await r.json() };
    });
    if (c5.status === 200 && c5.json?.success && c5.json.data?.url) {
      ok(`prod 七牛 PDF 上传成功 → ${c5.json.data.url.slice(0, 70)}...`);
    } else {
      fail(`prod PDF 上传失败: ${JSON.stringify(c5)}`);
    }

    // 6. 设置页 sub-tab 可见
    await page.goto(`${BASE}/settings`);
    await page.waitForLoadState("networkidle", { timeout: 10000 }).catch(() => {});
    const franTab = page.locator('button[role="tab"]:has-text("加盟商")').first();
    if (await franTab.count() === 0) { fail("prod 未找到加盟商 tab"); }
    else {
      await franTab.click();
      await page.waitForTimeout(500);
      const agSub = await page.locator('button[role="tab"]:has-text("加盟协议")').count();
      if (agSub > 0) ok("prod 加盟商 tab 内含「加盟协议」sub-tab");
      else fail("prod 加盟商 tab 下未找到「加盟协议」sub-tab");
    }

  } finally {
    await browser.close();
    await cleanup();
  }
})();

if (process.exitCode === 1) console.log("\n❌ prod 存在失败项");
else console.log("\n🎉 M2.4 FranchiseAgreement CRUD prod smoke 全部断言通过");
