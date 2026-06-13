#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// Playwright 验证（dev）：班级/教室 _count.schedules 排除已取消（status=2）+ 软删
//
// 验证 4 场景：
//   1) 给班级建 3 节排课（status=0），_count.schedules 应 = 3
//   2) 取消其中 1 节（status=2 + cancelReason），班级列表 _count.schedules 应 = 2
//   3) getClassById（/api/classes/{id}）_count.schedules 应 = 2
//   4) 教室 GET /api/classrooms _count.schedules 也应剔除取消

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
  // ========== 0) 准备：1 课程 + 1 班级 + 3 节排课，取消其中 1 节 ==========
  const prepOut = prismaExec(`
    const admin = await p.user.findFirst({ where: { username: '${ADMIN_USER}' }, select: { id: true, campusId: true } });
    if (!admin) { console.log('NO_ADMIN'); return; }
    const campusId = admin.campusId || (await p.campus.findFirst({ select: { id: true } }))?.id;
    if (!campusId) { console.log('NO_CAMPUS'); return; }

    const category = await p.courseCategory.findFirst({ select: { id: true } });
    if (!category) { console.log('NO_CATEGORY'); return; }

    const ts = Date.now();
    const course = await p.course.create({
      data: { name: '__E2E_排课计数_' + ts, status: 1, sort: 0, categoryId: category.id },
      select: { id: true },
    });
    await p.courseSku.create({
      data: { courseId: course.id, name: '30课时一周一课时', period: 30, seasonality: 'seasonal', kind: 'normal', sort: 0 },
    });

    const classroom = await p.classroom.create({
      data: { campusId, name: '__E2E_教室_' + ts, maxStudent: 20, sort: 0 },
      select: { id: true },
    });

    const cls = await p.class.create({
      data: {
        name: '__E2E_班级_' + ts,
        no: 'C_E2E_' + ts,
        campusId, courseId: course.id, classroomId: classroom.id,
        season: 'spring', seasonYear: 2026,
        deduct: 2, teacherDeduct: 1, totalPeriod: 30, maxStudent: 8, status: 0,
      },
      select: { id: true },
    });

    const baseDate = new Date('2026-04-01T10:00:00Z');
    const schedules = [];
    for (let i = 0; i < 3; i++) {
      const d = new Date(baseDate); d.setUTCDate(d.getUTCDate() + i * 7);
      const sd = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
      const s = await p.schedule.create({
        data: {
          no: 'S_E2E_' + ts + '_' + i,
          classId: cls.id, campusId, classroomId: classroom.id,
          scheduleDate: sd,
          startTime: '18:30', endTime: '20:00',
          status: 0,
        },
        select: { id: true },
      });
      schedules.push(s.id);
    }

    // 取消第 1 节（Schedule.status=2）
    await p.schedule.update({
      where: { id: schedules[0] },
      data: { status: 2, remark: '__E2E_取消测试' },
    });

    console.log('PREPARED:' + JSON.stringify({
      courseId: course.id, classroomId: classroom.id, classId: cls.id, scheduleIds: schedules, campusId,
    }));
  `);
  const match = prepOut.match(/PREPARED:(\{.+\})/);
  if (!match) { fail(`prep 失败：${prepOut}`); return; }
  const target = JSON.parse(match[1]);
  note(`courseId=${target.courseId} classId=${target.classId} classroomId=${target.classroomId}`);
  note(`schedules=${target.scheduleIds.join(",")}（已取消 1 节）`);

  // ========== Playwright 登录 admin ==========
  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const page = await ctx.newPage();

  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"], input[type="text"]', ADMIN_USER);
  await page.fill('input[type="password"]', ADMIN_PASS);
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/$|dashboard/, { timeout: 15000 }).catch(() => {});
  await page.goto(`${BASE}/classes`);
  await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
  const sessionCheck = await page.evaluate(async () => {
    const r = await fetch("/api/campuses?simple=true");
    return { status: r.status };
  });
  if (sessionCheck.status !== 200) { fail(`session 未就绪：${JSON.stringify(sessionCheck)}`); await browser.close(); return; }
  ok(`登录 ${ADMIN_USER} 成功`);

  // ========== 场景 1：班级列表 _count.schedules = 2（剔除取消的） ==========
  const listResp = await page.evaluate(async ({ classId }) => {
    const r = await fetch(`/api/classes?page=1&pageSize=50`);
    const j = await r.json();
    return j.data?.find((c) => c.id === classId) ?? null;
  }, { classId: target.classId });
  if (!listResp) {
    fail(`场景 1：列表未找到班级 ${target.classId}`);
  } else if (listResp._count?.schedules === 2) {
    ok(`场景 1：班级列表 _count.schedules = 2（3 节 - 1 取消 = 2，正确）`);
  } else {
    fail(`场景 1：班级列表 _count.schedules = ${listResp._count?.schedules}（期望 2）`);
  }

  // ========== 场景 2：班级详情 _count.schedules = 2 ==========
  const detailResp = await page.evaluate(async ({ classId }) => {
    const r = await fetch(`/api/classes/${classId}`);
    return await r.json();
  }, { classId: target.classId });
  if (detailResp?.success && detailResp.data?._count?.schedules === 2) {
    ok(`场景 2：班级详情 _count.schedules = 2（正确）`);
  } else {
    fail(`场景 2：班级详情 _count.schedules = ${detailResp?.data?._count?.schedules}（期望 2）`);
  }

  // ========== 场景 3：教室列表 _count.schedules = 2 ==========
  const roomResp = await page.evaluate(async ({ classroomId, campusId }) => {
    const r = await fetch(`/api/classrooms?campusId=${campusId}`);
    const j = await r.json();
    return j.data?.find((c) => c.id === classroomId) ?? null;
  }, { classroomId: target.classroomId, campusId: target.campusId });
  if (!roomResp) {
    fail(`场景 3：教室列表未找到教室 ${target.classroomId}`);
  } else if (roomResp._count?.schedules === 2) {
    ok(`场景 3：教室列表 _count.schedules = 2（正确）`);
  } else {
    fail(`场景 3：教室列表 _count.schedules = ${roomResp._count?.schedules}（期望 2）`);
  }

  // ========== 场景 4：把 1 节软删 → 期望计数变 1 ==========
  prismaExec(`
    await p.schedule.update({
      where: { id: '${target.scheduleIds[1]}' },
      data: { deletedAt: new Date() },
    });
    console.log('SOFT_DELETED');
  `);
  const list2 = await page.evaluate(async ({ classId }) => {
    const r = await fetch(`/api/classes?page=1&pageSize=50`);
    const j = await r.json();
    return j.data?.find((c) => c.id === classId) ?? null;
  }, { classId: target.classId });
  if (list2?._count?.schedules === 1) {
    ok(`场景 4：再软删 1 节后 _count.schedules = 1（软删也被排除）`);
  } else {
    fail(`场景 4：_count.schedules = ${list2?._count?.schedules}（期望 1）`);
  }

  await browser.close();

  // ========== 清理 ==========
  prismaExec(`
    await p.schedule.deleteMany({ where: { id: { in: ${JSON.stringify(target.scheduleIds)} } } });
    await p.class.deleteMany({ where: { id: '${target.classId}' } });
    await p.classroom.deleteMany({ where: { id: '${target.classroomId}' } });
    await p.courseSku.deleteMany({ where: { courseId: '${target.courseId}' } });
    await p.course.deleteMany({ where: { id: '${target.courseId}' } });
    console.log('CLEANED');
  `);
  note("测试数据清理完成");
})().catch((e) => { console.error(e); process.exit(1); });
