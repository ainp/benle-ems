#!/usr/bin/env node
// Playwright 验证（dev）：教师学生列表行级过滤从「attendances.some」改为「classStudents.some」
//
// 修复前：教师只能看到自己已点过名的学生（attendances.some + class.teachers）
// 修复后：教师能看到自己任教班级里所有在读学生（classStudents.some + class.teachers）
// 关键断言：构造一个"刚入班、还没点名"的学生 → 修复后应在教师列表里出现

import { chromium } from "playwright";
import { execSync } from "node:child_process";

const BASE = process.env.BASE ?? "http://localhost:20300";
const TEACHER_USER = "test_teacher";
const TEACHER_PASS = process.env.TEACHER_PASS ?? "abc123";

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
  // ========== Prisma prep ==========
  // 1) 找 test_teacher userId + 任教班级 + 校区
  // 2) 若教师当前没任教班级，找一个该校区任意已存在的班级把 teacher 关联进去（创建 ClassTeacher）
  // 3) 找一个该校区已存在的、不在该班级的学生，加 ClassStudent(status=1)；不加 Attendance
  // 4) 记录 teacher.id / class.id / student.id / 旧查询结果数（attendances 链） / 新查询应有结果数
  const prepOut = prismaExec(`
    const teacher = await p.user.findFirst({
      where: { username: 'test_teacher' },
      select: { id: true, campusId: true },
    });
    if (!teacher) { console.log('NO_TEACHER'); return; }

    // 找/建任教班级
    let cls = await p.class.findFirst({
      where: {
        campusId: teacher.campusId,
        teachers: { some: { userId: teacher.id } },
      },
      select: { id: true, name: true },
    });
    let attachedClass = false;
    if (!cls) {
      cls = await p.class.findFirst({
        where: { campusId: teacher.campusId },
        select: { id: true, name: true },
      });
      if (!cls) { console.log('NO_CLASS_IN_CAMPUS'); return; }
      await p.classTeacher.create({
        data: { classId: cls.id, userId: teacher.id, type: 1, remark: '__E2E_teacher_students__' },
      });
      attachedClass = true;
    }

    // 找一个该校区的学生（不在班级里、未删）
    const candidates = await p.student.findMany({
      where: {
        campusId: teacher.campusId,
        deletedAt: null,
        classStudents: { none: { classId: cls.id } },
      },
      select: { id: true, name: true },
      take: 10,
    });
    if (!candidates.length) { console.log('NO_CANDIDATE_STUDENT'); return; }
    const student = candidates[0];

    // 关联学生到班级，不写考勤
    await p.classStudent.create({
      data: { classId: cls.id, studentId: student.id, status: 1 },
    });

    // 旧逻辑应得：attendances.some + class.teachers
    const oldCount = await p.student.count({
      where: {
        campusId: teacher.campusId,
        deletedAt: null,
        attendances: {
          some: { schedule: { class: { teachers: { some: { userId: teacher.id } } } } },
        },
      },
    });
    // 新逻辑应得：classStudents.some(status=1) + class.teachers
    const newCount = await p.student.count({
      where: {
        campusId: teacher.campusId,
        deletedAt: null,
        classStudents: {
          some: { status: 1, class: { teachers: { some: { userId: teacher.id } } } },
        },
      },
    });

    console.log('PREPARED:' + JSON.stringify({
      teacherUserId: teacher.id,
      campusId: teacher.campusId,
      classId: cls.id,
      className: cls.name,
      studentId: student.id,
      studentName: student.name,
      attachedClass,
      oldCount,
      newCount,
    }));
  `);
  const match = prepOut.match(/PREPARED:(\{.+\})/);
  if (!match) { fail(`prep 失败：${prepOut}`); return; }
  const target = JSON.parse(match[1]);
  note(`teacher=${target.teacherUserId} campus=${target.campusId} class=${target.className}`);
  note(`新加入班学生：${target.studentName} (${target.studentId}) [attachedClass=${target.attachedClass}]`);
  note(`旧过滤逻辑结果数: ${target.oldCount} | 新过滤逻辑结果数: ${target.newCount}`);
  if (target.newCount <= target.oldCount) {
    note('⚠️  新计数应严格大于旧（因为我们加了一个无考勤的学生）；若相等可能是已有重复数据，看 API 断言');
  }

  // ========== Playwright 验证 API 真实输出 ==========
  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const page = await ctx.newPage();

  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"], input[type="text"]', TEACHER_USER);
  await page.fill('input[type="password"]', TEACHER_PASS);
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/$|dashboard/, { timeout: 15000 }).catch(() => {});
  await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});

  const sessionCheck = await page.evaluate(async (campusId) => {
    const r = await fetch(`/api/students?campusId=${encodeURIComponent(campusId)}&page=1&pageSize=100`);
    return { status: r.status, body: r.ok ? await r.json() : null };
  }, target.campusId);
  if (sessionCheck.status !== 200) {
    fail(`API 调用失败 status=${sessionCheck.status}`);
    await browser.close();
    return;
  }
  ok(`登录 test_teacher（session ok）`);

  const total = sessionCheck.body?.meta?.total ?? sessionCheck.body?.data?.length ?? 0;
  const ids = (sessionCheck.body?.data ?? []).map((s) => s.id);
  note(`/api/students total=${total}（教师视角斗门珠峰=${target.campusId} 班=${target.className}）`);

  if (total >= target.newCount) ok(`API 返回数 ${total} >= 新逻辑应有数 ${target.newCount}`);
  else fail(`API 返回数 ${total} < 新逻辑应有数 ${target.newCount}（行级过滤可能未生效，需 restart）`);

  if (ids.includes(target.studentId)) ok(`新加入班学生 ${target.studentName} 出现在教师视角列表里（修复前不会出现）`);
  else fail(`新加入班学生 ${target.studentName} 未出现在列表（行级过滤未生效）`);

  // ========== 课时账户 API 同样断言（学生课时也应可见，即使无考勤）==========
  const chCheck = await page.evaluate(async (campusId) => {
    const r = await fetch(`/api/class-hours?campusId=${encodeURIComponent(campusId)}&page=1&pageSize=100`);
    return { status: r.status, body: r.ok ? await r.json() : null };
  }, target.campusId);
  if (chCheck.status === 200) {
    const chIds = new Set((chCheck.body?.data ?? []).map((c) => c.student?.id).filter(Boolean));
    if (chIds.has(target.studentId)) ok(`课时账户列表也包含该学生（class-hour-query 修复生效）`);
    else note(`课时账户列表暂未包含该学生（可能该学生未购买课程；非阻断）`);
  } else {
    note(`课时账户 API status=${chCheck.status}（非阻断）`);
  }

  await browser.close();

  // ========== 清理 ==========
  prismaExec(`
    await p.classStudent.deleteMany({
      where: { classId: '${target.classId}', studentId: '${target.studentId}' },
    });
    ${target.attachedClass ? `
    await p.classTeacher.deleteMany({
      where: { classId: '${target.classId}', userId: '${target.teacherUserId}', remark: '__E2E_teacher_students__' },
    });` : ''}
    console.log('CLEANED');
  `);
  ok('测试数据已清理');

  if (process.exitCode === 1) console.log("\n❌ 教师学生列表验证未全通过");
  else console.log("\n🎉 教师学生列表 + 课时账户行级过滤验证通过");
})();
