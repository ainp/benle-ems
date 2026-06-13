#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// Playwright 验证（dev）：双课程体系班级 + 订单期选班
//
// 验证 4 场景：
//   1) seasonal 课程创建班级时不传 season → 应被服务端拒绝
//   2) seasonal 课程创建班级时传 season + seasonYear → 成功 + 字段落库
//   3) rolling 课程创建班级时传 season（防御式应被强制清空）→ 成功且 season=null
//   4) PeriodClassPickerDialog 的过滤：
//      - seasonal 订单期（带 season+seasonYear）调 /api/classes?simple → 仅匹配同季节同学年班级
//      - rolling 订单期（season/seasonYear=null）调 /api/classes?simple → 列出该课程全部班级

import { chromium } from "playwright";
import { execSync } from "node:child_process";

const BASE = process.env.BASE ?? "http://localhost:20300";
const ADMIN_USER = process.env.ADMIN_USER ?? "admin";
const ADMIN_PASS = adminPass();

const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };
const note = (m) => console.log(`ℹ️  ${m}`);

function prismaExec(script) {
  const wrapped = `
    const { PrismaClient } = require('@prisma/client');
    const p = new PrismaClient({ datasourceUrl: process.env.DIRECT_URL ?? process.env.DATABASE_URL });
    (async () => { ${script} await p.$disconnect(); })().catch(e => { console.error(e); process.exit(1); });`;
  const b64 = Buffer.from(wrapped).toString("base64");
  return execSync(
    `docker exec app-claude node -e "eval(Buffer.from('${b64}','base64').toString())"`,
    { encoding: "utf8" },
  );
}

