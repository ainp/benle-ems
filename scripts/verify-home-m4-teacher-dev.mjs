#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// Playwright 验证（dev）：首页 M4 teacher collector 真实数据接入
//
// 验证项：
//   1) test_teacher 登录后 /api/home/summary?role=teacher 返回真实数据
//   2) DB 直查 Schedule + HomeworkStudent + Attendance 与 API 一致
//   3) admin 全公司视角数字 ≥ test_teacher 个人
//   4) 页面渲染 TodaySchedule + KPI + 预警列表

import { chromium } from "playwright";
import { execSync } from "node:child_process";

const BASE = process.env.BASE ?? "http://localhost:20300";
const ADMIN_USER = process.env.ADMIN_USER ?? "admin";
const ADMIN_PASS = adminPass();
const TEACHER_USER = process.env.TEACHER_USER ?? "test_teacher";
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

async function login(page, user, pass) {
  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"], input[type="text"]', user);
  await page.fill('input[type="password"]', pass);
  await page.click('button[type="submit"]');
  await page.waitForURL((url) => !url.toString().includes("/login"), { timeout: 15000 }).catch(() => {});
  await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
}

(async () => {
  note(`BASE=${BASE}`);

  // ====== DB 直查（按教师范围口径） ======
  const dbOut = prismaExec(`
    const teacher = await p.user.findFirst({ where: { username: '${TEACHER_USER}' }, select: { id: true } });
    if (!teacher) { console.log('DB:' + JSON.stringify({ error: 'NO_TEACHER' })); return; }
    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const todayEnd = new Date(todayStart); todayEnd.setDate(todayEnd.getDate() + 1);
    const monthStart = new Date(todayStart); monthStart.setDate(1);
    const weekStart = new Date(todayStart);
    const dow = weekStart.getDay() || 7;
    weekStart.setDate(weekStart.getDate() - (dow - 1));
    const weekEnd = new Date(weekStart); weekEnd.setDate(weekEnd.getDate() + 7);

    const scheduleFilter = { OR: [{ teacherId: teacher.id }, { class: { teachers: { some: { userId: teacher.id } } } }] };
    const homeworkClassFilter = { class: { teachers: { some: { userId: teacher.id } } } };

    const [todayCount, weekCount, hwPending, monthFinished, weekAbsent, weekAttCount, weekPresentCount] = await Promise.all([
      p.schedule.count({ where: { scheduleDate: { gte: todayStart, lt: todayEnd }, ...scheduleFilter } }),
      p.schedule.count({ where: { scheduleDate: { gte: weekStart, lt: weekEnd }, ...scheduleFilter } }),
      p.homeworkStudent.count({ where: { status: 1, homework: homeworkClassFilter } }),
      p.schedule.aggregate({
        where: { status: 1, scheduleDate: { gte: monthStart, lt: todayEnd }, ...scheduleFilter },
        _sum: { deduct: true }, _count: true,
      }),
      p.attendance.count({ where: { status: 4, schedule: { ...scheduleFilter, scheduleDate: { gte: weekStart, lt: weekEnd } } } }),
      p.attendance.count({ where: { schedule: { ...scheduleFilter, scheduleDate: { gte: weekStart, lt: weekEnd } } } }),
      p.attendance.count({ where: { status: { in: [1, 2] }, schedule: { ...scheduleFilter, scheduleDate: { gte: weekStart, lt: weekEnd } } } }),
    ]);

    console.log('DB:' + JSON.stringify({
      teacherId: teacher.id,
      todayCount, weekCount, hwPending,
      monthPeriods: monthFinished._sum.deduct ?? 0,
      monthFinishedCount: monthFinished._count,
      weekAbsent,
      weekAttTotal: weekAttCount,
      weekAttPresent: weekPresentCount,
      attendanceRate: weekAttCount > 0 ? Math.round((weekPresentCount / weekAttCount) * 1000) / 10 : 0,
    }));
  `);
  const match = dbOut.match(/DB:(\{.+\})/);
  if (!match) { fail(`DB 直查失败：${dbOut}`); return; }
  const db = JSON.parse(match[1]);
  if (db.error) { fail(`DB 准备失败：${db.error}`); return; }
  note(`DB test_teacher: today=${db.todayCount}节 week=${db.weekCount}节 hwPending=${db.hwPending} monthPeriods=${db.monthPeriods}课时 weekAbsent=${db.weekAbsent} 到课率=${db.attendanceRate}%`);

  const browser = await chromium.launch({ headless: true });
  try {
    // ====== 1) test_teacher 登录拉 API ======
    const ctx1 = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
    const page1 = await ctx1.newPage();
    await login(page1, TEACHER_USER, TEACHER_PASS);
    const r1 = await page1.evaluate(async () => {
      const r = await fetch(`/api/home/summary?role=teacher`);
      return { status: r.status, body: await r.json().catch(() => null) };
    });
    if (r1.status !== 200 || !r1.body?.success) {
      fail(`test_teacher API 异常：${JSON.stringify(r1).slice(0, 300)}`);
      await ctx1.close();
      await browser.close();
      return;
    }
    const apiT = r1.body.data.data;
    note(`API test_teacher: todaySchedule=${apiT.todaySchedule.length}节 hwPending=${apiT.todos.find(t => t.key === 'homework-pending')?.count} weekAbsent=${apiT.todos.find(t => t.key === 'leave-pending')?.count}`);
    note(`API test_teacher kpis=${JSON.stringify(apiT.kpis.map(k => `${k.label}:${k.value}`))}`);

    // ====== 断言 ======
    if (apiT.todaySchedule.length === db.todayCount) ok(`今日课表 ${db.todayCount} 节与 DB 一致`);
    else fail(`今日课表 API=${apiT.todaySchedule.length} ≠ DB=${db.todayCount}`);

    if (apiT.weeklySchedule.length === Math.min(db.weekCount, 10)) ok(`本周课表 ${apiT.weeklySchedule.length}/${db.weekCount} 节（API 上限 10）`);
    else fail(`本周课表 API=${apiT.weeklySchedule.length} ≠ min(DB=${db.weekCount}, 10)`);

    const hwApi = apiT.todos.find(t => t.key === "homework-pending")?.count;
    if (hwApi === db.hwPending) ok(`未批作业 ${db.hwPending} 与 DB 一致`);
    else fail(`未批作业 API=${hwApi} ≠ DB=${db.hwPending}`);

    const absentApi = apiT.todos.find(t => t.key === "leave-pending")?.count;
    if (absentApi === Math.min(db.weekAbsent, 5)) ok(`学员缺勤（本周）${absentApi}（DB=${db.weekAbsent}，列表 take 5）`);
    else fail(`缺勤 API=${absentApi} ≠ min(DB=${db.weekAbsent}, 5)`);

    const periodsKpi = apiT.kpis.find(k => k.label === "本月已上课时");
    if (periodsKpi?.value === db.monthPeriods) ok(`本月已上课时 ${db.monthPeriods} 与 DB 一致`);
    else fail(`本月已上课时 API=${periodsKpi?.value} ≠ DB=${db.monthPeriods}`);

    const rateKpi = apiT.kpis.find(k => k.label === "本周到课率");
    if (rateKpi?.value === `${db.attendanceRate}%`) ok(`本周到课率 ${db.attendanceRate}% 与 DB 一致`);
    else fail(`本周到课率 API=${rateKpi?.value} ≠ DB=${db.attendanceRate}%`);

    await ctx1.close();

    // ====== 2) admin 切到 teacher 视角看全公司 ======
    const ctx2 = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
    const page2 = await ctx2.newPage();
    await login(page2, ADMIN_USER, ADMIN_PASS);
    const r2 = await page2.evaluate(async () => {
      const r = await fetch(`/api/home/summary?role=teacher`);
      return { status: r.status, body: await r.json().catch(() => null) };
    });
    const apiA = r2.body?.data?.data;
    if (r2.status === 200 && apiA) {
      note(`API admin->teacher: today=${apiA.todaySchedule.length}节 hwPending=${apiA.todos.find(t => t.key === 'homework-pending')?.count}`);
      const adminHw = apiA.todos.find(t => t.key === "homework-pending")?.count ?? 0;
      if (adminHw >= db.hwPending) ok(`admin 视角全公司未批作业 ${adminHw} ≥ test_teacher 个人 ${db.hwPending}（行级过滤生效）`);
      else fail(`admin 全公司视角应 ≥ 个人：admin=${adminHw} teacher=${db.hwPending}`);
    } else {
      fail(`admin teacher 视角 API 异常`);
    }
    await ctx2.close();

    // ====== 3) test_teacher 页面渲染 ======
    const ctx3 = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
    const page3 = await ctx3.newPage();
    await login(page3, TEACHER_USER, TEACHER_PASS);
    await page3.goto(`${BASE}/home/teacher`);
    await page3.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
    const today = await page3.locator('text="今日课表"').count();
    const rate = await page3.locator('text="本周到课率"').count();
    const absent = await page3.locator('text="缺勤预警（本周）"').count();
    if (today > 0 && rate > 0 && absent > 0) {
      ok(`/home/teacher 渲染 今日课表 + 到课率 + 缺勤预警`);
    } else {
      fail(`/home/teacher 渲染异常 today=${today} rate=${rate} absent=${absent}`);
    }
    await ctx3.close();

    console.log("\n===== 总结 =====");
    if (process.exitCode) console.log("❌ 部分验证失败"); else console.log("✅ 所有 M4 teacher 验证通过");
  } finally {
    await browser.close();
  }
})();
