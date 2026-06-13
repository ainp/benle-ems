#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// dev 验证：删除班级/教室时，软删的 schedule 不应阻止删除（simplify 修复）
//
// 验证：班级 + 1 节排课 status=0，把排课软删 → 调 DELETE /api/classes/{id} 应成功
// 修复前：count where { status: 0 } > 0 报错；修复后：count where { status: 0, deletedAt: null } = 0 通过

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
  // ========== 0) 准备 ==========
  const prepOut = prismaExec(`
    const admin = await p.user.findFirst({ where: { username: '${ADMIN_USER}' }, select: { id: true, campusId: true } });
    if (!admin) { console.log('NO_ADMIN'); return; }
    const campusId = admin.campusId || (await p.campus.findFirst({ select: { id: true } }))?.id;
    const category = await p.courseCategory.findFirst({ select: { id: true } });
    const ts = Date.now();
    const course = await p.course.create({ data: { name: '__E2E_守卫_' + ts, status: 1, sort: 0, categoryId: category.id }, select: { id: true } });
    await p.courseSku.create({ data: { courseId: course.id, name: '30课时一周一课时', period: 30, seasonality: 'seasonal', kind: 'normal', sort: 0 } });

    const classroom = await p.classroom.create({
      data: { campusId, name: '__E2E_守卫教室_' + ts, maxStudent: 20, sort: 0 },
      select: { id: true },
    });

    const cls = await p.class.create({
      data: {
        name: '__E2E_守卫班级_' + ts, no: 'C_E2E_GUARD_' + ts,
        campusId, courseId: course.id, classroomId: classroom.id,
        season: 'spring', seasonYear: 2026,
        deduct: 2, teacherDeduct: 1, totalPeriod: 30, maxStudent: 8, status: 0,
      },
      select: { id: true },
    });

    // 2 节排课 status=0：A 留 active、B 软删
    const sa = await p.schedule.create({
      data: {
        no: 'S_E2E_GUARD_A_' + ts,
        classId: cls.id, campusId, classroomId: classroom.id,
        scheduleDate: new Date('2026-04-01'), startTime: '18:30', endTime: '20:00', status: 0,
      },
      select: { id: true },
    });
    const sb = await p.schedule.create({
      data: {
        no: 'S_E2E_GUARD_B_' + ts,
        classId: cls.id, campusId, classroomId: classroom.id,
        scheduleDate: new Date('2026-04-08'), startTime: '18:30', endTime: '20:00', status: 0,
      },
      select: { id: true },
    });
    await p.schedule.update({ where: { id: sb.id }, data: { deletedAt: new Date() } });

    console.log('PREPARED:' + JSON.stringify({
      courseId: course.id, classroomId: classroom.id, classId: cls.id,
      activeScheduleId: sa.id, softDeletedScheduleId: sb.id,
    }));
  `);
  const match = prepOut.match(/PREPARED:(\{.+\})/);
  if (!match) { fail(`prep 失败：${prepOut}`); return; }
  const t = JSON.parse(match[1]);
  note(`classId=${t.classId} active=${t.activeScheduleId} softDel=${t.softDeletedScheduleId}`);

  // ========== Playwright 登录 ==========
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
  ok("登录 admin 成功");

  // ========== 场景 1：班级仍有 active 排课 → DELETE 应被拒 ==========
  const r1 = await page.evaluate(async ({ classId }) => {
    const r = await fetch(`/api/classes/${classId}`, { method: "DELETE" });
    return { status: r.status, body: await r.json().catch(() => null) };
  }, { classId: t.classId });
  if (r1.status >= 400 && /未完成的排课/.test(JSON.stringify(r1.body))) {
    ok(`场景 1：班级有 active 排课，DELETE 被拒（${r1.body?.error?.message || ""}）`);
  } else {
    fail(`场景 1 异常：status=${r1.status} body=${JSON.stringify(r1.body)}`);
  }

  // ========== 场景 2：把 A 也软删 → 班级仅剩软删排课，DELETE 应成功 ==========
  prismaExec(`
    await p.schedule.update({ where: { id: '${t.activeScheduleId}' }, data: { deletedAt: new Date() } });
    console.log('A_SOFT_DELETED');
  `);
  const r2 = await page.evaluate(async ({ classId }) => {
    const r = await fetch(`/api/classes/${classId}`, { method: "DELETE" });
    return { status: r.status, body: await r.json().catch(() => null) };
  }, { classId: t.classId });
  if (r2.status === 200 && r2.body?.success) {
    ok(`场景 2：班级仅剩软删排课，DELETE 成功（守卫加固后软删不阻止）`);
  } else {
    fail(`场景 2 失败：status=${r2.status} body=${JSON.stringify(r2.body)}`);
  }

  // ========== 场景 3：教室仍关联软删 schedule + 班级软删 → DELETE 教室应成功 ==========
  // 此时 classroom 上的 schedules 全部 deletedAt!=null，修复后守卫应放行
  const r3 = await page.evaluate(async ({ classroomId }) => {
    const r = await fetch(`/api/classrooms/${classroomId}`, { method: "DELETE" });
    return { status: r.status, body: await r.json().catch(() => null) };
  }, { classroomId: t.classroomId });
  if (r3.status === 200 && r3.body?.success) {
    ok(`场景 3：教室仅关联软删 schedule，DELETE 成功`);
  } else {
    fail(`场景 3 失败：status=${r3.status} body=${JSON.stringify(r3.body)}`);
  }

  await browser.close();

  // ========== 清理（兜底） ==========
  prismaExec(`
    await p.schedule.deleteMany({ where: { id: { in: ['${t.activeScheduleId}', '${t.softDeletedScheduleId}'] } } });
    await p.class.deleteMany({ where: { id: '${t.classId}' } });
    await p.classroom.deleteMany({ where: { id: '${t.classroomId}' } });
    await p.courseSku.deleteMany({ where: { courseId: '${t.courseId}' } });
    await p.course.deleteMany({ where: { id: '${t.courseId}' } });
    console.log('CLEANED');
  `);
  note("测试数据清理完成");
})().catch((e) => { console.error(e); process.exit(1); });
