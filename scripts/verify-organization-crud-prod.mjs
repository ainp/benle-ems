#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// M2.3a+b 验证（prod）：/api/organizations CRUD smoke
//
// 跑法：node scripts/verify-organization-crud-prod.mjs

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

const testCode = `T_PROD_${Date.now()}`;
let createdId = null;

async function cleanup() {
  if (createdId) {
    try {
      psqlRemote(`DELETE FROM organizations WHERE id = '${createdId}'`);
      note(`cleanup: prod 硬删 ${createdId}`);
    } catch (e) { console.error("[cleanup]", e.message); }
  }
}

(async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 }, ignoreHTTPSErrors: true });
    const page = await ctx.newPage();
    await page.goto(`${BASE}/login`);
    await page.fill('input[name="username"], input[type="text"]', ADMIN_USER);
    await page.fill('input[type="password"]', ADMIN_PASS);
    await page.click('button[type="submit"]');
    await page.waitForLoadState("networkidle", { timeout: 10000 }).catch(() => {});

    // ===== Case 1: GET 列表（仅含 HQ） =====
    const list = await page.evaluate(async () => {
      const r = await fetch("/api/organizations");
      return { status: r.status, json: await r.json() };
    });
    const hq = list.json?.data?.find?.((o) => o.code === "HQ");
    if (!hq) { fail(`prod GET 列表无 HQ：${JSON.stringify(list)}`); }
    else ok(`Case1 prod GET 含 HQ（type=${hq.type} campuses=${hq._count?.campuses}）`);

    // ===== Case 2: POST 创建 + DELETE 自建 =====
    const c2 = await page.evaluate(async (code) => {
      const r = await fetch("/api/organizations", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          code, name: `prod 测试-${code}`, type: "franchisee",
          legalRepName: "测试", contactMobile: "13900000000",
        }),
      });
      return { status: r.status, json: await r.json() };
    }, testCode);
    if (c2.status === 200 && c2.json?.success && c2.json.data?.id) {
      createdId = c2.json.data.id;
      ok(`Case2 prod POST 创建：${c2.json.data.code}`);
    } else fail(`Case2 prod POST 失败：${JSON.stringify(c2)}`);

    // ===== Case 3: POST HQ 拒 =====
    const c3 = await page.evaluate(async () => {
      const r = await fetch("/api/organizations", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ code: "HQ", name: "假", type: "direct" }),
      });
      return { status: r.status, json: await r.json() };
    });
    if (c3.status !== 200 || !c3.json?.success) ok(`Case3 prod 拒绝创建 HQ`);
    else fail("Case3 prod 应拒 HQ");

    // ===== Case 4: id 注入拒 =====
    const c4 = await page.evaluate(async () => {
      const r = await fetch("/api/organizations", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ code: "FAKE_PROD_INJECT", name: "注入", type: "franchisee", id: "hacked" }),
      });
      return { status: r.status, json: await r.json() };
    });
    if (c4.status === 400 && c4.json?.error?.code === "FORBIDDEN_FIELD") {
      ok("Case4 prod id 注入 → 400 FORBIDDEN_FIELD");
    } else fail(`Case4 prod 应 400：${JSON.stringify(c4)}`);

    // ===== Case 5: DELETE 自建 =====
    if (createdId) {
      const c5 = await page.evaluate(async (id) => {
        const r = await fetch(`/api/organizations?id=${id}`, { method: "DELETE" });
        return { status: r.status, json: await r.json() };
      }, createdId);
      if (c5.status === 200 && c5.json?.success) {
        ok("Case5 prod DELETE 自建成功");
        createdId = null;
      } else fail(`Case5 prod DELETE 失败：${JSON.stringify(c5)}`);
    }

    // ===== Case 6: DELETE HQ 拒 =====
    const hqId = psqlRemote(`SELECT id FROM organizations WHERE code = 'HQ'`);
    const c6 = await page.evaluate(async (id) => {
      const r = await fetch(`/api/organizations?id=${id}`, { method: "DELETE" });
      return { status: r.status, json: await r.json() };
    }, hqId);
    if (c6.status !== 200 || !c6.json?.success) ok(`Case6 prod 拒绝删 HQ`);
    else fail("Case6 prod 应拒删 HQ");

  } finally {
    await browser.close();
    await cleanup();
  }

  if (process.exitCode === 1) console.log("\n❌ 存在失败项");
  else console.log("\n🎉 M2.3a+b prod smoke 全部断言通过");
})();