(async () => {
  // ========== 0) 准备两个测试课程：一个 seasonal、一个 rolling ==========
  const prepOut = prismaExec(`
    const admin = await p.user.findFirst({ where: { username: '${ADMIN_USER}' }, select: { id: true, campusId: true } });
    if (!admin) { console.log('NO_ADMIN'); return; }
    const campusId = admin.campusId || (await p.campus.findFirst({ select: { id: true } }))?.id;
    if (!campusId) { console.log('NO_CAMPUS'); return; }

    const ts = Date.now();
    const category = await p.courseCategory.findFirst({ select: { id: true } });
    if (!category) { console.log('NO_CATEGORY'); return; }
    const seasonalCourse = await p.course.create({
      data: { name: '__E2E_季节课程_' + ts, status: 1, sort: 0, categoryId: category.id },
      select: { id: true },
    });
    await p.courseSku.create({
      data: { courseId: seasonalCourse.id, name: '30课时一周一课时', period: 30, seasonality: 'seasonal', kind: 'normal', sort: 0 },
    });

    const rollingCourse = await p.course.create({
      data: { name: '__E2E_滚动课程_' + ts, status: 1, sort: 0, categoryId: category.id },
      select: { id: true },
    });
    await p.courseSku.create({
      data: { courseId: rollingCourse.id, name: '40课时一周两课时', period: 40, seasonality: 'rolling', kind: 'normal', sort: 0 },
    });

    console.log('PREPARED:' + JSON.stringify({ seasonalCourseId: seasonalCourse.id, rollingCourseId: rollingCourse.id, campusId }));
  `);
  const match = prepOut.match(/PREPARED:(\{.+\})/);
  if (!match) { fail(`prep 失败：${prepOut}`); return; }
  const target = JSON.parse(match[1]);
  note(`seasonal=${target.seasonalCourseId} rolling=${target.rollingCourseId} campus=${target.campusId}`);

  // ========== 1) Playwright 登录 admin ==========
  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const page = await ctx.newPage();

  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"], input[type="text"]', ADMIN_USER);
  await page.fill('input[type="password"]', ADMIN_PASS);
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/$|dashboard/, { timeout: 15000 }).catch(() => {});
  await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
  // 跑一次受保护页让 session cookie 就绪（lessons #136）
  await page.goto(`${BASE}/classes`);
  await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
  const sessionCheck = await page.evaluate(async () => {
    const r = await fetch("/api/campuses?simple=true");
    return { status: r.status };
  });
  if (sessionCheck.status !== 200) { fail(`session 未就绪：${JSON.stringify(sessionCheck)}`); await browser.close(); return; }
  ok(`登录 ${ADMIN_USER} 成功（session ok）`);

  // ========== 场景 1：seasonal 课程不传 season → 服务端拒绝 ==========
  const no1 = "C_E2E_S1_" + Date.now();
  const resp1 = await page.evaluate(async (body) => {
    const r = await fetch("/api/classes", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    return { status: r.status, body: await r.json().catch(() => null) };
  }, {
    name: no1, campusId: target.campusId, courseId: target.seasonalCourseId,
    deduct: 2, teacherDeduct: 1, totalPeriod: 30, maxStudent: 8,
    startTime: "2026-04-01",
  });
  if (resp1.status !== 200 && resp1.body?.error?.message?.includes("旧课程体系必须选择季节和学年")) {
    ok(`场景 1：seasonal 不传 season 被服务端拒绝（${resp1.body.error.message}）`);
  } else {
    fail(`场景 1 异常：status=${resp1.status} body=${JSON.stringify(resp1.body)}`);
  }

  // ========== 场景 2：seasonal 课程传 season+seasonYear → 成功 + 字段落库 ==========
  const name2 = "__E2E_季节班_2026春_" + Date.now();
  const resp2 = await page.evaluate(async (body) => {
    const r = await fetch("/api/classes", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    return { status: r.status, body: await r.json().catch(() => null) };
  }, {
    name: name2, campusId: target.campusId, courseId: target.seasonalCourseId,
    season: "spring", seasonYear: 2026,
    deduct: 2, teacherDeduct: 1, totalPeriod: 30, maxStudent: 8,
    startTime: "2026-04-01",
  });
  if (resp2.status === 200 && resp2.body?.success) {
    const cls = resp2.body.data;
    if (cls.season === "spring" && cls.seasonYear === 2026) {
      ok(`场景 2：seasonal 班级创建成功，season=spring seasonYear=2026 落库正确`);
    } else {
      fail(`场景 2：字段落库异常 season=${cls.season} seasonYear=${cls.seasonYear}`);
    }
  } else {
    fail(`场景 2 创建失败：status=${resp2.status} body=${JSON.stringify(resp2.body)}`);
  }
  const seasonalClassId = resp2.body?.data?.id;

  // ========== 场景 3：rolling 课程传 season（防御式应强制清空）→ 成功且 season=null ==========
  const name3 = "__E2E_滚动班_" + Date.now();
  const resp3 = await page.evaluate(async (body) => {
    const r = await fetch("/api/classes", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    return { status: r.status, body: await r.json().catch(() => null) };
  }, {
    name: name3, campusId: target.campusId, courseId: target.rollingCourseId,
    // 故意传 season + seasonYear，service 应强制清空
    season: "summer", seasonYear: 2025,
    deduct: 2, teacherDeduct: 1, totalPeriod: 40, maxStudent: 12,
    startTime: "2026-04-01",
  });
  if (resp3.status === 200 && resp3.body?.success) {
    const cls = resp3.body.data;
    if (cls.season === null && cls.seasonYear === null) {
      ok(`场景 3：rolling 班级创建成功，season/seasonYear 被防御式清空`);
    } else {
      fail(`场景 3：rolling 班级 season=${cls.season} seasonYear=${cls.seasonYear}（期望均为 null）`);
    }
  } else {
    fail(`场景 3 创建失败：status=${resp3.status} body=${JSON.stringify(resp3.body)}`);
  }
  const rollingClassId = resp3.body?.data?.id;

  // ========== 场景 4a：seasonal 订单期选班候选过滤 ==========
  // 调 /api/classes?simple=true&courseId=...&season=spring&seasonYear=2026 → 仅含 seasonalClassId
  const respFilter = await page.evaluate(async ({ courseId }) => {
    const r = await fetch(`/api/classes?simple=true&courseId=${courseId}&season=spring&seasonYear=2026`);
    return { status: r.status, body: await r.json().catch(() => null) };
  }, { courseId: target.seasonalCourseId });
  if (respFilter.status === 200 && Array.isArray(respFilter.body?.data)) {
    const found = respFilter.body.data.find((c) => c.id === seasonalClassId);
    if (found) ok(`场景 4a：seasonal 期选班候选包含 ${seasonalClassId}（同季同年命中）`);
    else fail(`场景 4a：候选列表缺失 seasonalClassId：${JSON.stringify(respFilter.body.data)}`);

    // 反例：season=summer 不应命中
    const respWrongSeason = await page.evaluate(async ({ courseId }) => {
      const r = await fetch(`/api/classes?simple=true&courseId=${courseId}&season=summer&seasonYear=2026`);
      return { body: await r.json().catch(() => null) };
    }, { courseId: target.seasonalCourseId });
    const wrongList = respWrongSeason.body?.data ?? [];
    if (!wrongList.some((c) => c.id === seasonalClassId)) {
      ok(`场景 4a 反例：season=summer 时不命中 spring 班级`);
    } else {
      fail(`场景 4a 反例：season=summer 错误命中 spring 班级`);
    }
  } else {
    fail(`场景 4a 候选 API 异常：status=${respFilter.status} body=${JSON.stringify(respFilter.body)}`);
  }

  // ========== 场景 4b：rolling 订单期选班候选（无 season 参数）→ 列出该课程全部班级 ==========
  const respRollingFilter = await page.evaluate(async ({ courseId }) => {
    const r = await fetch(`/api/classes?simple=true&courseId=${courseId}`);
    return { status: r.status, body: await r.json().catch(() => null) };
  }, { courseId: target.rollingCourseId });
  if (respRollingFilter.status === 200 && Array.isArray(respRollingFilter.body?.data)) {
    const found = respRollingFilter.body.data.find((c) => c.id === rollingClassId);
    if (found) ok(`场景 4b：rolling 期选班候选包含 ${rollingClassId}（不分季节列全）`);
    else fail(`场景 4b：候选列表缺失 rollingClassId：${JSON.stringify(respRollingFilter.body.data)}`);
  } else {
    fail(`场景 4b 候选 API 异常：status=${respRollingFilter.status} body=${JSON.stringify(respRollingFilter.body)}`);
  }

  // ========== 场景 5：courses simple API 返回 SKU.seasonality（前端笛卡尔积展开依赖）==========
  const respCourses = await page.evaluate(async () => {
    const r = await fetch("/api/courses?simple=true");
    return { status: r.status, body: await r.json().catch(() => null) };
  });
  if (respCourses.status === 200 && Array.isArray(respCourses.body?.data)) {
    const seasonalC = respCourses.body.data.find((c) => c.id === target.seasonalCourseId);
    const rollingC = respCourses.body.data.find((c) => c.id === target.rollingCourseId);
    const seasonalOk = seasonalC?.skus?.some((s) => s.seasonality === "seasonal");
    const rollingOk = rollingC?.skus?.every((s) => s.seasonality === "rolling");
    if (seasonalOk && rollingOk) {
      ok(`场景 5：courses simple API 正确返回 SKU.seasonality`);
    } else {
      fail(`场景 5：seasonality 字段异常 seasonalOk=${seasonalOk} rollingOk=${rollingOk}`);
    }
  } else {
    fail(`场景 5 课程 API 异常：status=${respCourses.status}`);
  }

  await browser.close();

  // ========== 清理测试数据 ==========
  prismaExec(`
    await p.class.deleteMany({ where: { OR: [
      { id: '${seasonalClassId ?? ""}' },
      { id: '${rollingClassId ?? ""}' },
    ] } });
    await p.courseSku.deleteMany({ where: { courseId: { in: ['${target.seasonalCourseId}', '${target.rollingCourseId}'] } } });
    await p.course.deleteMany({ where: { id: { in: ['${target.seasonalCourseId}', '${target.rollingCourseId}'] } } });
    console.log('CLEANED');
  `);
  note("测试数据清理完成");
})().catch((e) => { console.error(e); process.exit(1); });
