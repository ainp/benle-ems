#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// M2.5 批 4A 教学核心 withOrgScope 接入验证（prod smoke，只读）
//
// 不创建任何 prod 数据，仅断言：
//   1. dev-test 端点在 prod 被守卫拒绝（403 + prod DATABASE_URL 提示）
//   2. admin 登录 + 各教学线 GET API 返回 200 + 字段契约
//   3. super_admin (orgScopeAll=true) 视角下能看到班级/教室/排课/作业数据
//
// 跑法：node scripts/verify-m2-5-batch4a-teaching-prod.mjs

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
      const r = await fetch("/api/admin/dev-test-m2-5-batch4a-teaching", {
        method: "POST", headers: { "content-type": "application/json" }, body: "{}",
      });
      return { status: r.status, json: await r.json().catch(() => ({})) };
    });
    if (devTest.status === 403 && /prod DATABASE_URL/.test(JSON.stringify(devTest.json))) {
      ok("Case1 dev-test 端点在 prod 被守卫拒绝（403 + prod DATABASE_URL 提示）");
    } else {
      fail(`Case1 dev-test 端点未被正确守卫：${JSON.stringify(devTest)}`);
    }

    // ====== Case 2: GET /api/classes（班级列表）======
    const clsResp = await page.evaluate(async () => {
      const r = await fetch("/api/classes?page=1&pageSize=5");
      return { status: r.status, json: await r.json() };
    });
    let sampleClassId = null;
    if (clsResp.status === 200 && Array.isArray(clsResp.json?.data)) {
      ok(`Case2 GET /api/classes 返回 200 + data 数组（条数 ${clsResp.json.data.length} / total ${clsResp.json.meta?.total ?? "?"}）`);
      const sample = clsResp.json.data[0];
      if (sample) {
        sampleClassId = sample.id;
        const hasFields = !!sample.id && typeof sample.name === "string" && !!sample.campusId;
        if (hasFields) ok(`Case3 class 字段契约（id/name/campusId）OK`);
        else fail(`Case3 class 字段契约不符：${JSON.stringify(sample).slice(0, 300)}`);
      } else {
        note(`Case3 跳过（无 class 数据）`);
      }
    } else {
      fail(`Case2 GET /api/classes 失败：${clsResp.status} ${JSON.stringify(clsResp.json).slice(0, 200)}`);
    }

    // ====== Case 4: GET /api/classes?simple=true（下拉简要）======
    const simpleResp = await page.evaluate(async () => {
      const r = await fetch("/api/classes?simple=true");
      return { status: r.status, json: await r.json() };
    });
    if (simpleResp.status === 200 && Array.isArray(simpleResp.json?.data)) {
      ok(`Case4 GET /api/classes?simple=true 返回 200 + data 数组（条数 ${simpleResp.json.data.length}）`);
    } else {
      fail(`Case4 GET /api/classes?simple=true 失败：${simpleResp.status}`);
    }

    // ====== Case 5: GET /api/classrooms（教室列表）======
    const roomResp = await page.evaluate(async () => {
      const r = await fetch("/api/classrooms");
      return { status: r.status, json: await r.json() };
    });
    if (roomResp.status === 200 && Array.isArray(roomResp.json?.data)) {
      ok(`Case5 GET /api/classrooms 返回 200 + data 数组（条数 ${roomResp.json.data.length}）`);
    } else {
      fail(`Case5 GET /api/classrooms 失败：${roomResp.status} ${JSON.stringify(roomResp.json).slice(0, 200)}`);
    }

    // ====== Case 6: GET /api/schedules（排课列表）======
    const schResp = await page.evaluate(async () => {
      const r = await fetch("/api/schedules?page=1&pageSize=5");
      return { status: r.status, json: await r.json() };
    });
    if (schResp.status === 200 && Array.isArray(schResp.json?.data)) {
      ok(`Case6 GET /api/schedules 返回 200 + data 数组（条数 ${schResp.json.data.length} / total ${schResp.json.meta?.total ?? "?"}）`);
    } else {
      fail(`Case6 GET /api/schedules 失败：${schResp.status} ${JSON.stringify(schResp.json).slice(0, 200)}`);
    }

    // ====== Case 7: GET /api/homeworks?classId=X（用真实班级 ID）======
    if (sampleClassId) {
      const hwResp = await page.evaluate(async (cid) => {
        const r = await fetch(`/api/homeworks?classId=${cid}&page=1&pageSize=5`);
        return { status: r.status, json: await r.json() };
      }, sampleClassId);
      if (hwResp.status === 200 && Array.isArray(hwResp.json?.data)) {
        ok(`Case7 GET /api/homeworks?classId=X 返回 200 + data 数组（条数 ${hwResp.json.data.length}）`);
      } else {
        fail(`Case7 GET /api/homeworks?classId=${sampleClassId} 失败：${hwResp.status} ${JSON.stringify(hwResp.json).slice(0, 200)}`);
      }
    } else {
      note(`Case7 跳过（prod 无班级数据，无法探测 homeworks）`);
    }

    if (process.exitCode === 1) {
      console.log("\n❌ 存在失败项");
    } else {
      console.log("\n🎉 M2.5 批 4A（教学核心）prod smoke 全部断言通过");
    }
  } finally {
    await browser.close();
  }
})();
