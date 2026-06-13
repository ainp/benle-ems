#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// Codex H2 修复验证（prod）：POST/PUT /api/campuses 拒绝 forbidden 字段
//
// 同 dev 版逻辑；psql 走 ssh + docker exec；硬删除 cleanup（避免遗留软删除测试数据）
//
// 跑法：node scripts/verify-campus-api-org-guard-prod.mjs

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

const ts = Date.now();
const createdCampusIds = [];

async function cleanup() {
  for (const id of createdCampusIds) {
    try {
      psqlRemote(`DELETE FROM campuses WHERE id = '${id}'`);
      note(`cleanup: 硬删 campus ${id}`);
    } catch (e) {
      console.error("[cleanup]", e.message);
    }
  }
}

(async () => {
  try {
    const hqId = psqlRemote(`SELECT id FROM organizations WHERE code = 'HQ'`);
    if (!hqId) { fail("HQ 不存在"); return; }
    note(`HQ.id = ${hqId}`);

    const browser = await chromium.launch({ headless: true });
    const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 }, ignoreHTTPSErrors: true });
    const page = await ctx.newPage();
    await page.goto(`${BASE}/login`);
    await page.fill('input[name="username"], input[type="text"]', ADMIN_USER);
    await page.fill('input[type="password"]', ADMIN_PASS);
    await page.click('button[type="submit"]');
    await page.waitForURL((u) => !u.toString().includes("/login"), { timeout: 15000 }).catch(() => {});
    await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
    const meCheck = await page.evaluate(async () => {
      const r = await fetch("/api/orders?status=5&page=1&pageSize=1");
      return { status: r.status };
    });
    if (meCheck.status !== 200) { fail(`session 未就绪：${JSON.stringify(meCheck)}`); await browser.close(); return; }
    ok("登录 admin（session ok）");

    // ===== Case 1: 合法 =====
    const ok1 = await page.evaluate(async (ts) => {
      const r = await fetch("/api/campuses", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: `__T_OK_${ts}`, shortName: `__T${ts % 100000}` }),
      });
      return { status: r.status, json: await r.json() };
    }, ts);
    if (ok1.status === 200 && ok1.json?.success && ok1.json.data?.id) {
      ok(`Case1 合法：200 + campus.id=${ok1.json.data.id}`);
      createdCampusIds.push(ok1.json.data.id);
      const orgIdInDb = psqlRemote(`SELECT "organizationId" FROM campuses WHERE id = '${ok1.json.data.id}'`);
      if (orgIdInDb !== hqId) {
        fail(`Case1 organizationId 期望 HQ.id=${hqId} 实际 ${orgIdInDb}`);
      } else {
        ok(`Case1 落库 organizationId = HQ.id`);
      }
    } else {
      fail(`Case1 合法载荷失败：${JSON.stringify(ok1)}`);
    }

    // ===== Case 2: organizationId: null =====
    const c2 = await page.evaluate(async (ts) => {
      const r = await fetch("/api/campuses", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: `__T_INJ_NULL_${ts}`, organizationId: null }),
      });
      return { status: r.status, json: await r.json() };
    }, ts);
    if (c2.status === 400 && c2.json?.error?.code === "FORBIDDEN_FIELD") {
      ok(`Case2 拒绝 organizationId:null → 400 FORBIDDEN_FIELD`);
    } else {
      fail(`Case2 应 400 FORBIDDEN_FIELD，实际 ${c2.status} ${JSON.stringify(c2.json?.error)}`);
      if (c2.json?.data?.id) createdCampusIds.push(c2.json.data.id);
    }

    // ===== Case 3: organizationId 任意 id =====
    const c3 = await page.evaluate(async (ts) => {
      const r = await fetch("/api/campuses", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: `__T_INJ_FAKE_${ts}`, organizationId: "fake-org-id-xxx" }),
      });
      return { status: r.status, json: await r.json() };
    }, ts);
    if (c3.status === 400 && c3.json?.error?.code === "FORBIDDEN_FIELD") {
      ok(`Case3 拒绝 organizationId:fake-id → 400 FORBIDDEN_FIELD`);
    } else {
      fail(`Case3 应 400 FORBIDDEN_FIELD，实际 ${c3.status} ${JSON.stringify(c3.json?.error)}`);
      if (c3.json?.data?.id) createdCampusIds.push(c3.json.data.id);
    }

    // ===== Case 4: id 注入 =====
    const c4 = await page.evaluate(async (ts) => {
      const r = await fetch("/api/campuses", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: `__T_INJ_ID_${ts}`, id: "hacked-id-zzz" }),
      });
      return { status: r.status, json: await r.json() };
    }, ts);
    if (c4.status === 400 && c4.json?.error?.code === "FORBIDDEN_FIELD") {
      ok(`Case4 拒绝 id 注入 → 400 FORBIDDEN_FIELD`);
    } else {
      fail(`Case4 应 400 FORBIDDEN_FIELD，实际 ${c4.status} ${JSON.stringify(c4.json?.error)}`);
      if (c4.json?.data?.id) createdCampusIds.push(c4.json.data.id);
    }

    // ===== Case 5: PUT 注入 =====
    if (createdCampusIds[0]) {
      const c5 = await page.evaluate(async (id) => {
        const r = await fetch("/api/campuses", {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ id, organizationId: "fake-org-id-xxx" }),
        });
        return { status: r.status, json: await r.json() };
      }, createdCampusIds[0]);
      if (c5.status === 400 && c5.json?.error?.code === "FORBIDDEN_FIELD") {
        ok(`Case5 PUT 拒绝 organizationId 注入 → 400 FORBIDDEN_FIELD`);
      } else {
        fail(`Case5 PUT 应 400 FORBIDDEN_FIELD，实际 ${c5.status} ${JSON.stringify(c5.json?.error)}`);
      }
    }

    await browser.close();
  } finally {
    await cleanup();
  }

  if (process.exitCode === 1) console.log("\n❌ 存在失败项");
  else console.log("\n🎉 H2 prod 全部断言通过");
})();
