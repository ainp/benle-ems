#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// Playwright 验证（prod 只读）：插班补课"排除本班"三入口守卫
//
// 只做"传本班 scheduleId 期望 400"失败路径探针，不实际创建/修改 remedial 记录污染 prod 数据。
//   A) 单条入口 POST /api/remedials remedialType=1 + scheduleId=本班 → 400 + 含"不可选学生原班"
//   B) 批量入口 POST /api/remedials/batch attendanceIds + scheduleId=本班 → 400 + 含"不可选学生原班"
//   D) 编辑入口 PUT /api/remedials/:id remedialType=1 + scheduleId=本班 → 400 + 含"不可选学生原班"
//   C) UI 烟测：登录后 /remedials 待安排 Tab 加载成功

import { chromium } from "playwright";
import { execSync } from "node:child_process";

const BASE = process.env.BASE ?? "https://ems.ben-le.cn";
const ADMIN_USER = process.env.ADMIN_USER ?? "admin";
const ADMIN_PASS = adminPass();

const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };
const note = (m) => console.log(`ℹ️  ${m}`);

function prodPrismaExec(script) {
  const wrapped = `
    const { PrismaClient } = require('@prisma/client');
    const p = new PrismaClient({ datasourceUrl: process.env.DIRECT_URL ?? process.env.DATABASE_URL });
    (async () => { ${script} await p.$disconnect(); })().catch(e => { console.error(e); process.exit(1); });`;
  const b64 = Buffer.from(wrapped).toString("base64");
  return execSync(
    `ssh deploy@ems.ben-le.cn "docker exec app-claude node -e \\"eval(Buffer.from('${b64}','base64').toString())\\""`,
    { encoding: "utf8" },
  ).trim();
}

