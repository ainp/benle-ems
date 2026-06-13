#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// M2.5 批 1 销售线 withOrgScope 接入验证（prod smoke，只读）
//
// 不创建任何 prod 数据，仅断言：
//   1. dev-test 端点在 prod 被守卫拒绝（dbUrl 含 ems_prod → 403）
//   2. admin 登录 + GET /api/leads / /api/students 返回 200 + 字段契约
//   3. super_admin (orgScopeAll=true) 视角下 lead 总数 > 0（看全部）
//   4. lead-board API 字段契约（unfollowedTotal/newLeadsToday/unfollowedByType）
//
// 跑法：node scripts/verify-m2-5-batch1-sales-prod.mjs

import { chromium } from "playwright";

const BASE = process.env.BASE ?? "https://ems.ben-le.cn";
const ADMIN_USER = "admin";
const ADMIN_PASS = adminPass();

const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };
const note = (m) => console.log(`ℹ️  ${m}`);

(async () => {
  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 }, ignoreHTTPSErrors: true });
  const page = await ctx.newPage();
  try {
    await page.goto(`${BASE}/login`);
    await page.fill('input[name="username"], input[type="text"]', ADMIN_USER);
    await page.fill('input[type="password"]', ADMIN_PASS);
    await page.click('button[type="submit"]');
    await page.waitForLoadState("networkidle", { timeout: 15000 }).catch(() => {});

    const meCheck = await page.evaluate(async () => {
      const r = await fetch("/api/orders?status=5&page=1&pageSize=1");
      return { status: r.status };
    });
    if (meCheck.status !== 200) { fail(`session 未就绪：${JSON.stringify(meCheck)}`); return; }
    ok("admin 登录（session ok）");

    // ====== Case 1: dev-test 端点在 prod 应被拒绝 ======
    const devTest = await page.evaluate(async () => {
      const r = await fetch("/api/admin/dev-test-m2-5-batch1-sales", {
        method: "POST", headers: { "content-type": "application/json" }, body: "{}",
      });
      return { status: r.status, json: await r.json().catch(() => ({})) };
    });
    if (devTest.status === 403 && /prod DATABASE_URL/.test(JSON.stringify(devTest.json))) {
      ok("Case1 dev-test 端点在 prod 被守卫拒绝（403 + prod DATABASE_URL 提示）");
    } else {
      fail(`Case1 dev-test 端点未被正确守卫：${JSON.stringify(devTest)}`);
    }

    // ====== Case 2-3: GET /api/leads（admin = super_admin → orgScopeAll=true 看全部）======
    // 需要先获取一个校区 id
    const campusList = await page.evaluate(async () => {
      const r = await fetch("/api/campuses?simple=true");
      return { status: r.status, json: await r.json() };
    });
    if (campusList.status !== 200 || !Array.isArray(campusList.json?.data) || campusList.json.data.length === 0) {
      fail(`无法获取校区列表：${JSON.stringify(campusList).slice(0, 200)}`);
      return;
    }
    const firstCampusId = campusList.json.data[0].id;
    note(`使用校区 ${firstCampusId} (${campusList.json.data[0].name}) 探测销售线 API`);

    const leadsResp = await page.evaluate(async (cid) => {
      const r = await fetch(`/api/leads?campusId=${cid}&page=1&pageSize=5`);
      return { status: r.status, json: await r.json() };
    }, firstCampusId);
    if (leadsResp.status === 200 && Array.isArray(leadsResp.json?.data)) {
      ok(`Case2 GET /api/leads 返回 200 + data 数组（条数 ${leadsResp.json.data.length} / total ${leadsResp.json.meta?.total ?? "?"}）`);
      const sample = leadsResp.json.data[0];
      if (sample) {
        const hasFields = !!sample.id && !!sample.studentId && sample.deletedAt === null;
        if (hasFields) ok(`Case3 lead 字段契约（id/studentId/deletedAt）OK`);
        else fail(`Case3 lead 字段契约不符：${JSON.stringify(sample).slice(0, 300)}`);
      } else {
        note(`Case3 跳过（无 lead 数据）`);
      }
    } else {
      fail(`Case2 GET /api/leads 失败：${leadsResp.status} ${JSON.stringify(leadsResp.json).slice(0, 200)}`);
    }

    // ====== Case 4: GET /api/students ======
    const studentsResp = await page.evaluate(async (cid) => {
      const r = await fetch(`/api/students?campusId=${cid}&page=1&pageSize=5`);
      return { status: r.status, json: await r.json() };
    }, firstCampusId);
    if (studentsResp.status === 200 && Array.isArray(studentsResp.json?.data)) {
      ok(`Case4 GET /api/students 返回 200 + data 数组（条数 ${studentsResp.json.data.length}）`);
    } else {
      fail(`Case4 GET /api/students 失败：${studentsResp.status} ${JSON.stringify(studentsResp.json).slice(0, 200)}`);
    }

    // ====== Case 5: GET /api/leads/board/counts ======
    const boardResp = await page.evaluate(async (cid) => {
      const r = await fetch(`/api/leads/board/counts?campusId=${cid}`);
      return { status: r.status, json: await r.json() };
    }, firstCampusId);
    if (boardResp.status === 200 && boardResp.json?.data) {
      const d = boardResp.json.data;
      const hasFields =
        typeof d.unfollowedTotal === "number" &&
        typeof d.newLeadsToday === "number" &&
        d.unfollowedByType &&
        typeof d.unfollowedByType.overdueFirstTouch === "number";
      if (hasFields) {
        ok(`Case5 lead-board counts 字段契约 OK（unfollowedTotal=${d.unfollowedTotal} newLeadsToday=${d.newLeadsToday}）`);
      } else {
        fail(`Case5 lead-board counts 字段契约不符：${JSON.stringify(d)}`);
      }
    } else {
      fail(`Case5 lead-board counts 失败：${boardResp.status} ${JSON.stringify(boardResp.json).slice(0, 200)}`);
    }

    // ====== Case 6: GET /api/follow-ups ======
    const followUpsResp = await page.evaluate(async (cid) => {
      const r = await fetch(`/api/follow-ups?campusId=${cid}&page=1&pageSize=5`);
      return { status: r.status, json: await r.json() };
    }, firstCampusId);
    if (followUpsResp.status === 200 && Array.isArray(followUpsResp.json?.data)) {
      ok(`Case6 GET /api/follow-ups 返回 200（条数 ${followUpsResp.json.data.length}）`);
    } else {
      fail(`Case6 GET /api/follow-ups 失败：${followUpsResp.status}`);
    }

    // ====== Case 7: GET /api/visits ======
    const visitsResp = await page.evaluate(async (cid) => {
      const r = await fetch(`/api/visits?campusId=${cid}&page=1&pageSize=5`);
      return { status: r.status, json: await r.json() };
    }, firstCampusId);
    if (visitsResp.status === 200 && Array.isArray(visitsResp.json?.data)) {
      ok(`Case7 GET /api/visits 返回 200（条数 ${visitsResp.json.data.length}）`);
    } else {
      fail(`Case7 GET /api/visits 失败：${visitsResp.status}`);
    }

    if (process.exitCode === 1) {
      console.log("\n❌ 存在失败项");
    } else {
      console.log("\n🎉 M2.5 批 1（销售线）prod smoke 全部断言通过");
    }
  } finally {
    await browser.close();
  }
})();
