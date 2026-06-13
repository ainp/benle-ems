#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// Playwright + API 验证（dev）：双课程班级 UX 四改造
//
//   1) class-table 列表：rolling 班级无「未标季」Badge；seasonal 班级有「2026春」Badge
//   2) /api/classes/[id] 返回含 season/seasonYear（班级详情页可渲染）
//   3) /api/students?simple=true&courseId=X&season=spring&seasonYear=2026：
//        - 学生 A（有 spring/2026 OrderItemPeriod + classId=null + refundedAt=null）→ 命中
//        - 学生 B（只有 summer/2026 OrderItemPeriod）→ 被过滤
//   4) periods 数组返回完整期级明细 + isMatch 标记正确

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
  // ========== 0) 准备：1 seasonal 课程 + 1 rolling 课程 + 2 学生 + 2 订单期 ==========
  const ts = Date.now();
  const prepOut = prismaExec(`
    const admin = await p.user.findFirst({ where: { username: '${ADMIN_USER}' }, select: { id: true, campusId: true } });
    const campusId = admin?.campusId || (await p.campus.findFirst({ select: { id: true } }))?.id;
    const category = await p.courseCategory.findFirst({ select: { id: true } });

    const seasonalCourse = await p.course.create({
      data: { name: '__E2E_seasonal_${ts}', status: 1, sort: 0, categoryId: category.id },
      select: { id: true },
    });
    await p.courseSku.create({ data: { courseId: seasonalCourse.id, name: '30h一周一课时', period: 30, seasonality: 'seasonal', kind: 'normal', sort: 0 } });

    const rollingCourse = await p.course.create({
      data: { name: '__E2E_rolling_${ts}', status: 1, sort: 0, categoryId: category.id },
      select: { id: true },
    });
    await p.courseSku.create({ data: { courseId: rollingCourse.id, name: '40h一周两课时', period: 40, seasonality: 'rolling', kind: 'normal', sort: 0 } });

    // 创建 2 个学生
    const stuA = await p.student.create({ data: { name: '__E2E_stu_A_${ts}', mobile: '13900000001', campusId } });
    const stuB = await p.student.create({ data: { name: '__E2E_stu_B_${ts}', mobile: '13900000002', campusId } });

    // 学生 A 的订单：seasonal course，2 期（2026春 + 2026暑）
    const orderA = await p.order.create({
      data: { no: 'OE2E${ts}A', studentId: stuA.id, campusId, status: 10, payPrice: 6000, createdById: admin.id },
    });
    const itemA = await p.orderItem.create({
      data: { orderId: orderA.id, courseId: seasonalCourse.id, courseName: seasonalCourse.id, period: 60, payPrice: 6000, originalPrice: 6000 },
    });
    await p.orderItemPeriod.create({ data: { orderItemId: itemA.id, seqNo: 1, season: 'spring', seasonYear: 2026, periodHours: 30 } });
    await p.orderItemPeriod.create({ data: { orderItemId: itemA.id, seqNo: 2, season: 'summer', seasonYear: 2026, periodHours: 30 } });

    // 学生 B 的订单：seasonal course，1 期（2026暑），没有春
    const orderB = await p.order.create({
      data: { no: 'OE2E${ts}B', studentId: stuB.id, campusId, status: 10, payPrice: 3000, createdById: admin.id },
    });
    const itemB = await p.orderItem.create({
      data: { orderId: orderB.id, courseId: seasonalCourse.id, courseName: seasonalCourse.id, period: 30, payPrice: 3000, originalPrice: 3000 },
    });
    await p.orderItemPeriod.create({ data: { orderItemId: itemB.id, seqNo: 1, season: 'summer', seasonYear: 2026, periodHours: 30 } });

    // 班级：seasonal 课程 + 2026春
    const clsSeasonal = await p.class.create({
      data: { no: 'CE2E${ts}S', name: '__E2E_2026春班', courseId: seasonalCourse.id, campusId, status: 0, deduct: 1, teacherDeduct: 1, totalPeriod: 30, maxStudent: 10, season: 'spring', seasonYear: 2026 },
      select: { id: true },
    });
    // 班级：rolling 课程
    const clsRolling = await p.class.create({
      data: { no: 'CE2E${ts}R', name: '__E2E_rolling班', courseId: rollingCourse.id, campusId, status: 0, deduct: 2, teacherDeduct: 2, totalPeriod: 40, maxStudent: 10 },
      select: { id: true },
    });

    console.log('PREPARED:' + JSON.stringify({
      campusId, seasonalCourseId: seasonalCourse.id, rollingCourseId: rollingCourse.id,
      stuAId: stuA.id, stuBId: stuB.id, clsSeasonalId: clsSeasonal.id, clsRollingId: clsRolling.id,
    }));
  `);
  const m = prepOut.match(/PREPARED:(\{.+\})/);
  if (!m) { fail(`prep 失败：${prepOut}`); return; }
  const target = JSON.parse(m[1]);
  note(`stuA=${target.stuAId} stuB=${target.stuBId} clsSeasonal=${target.clsSeasonalId} clsRolling=${target.clsRollingId}`);

  // ========== 1) Playwright 登录拿 session cookie ==========
  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const page = await ctx.newPage();
  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"], input[type="text"]', ADMIN_USER);
  await page.fill('input[type="password"]', ADMIN_PASS);
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/$|dashboard/, { timeout: 15000 }).catch(() => {});
  await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
  await page.goto(`${BASE}/classes`);
  await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});

  // 取 session cookie，用 page.request 跑 API（带 auth）
  // ========== 测试 1：班级列表 simple — rolling 班级 NO Badge，seasonal 班级 HAS 2026春 Badge ==========
  const listResp = await page.request.get(`${BASE}/api/classes?simple=true&campusId=${target.campusId}`);
  const listJson = await listResp.json();
  if (!listJson.success) { fail(`list 接口失败 ${listResp.status()}`); }
  else {
    const clsS = listJson.data.find((c) => c.id === target.clsSeasonalId);
    const clsR = listJson.data.find((c) => c.id === target.clsRollingId);
    if (clsS?.season === "spring" && clsS?.seasonYear === 2026) ok("seasonal 班级返回 season+seasonYear");
    else fail(`seasonal 班级 season 字段错误：${JSON.stringify(clsS)}`);
    if (clsR?.season == null && clsR?.seasonYear == null) ok("rolling 班级 season/seasonYear=null（无未标季 Badge）");
    else fail(`rolling 班级 season 不应有值：${JSON.stringify(clsR)}`);
  }

  // ========== 测试 2：班级详情 API 含 season/seasonYear ==========
  const detailResp = await page.request.get(`${BASE}/api/classes/${target.clsSeasonalId}`);
  const detailJson = await detailResp.json();
  if (detailJson.success && detailJson.data.season === "spring" && detailJson.data.seasonYear === 2026) {
    ok("班级详情 API 返回 season=spring + seasonYear=2026");
  } else {
    fail(`详情字段缺失：${JSON.stringify(detailJson.data)}`);
  }

  // ========== 测试 3：simple API 严格过滤 — seasonal 班级 ==========
  const simpleResp = await page.request.get(
    `${BASE}/api/students?simple=true&campusId=${target.campusId}&courseId=${target.seasonalCourseId}&season=spring&seasonYear=2026`,
  );
  const simpleJson = await simpleResp.json();
  if (!simpleJson.success) { fail(`simple API 失败 ${simpleResp.status()}: ${JSON.stringify(simpleJson)}`); }
  else {
    const ids = simpleJson.data.map((s) => s.id);
    if (ids.includes(target.stuAId)) ok("学生 A（有 spring 期）命中过滤");
    else fail(`学生 A 应被命中但不在结果里：${JSON.stringify(ids)}`);
    if (!ids.includes(target.stuBId)) ok("学生 B（只有 summer 期）被严格过滤");
    else fail(`学生 B 应被过滤但仍出现：${JSON.stringify(ids)}`);

    const A = simpleJson.data.find((s) => s.id === target.stuAId);
    if (A?.periods?.length === 2) ok(`学生 A 返回 2 个期级明细`);
    else fail(`学生 A periods 数量错误：${A?.periods?.length}`);
    const springP = A?.periods?.find((p) => p.season === "spring" && p.seasonYear === 2026);
    const summerP = A?.periods?.find((p) => p.season === "summer" && p.seasonYear === 2026);
    if (springP?.isMatch === true) ok("学生 A spring 期 isMatch=true");
    else fail(`spring 期 isMatch 错误：${JSON.stringify(springP)}`);
    if (summerP?.isMatch === false) ok("学生 A summer 期 isMatch=false（非匹配）");
    else fail(`summer 期 isMatch 错误：${JSON.stringify(summerP)}`);
  }

  // ========== 测试 4：simple API 不传 season（rolling 班级）— 不严格过滤 ==========
  const rollingResp = await page.request.get(
    `${BASE}/api/students?simple=true&campusId=${target.campusId}&courseId=${target.rollingCourseId}`,
  );
  const rollingJson = await rollingResp.json();
  if (rollingJson.success) {
    const ids = rollingJson.data.map((s) => s.id);
    // rolling 模式：学生 A、B 都没有 rolling 课程的订单 → 都返回但 remainHours=0、periods=[]
    if (ids.includes(target.stuAId) && ids.includes(target.stuBId)) ok("rolling 班级查询：不严格过滤，学生 A/B 都在");
    else fail(`rolling 模式应返回全部校区学生：${JSON.stringify(ids)}`);
  } else {
    fail(`rolling 模式 API 失败 ${rollingResp.status()}`);
  }

  // ========== 测试 5：班级详情页 UI — 课程字段含「2026春」Badge ==========
  await page.goto(`${BASE}/classes/${target.clsSeasonalId}`);
  await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
  const detailText = await page.locator("body").innerText().catch(() => "");
  if (detailText.includes("2026春") && detailText.includes("__E2E_seasonal_")) ok("班级详情页课程字段渲染「2026春」Badge");
  else fail(`详情页缺「2026春」：${detailText.slice(0, 300)}`);

  // ========== 测试 6：rolling 班级详情页 UI — 课程字段不含「未标季」/「春」 ==========
  await page.goto(`${BASE}/classes/${target.clsRollingId}`);
  await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
  const rollingDetailText = await page.locator("body").innerText().catch(() => "");
  if (rollingDetailText.includes("__E2E_rolling_") && !rollingDetailText.includes("未标季")) ok("rolling 班级详情页课程字段不含「未标季」");
  else fail(`rolling 详情页异常：${rollingDetailText.slice(0, 300)}`);

  // ========== 测试 7：seasonal 班级 添加学生 Dialog — 严格过滤 + 折叠 UI ==========
  await page.goto(`${BASE}/classes/${target.clsSeasonalId}`);
  await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
  await page.click('button:has-text("学生列表")').catch(() => {});
  await page.waitForTimeout(500);
  await page.click('button:has-text("添加学生")').catch(() => {});
  await page.waitForTimeout(1000);
  const dialogText = await page.locator('[role="dialog"]').innerText().catch(() => "");
  if (dialogText.includes("__E2E_stu_A_") && !dialogText.includes("__E2E_stu_B_")) {
    ok("添加学生 Dialog：A（含 spring 期）可见，B（仅 summer）被过滤");
  } else {
    fail(`Dialog 过滤异常 — A 是否含: ${dialogText.includes("__E2E_stu_A_")}, B 是否含: ${dialogText.includes("__E2E_stu_B_")}`);
  }
  if (dialogText.includes("仅显示有 2026春")) ok("Dialog 顶部提示「仅显示有 2026春 可用期的学生」");
  else fail("Dialog 缺顶部 season 提示");

  // ========== 清理 ==========
  prismaExec(`
    await p.classStudent.deleteMany({ where: { class: { name: { startsWith: '__E2E_' } } } });
    await p.orderItemPeriod.deleteMany({ where: { orderItem: { order: { no: { startsWith: 'OE2E${ts}' } } } } });
    await p.orderItem.deleteMany({ where: { order: { no: { startsWith: 'OE2E${ts}' } } } });
    await p.order.deleteMany({ where: { no: { startsWith: 'OE2E${ts}' } } });
    await p.class.deleteMany({ where: { name: { startsWith: '__E2E_' } } });
    await p.student.deleteMany({ where: { name: { startsWith: '__E2E_stu_' } } });
    await p.courseSku.deleteMany({ where: { course: { name: { startsWith: '__E2E_' } } } });
    await p.course.deleteMany({ where: { name: { startsWith: '__E2E_' } } });
    console.log('CLEANED');
  `);

  await browser.close();
  console.log("\n========== 验证完成 ==========");
})();