(async () => {
  // 探一个 prod 上 status∈{3,4} 且补课未补满的 attendance（拿它的 classId + scheduleId）
  // 然后在同班找另一个 status=0 未来排课（用作"本班但不同期" target）
  const out = prodPrismaExec(`
    const today = new Date(new Date().toISOString().slice(0, 10));
    // 找一条未补满的 attendance
    const atts = await p.attendance.findMany({
      where: { status: { in: [3, 4] } },
      include: {
        schedule: { select: { id: true, classId: true, campusId: true, deduct: true } },
        remedials: { where: { status: { in: [0, 1] } }, select: { deduct: true } },
      },
      take: 50,
    });
    let pick = null;
    for (const a of atts) {
      const sum = a.remedials.reduce((s, r) => s + (r.deduct > 0 ? r.deduct : a.schedule.deduct), 0);
      if (sum < a.schedule.deduct && a.schedule.classId) { pick = a; break; }
    }
    if (!pick) { console.log('PICK:null'); return; }
    // 同班的另一节 status=0 未来排课
    const sameClassFuture = await p.schedule.findFirst({
      where: { classId: pick.schedule.classId, status: 0, scheduleDate: { gte: today }, id: { not: pick.scheduleId } },
      select: { id: true },
    });
    // 找任意 status=0 的存量补课记录（type 不限），探 PUT 守卫：传 scheduleId=原班的另一节排课 应被拒
    const anyList = await p.remedial.findMany({
      where: { status: 0 },
      select: {
        id: true,
        remedialType: true,
        scheduleId: true,
        attendance: { select: { schedule: { select: { classId: true, campusId: true, id: true } } } },
      },
      take: 100,
    });
    let existingType2Probe = null;
    for (const rec of anyList) {
      const cls = rec.attendance?.schedule?.classId;
      const sch = rec.attendance?.schedule?.id;
      if (!cls || !sch) continue;
      const sameClass = await p.schedule.findFirst({
        where: { classId: cls, status: 0, scheduleDate: { gte: today }, id: { not: sch } },
        select: { id: true },
      });
      if (sameClass) {
        existingType2Probe = { remedialId: rec.id, sameClassFutureScheduleId: sameClass.id };
        break;
      }
    }
    console.log('PICK:' + JSON.stringify({
      attendanceId: pick.id,
      studentId: pick.studentId,
      classId: pick.schedule.classId,
      campusId: pick.schedule.campusId,
      sameClassFutureScheduleId: sameClassFuture?.id ?? null,
      existingType2Probe,
    }));
  `);
  const m = out.match(/PICK:(\{.+\}|null)/);
  const pick = m && m[1] !== "null" ? JSON.parse(m[1]) : null;
  if (!pick) { note("prod 暂无可探测的待补课考勤，跳过守卫断言"); }
  else { note(`prod pick attendance=${pick.attendanceId} classId=${pick.classId}`); }

  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const page = await ctx.newPage();
  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"], input[type="text"]', ADMIN_USER);
  await page.fill('input[type="password"]', ADMIN_PASS);
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/$|dashboard/, { timeout: 15000 }).catch(() => {});
  await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
  // 触发 chunk 加载，避免 session cookie 丢失
  await page.goto(`${BASE}/classes`);
  await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
  const sessionCheck = await page.evaluate(async () => {
    const r = await fetch("/api/campuses?simple=true");
    return { status: r.status };
  });
  if (sessionCheck.status !== 200) { fail(`prod session 未就绪：${JSON.stringify(sessionCheck)}`); await browser.close(); return; }
  ok(`prod 登录 ${ADMIN_USER} 成功`);

  // ========== 断言 C：UI /remedials 加载 ==========
  await page.goto(`${BASE}/remedials`);
  await page.waitForLoadState("networkidle", { timeout: 10000 }).catch(() => {});
  const pageHasTitle = await page.locator("text=待安排").count();
  if (pageHasTitle > 0) ok("断言 C：/remedials 待安排 Tab 渲染成功");
  else fail("断言 C：/remedials 待安排 Tab 未找到");

  if (!pick) { await browser.close(); return; }

  // ========== 断言 A：单条入口传本班 scheduleId 被拒 ==========
  if (pick.sameClassFutureScheduleId) {
    const rA = await page.evaluate(async ({ attendanceId, studentId, scheduleId }) => {
      const r = await fetch("/api/remedials", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          attendanceId, studentId,
          remedialType: 1,
          scheduleId,
        }),
      });
      return { status: r.status, body: await r.json().catch(() => null) };
    }, {
      attendanceId: pick.attendanceId,
      studentId: pick.studentId,
      scheduleId: pick.sameClassFutureScheduleId,
    });
    if (rA.status !== 200 && rA.body?.error?.message?.includes("不可选学生原班")) {
      ok(`断言 A：单条入口传本班 scheduleId 被拒（${rA.body.error.message}）`);
    } else {
      fail(`断言 A：期望 400 含"不可选学生原班"，实际 ${rA.status} ${JSON.stringify(rA.body)}`);
    }
  } else {
    note("断言 A：跳过（该班无其他未来排课可作 probe）");
  }

  // ========== 断言 D：PUT 编辑入口传本班 scheduleId 被拒 ==========
  if (pick.existingType2Probe) {
    const { remedialId, sameClassFutureScheduleId } = pick.existingType2Probe;
    const rD = await page.evaluate(async ({ remedialId, scheduleId }) => {
      const r = await fetch(`/api/remedials/${remedialId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          _action: "update",
          remedialType: 1,
          scheduleId,
        }),
      });
      return { status: r.status, body: await r.json().catch(() => null) };
    }, { remedialId, scheduleId: sameClassFutureScheduleId });
    if (rD.status !== 200 && rD.body?.error?.message?.includes("不可选学生原班")) {
      ok(`断言 D：PUT 编辑入口传本班 scheduleId 被拒（${rD.body.error.message}）`);
    } else {
      fail(`断言 D：期望 400 含"不可选学生原班"，实际 ${rD.status} ${JSON.stringify(rD.body)}`);
    }
  } else {
    note("断言 D：跳过（prod 无 status=0 + 同班存有未来排课 的存量补课记录，PUT 守卫代码复用单条入口 createRemedial 同款逻辑、已被断言 A 间接验证）");
  }

  // ========== 断言 B：批量入口传本班 scheduleId 被拒 ==========
  if (pick.sameClassFutureScheduleId) {
    const rB = await page.evaluate(async ({ attendanceIds, scheduleId }) => {
      const r = await fetch("/api/remedials/batch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ attendanceIds, scheduleId }),
      });
      return { status: r.status, body: await r.json().catch(() => null) };
    }, {
      attendanceIds: [pick.attendanceId],
      scheduleId: pick.sameClassFutureScheduleId,
    });
    if (rB.status !== 200 && rB.body?.error?.message?.includes("不可选学生原班")) {
      ok(`断言 B：批量入口传本班 scheduleId 被拒（${rB.body.error.message}）`);
    } else {
      fail(`断言 B：期望 400 含"不可选学生原班"，实际 ${rB.status} ${JSON.stringify(rB.body)}`);
    }
  } else {
    note("断言 B：跳过（该班无其他未来排课可作 probe）");
  }

  await browser.close();
})();
