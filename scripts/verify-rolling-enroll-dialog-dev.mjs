#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// Playwright + API 验证（dev）：rolling 班级「添加学生到班级」对齐 multi-seasonal
//
//   1) /api/students?simple=true&courseId=R&deduct=N：
//        - 学生 A（rolling 订单期 + classId=null + refundedAt=null + 余额≥deduct）→ 命中、isMatch=true
//        - 学生 B（没有 rolling 订单期）→ 被过滤
//   2) deduct 提高到大于 A 的期余额时，A 也会被过滤（B 方案：期粒度余额硬过滤）
//   3) Dialog 顶部 Badge 文案：「仅显示有「课程名」可用期的学生」（rolling 不带季节）
//   4) Dialog 列表 rolling 班级也只显示 A，不再"全员 0 课时"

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
  const ts = Date.now();
  const courseLabel = `__E2E_rolling_${ts}`;
  const prepOut = prismaExec(`
    const admin = await p.user.findFirst({ where: { username: '${ADMIN_USER}' }, select: { id: true, campusId: true } });
    const campusId = admin?.campusId || (await p.campus.findFirst({ select: { id: true } }))?.id;
    const category = await p.courseCategory.findFirst({ select: { id: true } });

    const rollingCourse = await p.course.create({
      data: { name: '${courseLabel}', status: 1, sort: 0, categoryId: category.id },
      select: { id: true, name: true },
    });
    await p.courseSku.create({ data: { courseId: rollingCourse.id, name: '40h一周两课时', period: 40, seasonality: 'rolling', kind: 'normal', sort: 0 } });

    const stuA = await p.student.create({ data: { name: '__E2E_stu_A_${ts}', mobile: '13900000001', campusId } });
    const stuB = await p.student.create({ data: { name: '__E2E_stu_B_${ts}', mobile: '13900000002', campusId } });

    // 学生 A 的订单 1：rolling course，1 期 40 课时（未消耗、未分班、未退）
    const orderA = await p.order.create({
      data: { no: 'OE2E${ts}A', studentId: stuA.id, campusId, status: 10, payPrice: 4000, createdById: admin.id },
    });
    const itemA = await p.orderItem.create({
      data: { orderId: orderA.id, courseId: rollingCourse.id, courseName: rollingCourse.name, period: 40, payPrice: 4000, originalPrice: 4000 },
    });
    await p.orderItemPeriod.create({ data: { orderItemId: itemA.id, seqNo: 1, season: null, seasonYear: null, periodHours: 40 } });
    // ClassHour 池（lessons #135: status≥5 入账），按 OrderItem 1:1 建账户行
    await p.classHour.create({ data: { studentId: stuA.id, campusId, orderId: orderA.id, orderItemId: itemA.id, courseId: rollingCourse.id, period: 40, periodRemains: 40 } });

    // 学生 A 的订单 2：rolling course，1 期 1 课时（验证多笔 rolling 订单 UI 聚合）
    const orderA2 = await p.order.create({
      data: { no: 'OE2E${ts}A2', studentId: stuA.id, campusId, status: 10, payPrice: 100, createdById: admin.id },
    });
    const itemA2 = await p.orderItem.create({
      data: { orderId: orderA2.id, courseId: rollingCourse.id, courseName: rollingCourse.name, period: 1, payPrice: 100, originalPrice: 100 },
    });
    await p.orderItemPeriod.create({ data: { orderItemId: itemA2.id, seqNo: 1, season: null, seasonYear: null, periodHours: 1 } });
    await p.classHour.create({ data: { studentId: stuA.id, campusId, orderId: orderA2.id, orderItemId: itemA2.id, courseId: rollingCourse.id, period: 1, periodRemains: 1 } });

    // 学生 B：rolling 订单已退 → 应该被过滤
    const orderB = await p.order.create({
      data: { no: 'OE2E${ts}B', studentId: stuB.id, campusId, status: 10, payPrice: 4000, createdById: admin.id },
    });
    const itemB = await p.orderItem.create({
      data: { orderId: orderB.id, courseId: rollingCourse.id, courseName: rollingCourse.name, period: 40, payPrice: 4000, originalPrice: 4000 },
    });
    await p.orderItemPeriod.create({ data: { orderItemId: itemB.id, seqNo: 1, season: null, seasonYear: null, periodHours: 40, refundedAt: new Date() } });

    const clsRolling = await p.class.create({
      data: { no: 'CE2E${ts}R', name: '__E2E_rolling班_${ts}', courseId: rollingCourse.id, campusId, status: 0, deduct: 2, teacherDeduct: 2, totalPeriod: 40, maxStudent: 10 },
      select: { id: true },
    });

    console.log('PREPARED:' + JSON.stringify({
      campusId, rollingCourseId: rollingCourse.id, rollingCourseName: rollingCourse.name,
      stuAId: stuA.id, stuBId: stuB.id, clsRollingId: clsRolling.id,
    }));
  `);
  const m = prepOut.match(/PREPARED:(\{.+\})/);
  if (!m) { fail(`prep 失败：${prepOut}`); return; }
  const target = JSON.parse(m[1]);
  note(`stuA=${target.stuAId} stuB=${target.stuBId} clsRolling=${target.clsRollingId}`);

  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const page = await ctx.newPage();
  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"], input[type="text"]', ADMIN_USER);
  await page.fill('input[type="password"]', ADMIN_PASS);
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/$|dashboard/, { timeout: 15000 }).catch(() => {});
  await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});

  // ========== 测试 1：simple API rolling 模式 + deduct=2 — 严格过滤 ==========
  const r1 = await page.request.get(
    `${BASE}/api/students?simple=true&campusId=${target.campusId}&courseId=${target.rollingCourseId}&deduct=2`,
  );
  const j1 = await r1.json();
  if (!j1.success) { fail(`rolling simple API 失败 ${r1.status()}: ${JSON.stringify(j1)}`); }
  else {
    const ids = j1.data.map((s) => s.id);
    if (ids.includes(target.stuAId)) ok("rolling 学生 A（余额 40≥2）命中过滤");
    else fail(`rolling 学生 A 应命中但缺失：${JSON.stringify(ids)}`);
    if (!ids.includes(target.stuBId)) ok("rolling 学生 B（refundedAt 已设）被过滤");
    else fail(`rolling 学生 B 应被过滤但仍在：${JSON.stringify(ids)}`);

    const A = j1.data.find((s) => s.id === target.stuAId);
    if (A?.periods?.length === 2) ok("rolling 学生 A 返回 2 个期级明细（两笔订单各 1 条）");
    else fail(`rolling 学生 A periods 数量错误：${A?.periods?.length}`);
    // 期粒度判定 deduct=2：40 课时 period 通过、1 课时 period 不通过（lessons #142 期粒度守卫）
    const matchCount = (A?.periods ?? []).filter((p) => p.isMatch).length;
    if (matchCount >= 1) ok(`rolling 学生 A 至少 1 期 isMatch=true（期粒度过滤 deduct=2 后实际匹配 ${matchCount}/${A?.periods?.length}）`);
    else fail(`rolling 期 isMatch 全部 false：${JSON.stringify(A?.periods)}`);
    const allNullSeason = (A?.periods ?? []).every((p) => p.season == null && p.seasonYear == null);
    if (allNullSeason) ok("rolling 两期 season/seasonYear=null");
    else fail(`rolling 期 season 异常：${JSON.stringify(A?.periods)}`);
    const sumHours = (A?.periods ?? []).reduce((s, p) => s + (p.periodHours - p.consumedHours), 0);
    if (sumHours === 41) ok("rolling 学生 A 总余 40+1=41 课时（聚合数据基础）");
    else fail(`rolling 学生 A 总余应为 41 实际 ${sumHours}`);
    if (A?.remainHours === 41) ok("rolling 学生 A ClassHour.remainHours=41（顶部池化数字）");
    else fail(`rolling 学生 A ClassHour 池化总额错误：${A?.remainHours}`);
  }

  // ========== 测试 2：deduct 提高到 100，A 两条 period 都不达标 → A 被过滤 ==========
  const r2 = await page.request.get(
    `${BASE}/api/students?simple=true&campusId=${target.campusId}&courseId=${target.rollingCourseId}&deduct=100`,
  );
  const j2 = await r2.json();
  if (j2.success) {
    const ids = j2.data.map((s) => s.id);
    if (!ids.includes(target.stuAId)) ok("deduct=100 时学生 A（期余额 40）也被过滤");
    else fail(`deduct=100 学生 A 应被过滤但仍在：${JSON.stringify(ids)}`);
  } else {
    fail(`deduct=100 simple API 失败 ${r2.status()}`);
  }

  // ========== 测试 3：rolling 班级详情页 Dialog 顶部 Badge 文案 ==========
  await page.goto(`${BASE}/classes/${target.clsRollingId}`);
  await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
  await page.click('[role="tab"]:has-text("学生列表"), button:has-text("学生列表")').catch(() => {});
  await page.waitForTimeout(500);
  await page.click('button:has-text("添加学生")').catch(() => {});
  await page.waitForTimeout(1500);
  const dialogText = await page.locator('[role="dialog"]').innerText().catch(() => "");
  if (dialogText.includes(`仅显示有 「${target.rollingCourseName}」 可用期的学生`)
    || dialogText.includes(`仅显示有「${target.rollingCourseName}」可用期的学生`)) {
    ok(`Dialog 顶部 Badge 含「仅显示有「${target.rollingCourseName}」可用期的学生」`);
  } else {
    fail(`Dialog 缺 rolling Badge 文案：${dialogText.slice(0, 400)}`);
  }
  if (dialogText.includes("__E2E_stu_A_") && !dialogText.includes("__E2E_stu_B_")) {
    ok("Dialog 列表：A 可见、B 被过滤");
  } else {
    fail(`Dialog 列表异常 A:${dialogText.includes("__E2E_stu_A_")} B:${dialogText.includes("__E2E_stu_B_")}`);
  }
  // A 顶部总课时显示 41
  if (/41\s*课时/.test(dialogText)) ok("Dialog A 顶部显示 41 课时（池化）");
  else fail(`Dialog 未见「41 课时」: ${dialogText.match(/\d+\s*课时/g)?.join("|")}`);

  // 点击 A 展开，验证聚合行：「2 笔订单」徽标 + 41/41 节
  await page.locator('[role="dialog"] [aria-label="展开"]').first().click().catch(() => {});
  await page.waitForTimeout(500);
  const expandedText = await page.locator('[role="dialog"]').innerText().catch(() => "");
  if (expandedText.includes("2 笔订单")) ok("Dialog 聚合行带「2 笔订单」徽标");
  else fail(`Dialog 缺「2 笔订单」徽标：${expandedText.slice(0, 500)}`);
  if (/41\/41\s*节/.test(expandedText)) ok("Dialog 聚合行显示「41/41 节」总池");
  else fail(`Dialog 缺「41/41 节」聚合数据：${expandedText.match(/\d+\/\d+\s*节/g)?.join("|")}`);

  // 二级展开聚合行：定位带「2 笔订单」徽标的最内层 div（cursor-pointer 的 onClick 元素）
  const aggRow = page.locator('[role="dialog"] div').filter({ hasText: "2 笔订单" }).filter({ hasText: /41\/41/ }).last();
  await aggRow.click({ force: true }).catch(() => {});
  await page.waitForTimeout(500);
  const lv2Text = await page.locator('[role="dialog"]').innerText().catch(() => "");
  if (/40\/40\s*节/.test(lv2Text) && /1\/1\s*节/.test(lv2Text)) ok("Dialog 二级展开看到「40/40 节」+「1/1 节」货源订单");
  else fail(`二级展开缺货源明细：${lv2Text.match(/\d+\/\d+\s*节/g)?.join("|")}`);

  // ========== 清理 ==========
  prismaExec(`
    await p.classStudent.deleteMany({ where: { class: { name: { startsWith: '__E2E_rolling班_' } } } });
    await p.classHour.deleteMany({ where: { order: { no: { startsWith: 'OE2E${ts}' } } } });
    await p.orderItemPeriod.deleteMany({ where: { orderItem: { order: { no: { startsWith: 'OE2E${ts}' } } } } });
    await p.orderItem.deleteMany({ where: { order: { no: { startsWith: 'OE2E${ts}' } } } });
    await p.order.deleteMany({ where: { no: { startsWith: 'OE2E${ts}' } } });
    await p.class.deleteMany({ where: { name: { startsWith: '__E2E_rolling班_' } } });
    await p.student.deleteMany({ where: { name: { startsWith: '__E2E_stu_' } } });
    await p.courseSku.deleteMany({ where: { course: { name: { startsWith: '__E2E_rolling_' } } } });
    await p.course.deleteMany({ where: { name: { startsWith: '__E2E_rolling_' } } });
    console.log('CLEANED');
  `);

  await browser.close();
  console.log("\n========== 验证完成 ==========");
})();
