#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// M2.5 批 2 订单线 withOrgScope 接入验证（prod smoke，只读）
//
// 不创建任何 prod 数据，仅断言：
//   1. dev-test 端点在 prod 被守卫拒绝（403）
//   2. admin 登录 + 各订单线 GET API 返回 200 + 字段契约
//   3. super_admin (orgScopeAll=true) 视角下能看到订单/合同数据
//
// 跑法：node scripts/verify-m2-5-batch2-orders-prod.mjs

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
      const r = await fetch("/api/admin/dev-test-m2-5-batch2-orders", {
        method: "POST", headers: { "content-type": "application/json" }, body: "{}",
      });
      return { status: r.status, json: await r.json().catch(() => ({})) };
    });
    if (devTest.status === 403 && /prod DATABASE_URL/.test(JSON.stringify(devTest.json))) {
      ok("Case1 dev-test 端点在 prod 被守卫拒绝（403 + prod DATABASE_URL 提示）");
    } else {
      fail(`Case1 dev-test 端点未被正确守卫：${JSON.stringify(devTest)}`);
    }

    // ====== Case 2-3: GET /api/orders（admin = super_admin → orgScopeAll=true 看全部）======
    const campusList = await page.evaluate(async () => {
      const r = await fetch("/api/campuses?simple=true");
      return { status: r.status, json: await r.json() };
    });
    if (campusList.status !== 200 || !Array.isArray(campusList.json?.data) || campusList.json.data.length === 0) {
      fail(`无法获取校区列表：${JSON.stringify(campusList).slice(0, 200)}`);
      return;
    }
    const firstCampusId = campusList.json.data[0].id;
    note(`使用校区 ${firstCampusId} (${campusList.json.data[0].name}) 探测订单线 API`);

    const ordersResp = await page.evaluate(async (cid) => {
      const r = await fetch(`/api/orders?campusId=${cid}&page=1&pageSize=5`);
      return { status: r.status, json: await r.json() };
    }, firstCampusId);
    if (ordersResp.status === 200 && Array.isArray(ordersResp.json?.data)) {
      ok(`Case2 GET /api/orders 返回 200 + data 数组（条数 ${ordersResp.json.data.length} / total ${ordersResp.json.meta?.total ?? "?"}）`);
      const sample = ordersResp.json.data[0];
      if (sample) {
        const hasFields = !!sample.id && !!sample.no && typeof sample.status === "number" && !!sample.campusId;
        if (hasFields) ok(`Case3 order 字段契约（id/no/status/campusId）OK`);
        else fail(`Case3 order 字段契约不符：${JSON.stringify(sample).slice(0, 300)}`);
      } else {
        note(`Case3 跳过（无 order 数据）`);
      }
    } else {
      fail(`Case2 GET /api/orders 失败：${ordersResp.status} ${JSON.stringify(ordersResp.json).slice(0, 200)}`);
    }

    // ====== Case 4: GET /api/agreements ======
    const agreementsResp = await page.evaluate(async () => {
      const r = await fetch("/api/agreements?page=1&pageSize=5");
      return { status: r.status, json: await r.json() };
    });
    if (agreementsResp.status === 200 && Array.isArray(agreementsResp.json?.data)) {
      ok(`Case4 GET /api/agreements 返回 200 + data 数组（条数 ${agreementsResp.json.data.length}）`);
    } else {
      fail(`Case4 GET /api/agreements 失败：${agreementsResp.status} ${JSON.stringify(agreementsResp.json).slice(0, 200)}`);
    }

    // ====== Case 5: GET /api/orders/pending-approvals（待我审批） ======
    const papResp = await page.evaluate(async () => {
      const r = await fetch("/api/orders/pending-approvals");
      return { status: r.status, json: await r.json() };
    });
    if (papResp.status === 200 && Array.isArray(papResp.json?.data)) {
      ok(`Case5 GET /api/orders/pending-approvals 返回 200 + data 数组（条数 ${papResp.json.data.length}）`);
    } else {
      fail(`Case5 GET /api/orders/pending-approvals 失败：${papResp.status}`);
    }

    // ====== Case 6: POST /api/orders/calc-price 入口防御 — 用一个不存在的 campusId 探测 ======
    //   super_admin orgScopeAll=true 时 assertCampusOrgAccess 直通，但 campusId 不存在仍会被 prisma 后续步骤报错；
    //   只要 status != 403/401 即说明守卫层通过（业务报错也算 200/400 都接受）
    const calcResp = await page.evaluate(async (cid) => {
      const r = await fetch("/api/orders/calc-price", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          items: [],
          goodsItems: [{ goodsId: "fake-goods-id", quantity: 1 }],
          studentId: "fake-student-id",
          campusId: cid,
          discountPolicyIds: [],
          discountPolicyAmounts: {},
          adjustPrice: 0,
          depositIds: [],
        }),
      });
      return { status: r.status, json: await r.json().catch(() => ({})) };
    }, firstCampusId);
    // super_admin 直通；可能因 goodsId/studentId fake 触发业务校验失败 → 我们只检查 ≠ 403
    if (calcResp.status !== 403) {
      ok(`Case6 POST /api/orders/calc-price（super_admin 真实 campusId）守卫层通过（status=${calcResp.status}）`);
    } else {
      fail(`Case6 POST /api/orders/calc-price 守卫误拒：${calcResp.status} ${JSON.stringify(calcResp.json).slice(0, 200)}`);
    }

    if (process.exitCode === 1) {
      console.log("\n❌ 存在失败项");
    } else {
      console.log("\n🎉 M2.5 批 2（订单线）prod smoke 全部断言通过");
    }
  } finally {
    await browser.close();
  }
})();
