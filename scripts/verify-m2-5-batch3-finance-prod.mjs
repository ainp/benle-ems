#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// M2.5 批 3 财务线 withOrgScope 接入验证（prod smoke，只读）
//
// 不创建任何 prod 数据，仅断言：
//   1. dev-test 端点在 prod 被守卫拒绝（403 + prod DATABASE_URL 提示）
//   2. admin 登录 + 各财务线 GET API 返回 200 + 字段契约
//   3. super_admin (orgScopeAll=true) 视角下能看到支付/退款/在途/监管/对账数据
//
// 跑法：node scripts/verify-m2-5-batch3-finance-prod.mjs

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
      const r = await fetch("/api/admin/dev-test-m2-5-batch3-finance", {
        method: "POST", headers: { "content-type": "application/json" }, body: "{}",
      });
      return { status: r.status, json: await r.json().catch(() => ({})) };
    });
    if (devTest.status === 403 && /prod DATABASE_URL/.test(JSON.stringify(devTest.json))) {
      ok("Case1 dev-test 端点在 prod 被守卫拒绝（403 + prod DATABASE_URL 提示）");
    } else {
      fail(`Case1 dev-test 端点未被正确守卫：${JSON.stringify(devTest)}`);
    }

    // ====== Case 2: GET /api/payments ======
    const payResp = await page.evaluate(async () => {
      const r = await fetch("/api/payments?page=1&pageSize=5");
      return { status: r.status, json: await r.json() };
    });
    if (payResp.status === 200 && Array.isArray(payResp.json?.data)) {
      ok(`Case2 GET /api/payments 返回 200 + data 数组（条数 ${payResp.json.data.length} / total ${payResp.json.meta?.total ?? "?"}）`);
      const sample = payResp.json.data[0];
      if (sample) {
        const hasFields = !!sample.id && typeof sample.status === "number";
        if (hasFields) ok(`Case3 payment 字段契约（id/status）OK`);
        else fail(`Case3 payment 字段契约不符：${JSON.stringify(sample).slice(0, 300)}`);
      } else {
        note(`Case3 跳过（无 payment 数据）`);
      }
    } else {
      fail(`Case2 GET /api/payments 失败：${payResp.status} ${JSON.stringify(payResp.json).slice(0, 200)}`);
    }

    // ====== Case 4: GET /api/refunds ======
    const refundResp = await page.evaluate(async () => {
      const r = await fetch("/api/refunds?page=1&pageSize=5");
      return { status: r.status, json: await r.json() };
    });
    if (refundResp.status === 200 && Array.isArray(refundResp.json?.data)) {
      ok(`Case4 GET /api/refunds 返回 200 + data 数组（条数 ${refundResp.json.data.length} / total ${refundResp.json.meta?.total ?? "?"}）`);
    } else {
      fail(`Case4 GET /api/refunds 失败：${refundResp.status}`);
    }

    // ====== Case 5: GET /api/refunds/class-hour ======
    const chRefundResp = await page.evaluate(async () => {
      const r = await fetch("/api/refunds/class-hour?page=1&pageSize=5");
      return { status: r.status, json: await r.json() };
    });
    if (chRefundResp.status === 200 && Array.isArray(chRefundResp.json?.data)) {
      ok(`Case5 GET /api/refunds/class-hour 返回 200 + data 数组（条数 ${chRefundResp.json.data.length}）`);
    } else {
      fail(`Case5 GET /api/refunds/class-hour 失败：${chRefundResp.status}`);
    }

    // ====== Case 6: GET /api/finance/in-flight（在途资金看板）======
    const inFlightResp = await page.evaluate(async () => {
      const r = await fetch("/api/finance/in-flight");
      return { status: r.status, json: await r.json() };
    });
    if (inFlightResp.status === 200 && inFlightResp.json?.data?.byMethod) {
      const t = inFlightResp.json.data.total;
      ok(`Case6 GET /api/finance/in-flight 返回 200（总计 ${t.count} 单 / ¥${(t.amount / 100).toFixed(2)}）`);
    } else {
      fail(`Case6 GET /api/finance/in-flight 失败：${inFlightResp.status} ${JSON.stringify(inFlightResp.json).slice(0, 200)}`);
    }

    // ====== Case 7: GET /api/supervise-pays ======
    const spResp = await page.evaluate(async () => {
      const r = await fetch("/api/supervise-pays?page=1&pageSize=5");
      return { status: r.status, json: await r.json() };
    });
    if (spResp.status === 200 && Array.isArray(spResp.json?.data)) {
      ok(`Case7 GET /api/supervise-pays 返回 200 + data 数组（条数 ${spResp.json.data.length}）`);
    } else {
      fail(`Case7 GET /api/supervise-pays 失败：${spResp.status}`);
    }

    // ====== Case 8: GET /api/reconciliations（无 org filter；只测连通）======
    const reconResp = await page.evaluate(async () => {
      const r = await fetch("/api/reconciliations?page=1&pageSize=5");
      return { status: r.status, json: await r.json() };
    });
    if (reconResp.status === 200 && Array.isArray(reconResp.json?.data)) {
      ok(`Case8 GET /api/reconciliations 返回 200 + data 数组（条数 ${reconResp.json.data.length}）`);
    } else {
      fail(`Case8 GET /api/reconciliations 失败：${reconResp.status}`);
    }

    // ====== Case 9: GET /api/payment-apps（系统级配置，无 org filter；只测连通）======
    const paResp = await page.evaluate(async () => {
      const r = await fetch("/api/payment-apps");
      return { status: r.status, json: await r.json() };
    });
    if (paResp.status === 200 && Array.isArray(paResp.json?.data)) {
      ok(`Case9 GET /api/payment-apps 返回 200 + data 数组（条数 ${paResp.json.data.length}）`);
    } else {
      fail(`Case9 GET /api/payment-apps 失败：${paResp.status}`);
    }

    // ====== Case 10: GET /api/deposits 探测（必须 studentId — 任意已有学生）======
    //  注意：deposits 路由要求 studentId；先从 /api/students 拿一个真实学生 ID
    const studentsResp = await page.evaluate(async () => {
      const r = await fetch("/api/students?page=1&pageSize=1");
      return { status: r.status, json: await r.json() };
    });
    if (studentsResp.status === 200 && Array.isArray(studentsResp.json?.data) && studentsResp.json.data.length > 0) {
      const stuId = studentsResp.json.data[0].id;
      const depResp = await page.evaluate(async (sid) => {
        const r = await fetch(`/api/deposits?studentId=${sid}`);
        return { status: r.status, json: await r.json() };
      }, stuId);
      if (depResp.status === 200 && Array.isArray(depResp.json?.data)) {
        ok(`Case10 GET /api/deposits?studentId=X 返回 200 + data 数组（条数 ${depResp.json.data.length}）`);
      } else {
        fail(`Case10 GET /api/deposits?studentId=${stuId} 失败：${depResp.status}`);
      }
    } else {
      note(`Case10 跳过（prod 无学生数据探测）`);
    }

    if (process.exitCode === 1) {
      console.log("\n❌ 存在失败项");
    } else {
      console.log("\n🎉 M2.5 批 3（财务线）prod smoke 全部断言通过");
    }
  } finally {
    await browser.close();
  }
})();
