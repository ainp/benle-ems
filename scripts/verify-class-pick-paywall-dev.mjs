#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// Playwright 验证（dev）：选班入口的 status + 课时充足守卫
//
// 5 项断言：
//   1) status=0 待支付订单 PATCH 选班 → 400 + "订单尚未支付，无课时可排班"
//   2) status=5 已支付订单 PATCH 选班 → 200
//   3) status=5 但班级 deduct > 期剩余课时 → 400 + "剩余课时 X 节，不足班级扣课时 Y 节"
//   4) enrollStudents 入班 API：无匹配期学生 → skippedDetail 命中
//   5) 新建订单页面 UI 不再有"选班/暂不排班"下拉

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
  // ========== 0) 准备：课程 + sku + 班级 + 学生 + 两单（status=0 / status=5）==========
  const ts = Date.now();
  const mobile1 = `199${String(ts).slice(-8)}`;
  const mobile2 = `188${String(ts).slice(-8)}`;
  const prepOut = prismaExec(`
    const admin = await p.user.findFirst({ where: { username: '${ADMIN_USER}' }, select: { id: true, campusId: true } });
    if (!admin) { console.log('NO_ADMIN'); return; }
    const campusId = admin.campusId || (await p.campus.findFirst({ select: { id: true } }))?.id;
    if (!campusId) { console.log('NO_CAMPUS'); return; }
    const category = await p.courseCategory.findFirst({ select: { id: true } });
    if (!category) { console.log('NO_CATEGORY'); return; }

    const course = await p.course.create({
      data: { name: '__E2E_选班守卫_${ts}', status: 1, sort: 0, categoryId: category.id },
      select: { id: true },
    });
    const sku = await p.courseSku.create({
      data: { courseId: course.id, name: '30课时', period: 30, seasonality: 'seasonal', kind: 'normal', sort: 0 },
      select: { id: true },
    });

    // 班级 1：deduct=2（正常）；班级 2：deduct=99（超额）
    const cls1 = await p.class.create({
      data: { name: '__E2E_守卫班A_${ts}', no: 'C${ts}A', campusId, courseId: course.id, season: 'spring', seasonYear: 2026, deduct: 2, teacherDeduct: 1, totalPeriod: 30, maxStudent: 8, startTime: new Date('2026-04-01') },
      select: { id: true, deduct: true },
    });
    const cls2 = await p.class.create({
      data: { name: '__E2E_守卫班B_${ts}', no: 'C${ts}B', campusId, courseId: course.id, season: 'spring', seasonYear: 2026, deduct: 99, teacherDeduct: 1, totalPeriod: 30, maxStudent: 8, startTime: new Date('2026-04-01') },
      select: { id: true, deduct: true },
    });

    // 测试学生
    const stu = await p.student.create({
      data: { name: '__E2E_选班守卫_${ts}', mobile: '${mobile1}', campusId },
      select: { id: true },
    });
    // 无订单学生（用于断言 4）
    const stuNoOrder = await p.student.create({
      data: { name: '__E2E_无订单_${ts}', mobile: '${mobile2}', campusId },
      select: { id: true },
    });

    // 订单 1：status=0 待支付（带 1 期 periodHours=30）
    const ord0 = await p.order.create({
      data: { no: 'O${ts}_0', status: 0, studentId: stu.id, campusId, sellerId: admin.id, totalPrice: 309800, payPrice: 309800 },
      select: { id: true },
    });
    const item0 = await p.orderItem.create({
      data: { orderId: ord0.id, skuId: sku.id, courseId: course.id, courseName: '__E2E_选班守卫_${ts}', skuName: '30课时', period: 30, quantity: 1, originalPrice: 309800, payPrice: 309800 },
      select: { id: true },
    });
    const per0 = await p.orderItemPeriod.create({
      data: { orderItemId: item0.id, seqNo: 1, season: 'spring', seasonYear: 2026, periodHours: 30, tuitionOriginal: 309800, tuition: 309800, textbookOriginalPrice: 0, textbookPaid: 0 },
      select: { id: true },
    });

    // 订单 2：status=5 已支付待对账（带 1 期 periodHours=30）
    const ord5 = await p.order.create({
      data: { no: 'O${ts}_5', status: 5, studentId: stu.id, campusId, sellerId: admin.id, totalPrice: 309800, payPrice: 309800, payTime: new Date() },
      select: { id: true },
    });
    const item5 = await p.orderItem.create({
      data: { orderId: ord5.id, skuId: sku.id, courseId: course.id, courseName: '__E2E_选班守卫_${ts}', skuName: '30课时', period: 30, quantity: 1, originalPrice: 309800, payPrice: 309800 },
      select: { id: true },
    });
    const per5 = await p.orderItemPeriod.create({
      data: { orderItemId: item5.id, seqNo: 1, season: 'spring', seasonYear: 2026, periodHours: 30, tuitionOriginal: 309800, tuition: 309800, textbookOriginalPrice: 0, textbookPaid: 0 },
      select: { id: true },
    });

    console.log('PREPARED:' + JSON.stringify({
      courseId: course.id, skuId: sku.id, cls1: cls1.id, cls2: cls2.id,
      stuId: stu.id, stuNoOrderId: stuNoOrder.id,
      ord0: ord0.id, per0: per0.id, ord5: ord5.id, per5: per5.id,
    }));
  `);
  const m = prepOut.match(/PREPARED:(\{.+\})/);
  if (!m) { fail(`prep 失败：${prepOut}`); return; }
  const T = JSON.parse(m[1]);
  note(`prepared cls1=${T.cls1} cls2=${T.cls2} ord0=${T.ord0} ord5=${T.ord5}`);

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
  const sessionCheck = await page.evaluate(async () => {
    const r = await fetch("/api/campuses?simple=true");
    return { status: r.status };
  });
  if (sessionCheck.status !== 200) { fail(`session 未就绪：${JSON.stringify(sessionCheck)}`); await browser.close(); return; }
  ok(`登录 ${ADMIN_USER} 成功`);

  // ========== 断言 1：status=0 PATCH 选班 → 400 ==========
  const r1 = await page.evaluate(async ({ periodId, classId }) => {
    const r = await fetch(`/api/order-item-periods/${periodId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ classId }),
    });
    return { status: r.status, body: await r.json().catch(() => null) };
  }, { periodId: T.per0, classId: T.cls1 });
  if (r1.status !== 200 && r1.body?.error?.message?.includes("订单尚未支付")) {
    ok(`断言 1：status=0 选班被拒绝（${r1.body.error.message}）`);
  } else {
    fail(`断言 1 异常：status=${r1.status} body=${JSON.stringify(r1.body)}`);
  }

  // ========== 断言 2：status=5 PATCH 选班 → 200 ==========
  const r2 = await page.evaluate(async ({ periodId, classId }) => {
    const r = await fetch(`/api/order-item-periods/${periodId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ classId }),
    });
    return { status: r.status, body: await r.json().catch(() => null) };
  }, { periodId: T.per5, classId: T.cls1 });
  if (r2.status === 200 && r2.body?.success) {
    ok(`断言 2：status=5 选班成功`);
  } else {
    fail(`断言 2 失败：status=${r2.status} body=${JSON.stringify(r2.body)}`);
  }

  // 选完后回退（取消排班）以便断言 3 可重复
  await page.evaluate(async ({ periodId }) => {
    await fetch(`/api/order-item-periods/${periodId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ classId: null }),
    });
  }, { periodId: T.per5 });

  // ========== 断言 3：status=5 + 班级 deduct=99 > 期剩余 30 → 400 ==========
  const r3 = await page.evaluate(async ({ periodId, classId }) => {
    const r = await fetch(`/api/order-item-periods/${periodId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ classId }),
    });
    return { status: r.status, body: await r.json().catch(() => null) };
  }, { periodId: T.per5, classId: T.cls2 });
  if (r3.status !== 200 && r3.body?.error?.message?.includes("剩余课时") && r3.body.error.message.includes("99")) {
    ok(`断言 3：超额选班被拒绝（${r3.body.error.message}）`);
  } else {
    fail(`断言 3 异常：status=${r3.status} body=${JSON.stringify(r3.body)}`);
  }

  // 清理 ClassStudent(cls1, stuId)，让 stuId 能重新作为候选
  prismaExec(`
    await p.classStudent.deleteMany({ where: { classId: '${T.cls1}', studentId: '${T.stuId}' } });
  `);

  // ========== 断言 4：enrollStudents 入班 API 跳过无匹配期学生 ==========
  const r4 = await page.evaluate(async ({ classId, stuId, stuNoOrderId }) => {
    const r = await fetch(`/api/classes/${classId}/students`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ studentIds: [stuId, stuNoOrderId] }),
    });
    return { status: r.status, body: await r.json().catch(() => null) };
  }, { classId: T.cls1, stuId: T.stuId, stuNoOrderId: T.stuNoOrderId });
  if (r4.status === 200 && r4.body?.success) {
    const skipped = r4.body.data?.skippedDetail ?? [];
    const hit = skipped.some((d) => d.studentId === T.stuNoOrderId && d.reason?.includes("无可用未排班期"));
    const enrolled = r4.body.data?.enrolled ?? 0;
    if (hit && enrolled === 1) {
      ok(`断言 4：enrolled=1（达标），skippedDetail 命中无订单学生`);
    } else {
      fail(`断言 4 异常：enrolled=${enrolled} skippedDetail=${JSON.stringify(skipped)}`);
    }
  } else {
    fail(`断言 4 调用失败：status=${r4.status} body=${JSON.stringify(r4.body)}`);
  }

  // ========== 断言 5：新建订单页面 UI 不再有"选班/暂不排班"下拉 ==========
  await page.goto(`${BASE}/orders/create`);
  await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
  // 通过 DOM 文本检查：页面不应出现"暂不排班"或"选择班级"的文案（在新建路径下）
  const bodyText = await page.evaluate(() => document.body.innerText);
  const hasNoPick = !bodyText.includes("暂不排班") && !bodyText.includes("请为每期选择班级");
  if (hasNoPick) {
    ok(`断言 5：新建订单页面无"暂不排班/选择班级"文案`);
  } else {
    fail(`断言 5：页面仍含选班文案`);
  }

  await browser.close();

  // ========== 清理测试数据 ==========
  prismaExec(`
    await p.orderItemPeriod.deleteMany({ where: { orderItem: { orderId: { in: ['${T.ord0}', '${T.ord5}'] } } } });
    await p.orderItem.deleteMany({ where: { orderId: { in: ['${T.ord0}', '${T.ord5}'] } } });
    await p.order.deleteMany({ where: { id: { in: ['${T.ord0}', '${T.ord5}'] } } });
    await p.classStudent.deleteMany({ where: { classId: { in: ['${T.cls1}', '${T.cls2}'] } } });
    await p.class.deleteMany({ where: { id: { in: ['${T.cls1}', '${T.cls2}'] } } });
    await p.student.deleteMany({ where: { id: { in: ['${T.stuId}', '${T.stuNoOrderId}'] } } });
    await p.courseSku.deleteMany({ where: { id: '${T.skuId}' } });
    await p.course.deleteMany({ where: { id: '${T.courseId}' } });
    console.log('CLEANED');
  `);
  note("测试数据清理完成");
})().catch((e) => { console.error(e); process.exit(1); });
