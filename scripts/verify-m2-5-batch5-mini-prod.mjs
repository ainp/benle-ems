#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// M2.5 批 5 mini/SchoolIn org 隔离验证（prod smoke，只读）
//
// 不创建任何 prod 数据，仅断言：
//   1. dev-test 端点在 prod 被守卫拒绝（403 + prod DATABASE_URL 提示）
//   2. admin (orgScopeAll=true) 视角下 SchoolIn 三出口 GET 链路正常（schools→classes→classmates）
//      + lead 看板 4 个 mini 对应的 admin API 字段契约（无回归）
//   3. classmates 返回 sameClass/otherClasses 双段结构（P0 修复后契约不变）
//
// 跑法：node scripts/verify-m2-5-batch5-mini-prod.mjs

import { chromium } from "playwright";

const BASE = process.env.BASE ?? "https://ems.ben-le.cn";
const ADMIN_USER = "admin";
const ADMIN_PASS = adminPass();

const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };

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

    // Case1: dev-test 端点在 prod 被拒绝
    const devTest = await page.evaluate(async () => {
      const r = await fetch("/api/admin/dev-test-m2-5-batch5-mini", {
        method: "POST", headers: { "content-type": "application/json" }, body: "{}",
      });
      return { status: r.status, json: await r.json().catch(() => ({})) };
    });
    if (devTest.status === 403 && /prod DATABASE_URL/.test(JSON.stringify(devTest.json))) {
      ok("Case1 dev-test 端点在 prod 被守卫拒绝（403 + prod DATABASE_URL 提示）");
    } else {
      fail(`Case1 dev-test 端点未被正确守卫：${JSON.stringify(devTest)}`);
    }

    // Case2: SchoolIn 学校列表
    const schools = await page.evaluate(async () => {
      const r = await fetch("/api/admin/schoolin/schools?page=1&pageSize=20");
      return { status: r.status, json: await r.json().catch(() => ({})) };
    });
    let firstSchoolId = null;
    if (schools.status === 200 && Array.isArray(schools.json?.data)) {
      ok(`Case2 GET /api/admin/schoolin/schools 200 + data 数组（${schools.json.data.length} 校）`);
      const withStudents = schools.json.data.find((s) => s.studentCount > 0) ?? schools.json.data[0];
      firstSchoolId = withStudents?.schoolDictId ?? null;
    } else {
      fail(`Case2 学校列表失败：${schools.status} ${JSON.stringify(schools.json).slice(0, 200)}`);
    }

    // Case3: 某校班级列表
    let recognizedClass = null;
    if (firstSchoolId) {
      const classes = await page.evaluate(async (sid) => {
        const r = await fetch(`/api/admin/schoolin/classes?schoolDictId=${encodeURIComponent(sid)}`);
        return { status: r.status, json: await r.json().catch(() => ({})) };
      }, firstSchoolId);
      if (classes.status === 200 && Array.isArray(classes.json?.data)) {
        ok(`Case3 GET /api/admin/schoolin/classes 200 + data 数组（${classes.json.data.length} 班）`);
        recognizedClass = classes.json.data.find((c) => c.normalizedGrade !== null && c.normalizedClassNo !== null);
      } else {
        fail(`Case3 班级列表失败：${classes.status} ${JSON.stringify(classes.json).slice(0, 200)}`);
      }
    } else {
      ok("Case3 跳过（prod 暂无学校数据，非回归）");
    }

    // Case4: classmates 双段结构契约（P0 修复后不变）
    if (firstSchoolId && recognizedClass) {
      const cm = await page.evaluate(async (args) => {
        const { sid, g, c } = args;
        const r = await fetch(`/api/admin/schoolin/classmates?schoolDictId=${encodeURIComponent(sid)}&grade=${g}&classNo=${c}&page=1&pageSize=30`);
        return { status: r.status, json: await r.json().catch(() => ({})) };
      }, { sid: firstSchoolId, g: recognizedClass.normalizedGrade, c: recognizedClass.normalizedClassNo });
      const d = cm.json?.data;
      if (cm.status === 200 && d && Array.isArray(d.sameClass) && Array.isArray(d.otherClasses) && typeof d.sameClassTotal === "number") {
        ok(`Case4 GET classmates 200 + sameClass/otherClasses 双段契约（same=${d.sameClassTotal} other=${d.otherClassesTotal}）`);
      } else {
        fail(`Case4 classmates 契约失败：${cm.status} ${JSON.stringify(cm.json).slice(0, 200)}`);
      }
    } else {
      ok("Case4 跳过（无可识别班级，非回归）");
    }

    // Case5-7: lead 看板 admin API 字段契约（mini 同 service，无回归）。admin 路由强制 campusId，先取一个真实校区。
    const campusResp = await page.evaluate(async () => {
      const res = await fetch("/api/campuses?page=1&pageSize=1");
      return { status: res.status, json: await res.json().catch(() => ({})) };
    });
    const firstCampusId = Array.isArray(campusResp.json?.data) ? campusResp.json.data[0]?.id : null;
    if (!firstCampusId) {
      fail(`无法取得 campusId 用于 lead 看板断言：${campusResp.status} ${JSON.stringify(campusResp.json).slice(0, 200)}`);
    } else {
      const cq = `campusId=${encodeURIComponent(firstCampusId)}`;
      const checkArray = async (label, url) => {
        const r = await page.evaluate(async (u) => {
          const res = await fetch(u);
          return { status: res.status, json: await res.json().catch(() => ({})) };
        }, url);
        if (r.status === 200 && Array.isArray(r.json?.data)) {
          ok(`${label} 200 + data 数组（${r.json.data.length} 条）`);
        } else {
          fail(`${label} 失败：${r.status} ${JSON.stringify(r.json).slice(0, 200)}`);
        }
      };
      await checkArray("Case5 GET /api/leads/today", `/api/leads/today?${cq}&page=1&pageSize=5`);
      await checkArray("Case6 GET /api/leads/unfollowed", `/api/leads/unfollowed?${cq}&type=all&page=1&pageSize=5`);
      const counts = await page.evaluate(async (u) => {
        const res = await fetch(u);
        return { status: res.status, json: await res.json().catch(() => ({})) };
      }, `/api/leads/board/counts?${cq}`);
      if (counts.status === 200 && counts.json?.data && typeof counts.json.data === "object") {
        ok("Case7 GET /api/leads/board/counts 200 + 看板对象");
      } else {
        fail(`Case7 看板 counts 失败：${counts.status} ${JSON.stringify(counts.json).slice(0, 200)}`);
      }
    }

    if (process.exitCode === 1) {
      console.log("\n❌ 存在失败项");
    } else {
      console.log("\n🎉 M2.5 批 5（mini/SchoolIn org 隔离）prod smoke 全部断言通过");
    }
  } finally {
    await browser.close();
  }
})();
