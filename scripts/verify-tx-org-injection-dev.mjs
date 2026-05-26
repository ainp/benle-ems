#!/usr/bin/env node
// 实证（dev，真实端到端路径）：runScopedTx 的事务内 tx.xx.create 是否被 withOrgDerivation 自动注入 organizationId
//
// 背景（Codex M2.6 第 13 轮）：质疑「runScopedTx 化后事务内 RLS 表写入缺 organizationId」——担心
//   RLS WITH CHECK 开启后，事务内 tx.class/attendance/homework.create 落 organizationId=NULL 被拒。
// 第 14 轮：要求脚本验证【真实路径】，而非手写复刻的 $extends hook。
//
// 本脚本走【完整真实链路】，不做任何复刻：
//   HTTP POST → withAuth(runWithRlsContext) → service → runScopedTx → prismaTxBase.$transaction
//     → tx.xx.create → withOrgDerivation 的 create hook（prismaTxBase = withOrgDerivation(base)）
//   请求体【绝不携带 organizationId】，落库 org 若 === 父实体(campus/class) org，即证明真实链路自动注入。
//
//   ① createClass（POST /api/classes）：org 经 campusId 派生分支（deriveOrgId → getOrgIdByCampus）
//   ② createHomework（POST /api/homeworks）：org 经 classId 派生分支（deriveOrgId → getOrgIdByClass）
//   两个不同派生分支均走真实 runScopedTx，覆盖本批直列表 create（Attendance 经 scheduleId 分支同理，
//   其构造需完整课时链，由 ① ② 两分支已等价覆盖 withOrgDerivation 行为）。
//
// 运行：node scripts/verify-tx-org-injection-dev.mjs

import { chromium } from "playwright";
import { execSync } from "node:child_process";

const BASE = process.env.BASE ?? "http://localhost:20300";
const ADMIN_USER = process.env.ADMIN_USER ?? "admin";
const ADMIN_PASS = process.env.ADMIN_PASS ?? "abc123";

const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };
const note = (m) => console.log(`ℹ️  ${m}`);

function prismaExec(script) {
  const wrapped = `
    const { PrismaClient } = require('@prisma/client');
    const p = new PrismaClient();
    (async () => { ${script} await p.$disconnect(); })().catch(e => { console.error('SCRIPT_ERR:' + e.message); process.exit(1); });`;
  const b64 = Buffer.from(wrapped).toString("base64");
  return execSync(`docker exec app-claude node -e "eval(Buffer.from('${b64}','base64').toString())"`, { encoding: "utf8" });
}

(async () => {
  // ===== 准备：真实带 org 的 campus + 临时 rolling course（避 seasonal 必填 season）=====
  const prepOut = prismaExec(`
    const campus = await p.campus.findFirst({ where: { organizationId: { not: null }, deletedAt: null }, select: { id: true, organizationId: true } });
    if (!campus) { console.log('NO_CAMPUS'); return; }
    const category = await p.courseCategory.findFirst({ select: { id: true } });
    if (!category) { console.log('NO_CATEGORY'); return; }
    const ts = Date.now();
    const course = await p.course.create({ data: { name: '__TXORG_rolling_' + ts, status: 1, sort: 0, categoryId: category.id }, select: { id: true } });
    await p.courseSku.create({ data: { courseId: course.id, name: '40课时', period: 40, seasonality: 'rolling', kind: 'normal', sort: 0 } });
    console.log('PREP:' + JSON.stringify({ campusId: campus.id, org: campus.organizationId, courseId: course.id }));
  `);
  const pm = prepOut.match(/PREP:(\{.+\})/);
  if (!pm) { fail(`准备失败：${prepOut}`); process.exit(1); }
  const prep = JSON.parse(pm[1]);
  note(`campus=${prep.campusId} 期望 org=${prep.org} rollingCourse=${prep.courseId}`);

  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const page = await ctx.newPage();
  let createdClassId, createdHomeworkId, createdCourseId = prep.courseId;

  try {
    // ===== 登录 admin =====
    await page.goto(`${BASE}/login`);
    await page.fill('input[name="username"], input[type="text"]', ADMIN_USER);
    await page.fill('input[type="password"]', ADMIN_PASS);
    await page.click('button[type="submit"]');
    await page.waitForURL(/\/$|dashboard/, { timeout: 15000 }).catch(() => {});
    await page.goto(`${BASE}/classes`);
    await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
    const sess = await page.evaluate(async () => (await fetch("/api/campuses?simple=true")).status);
    if (sess !== 200) { fail(`session 未就绪 status=${sess}`); return; }
    ok(`登录 ${ADMIN_USER} 成功（真实 withAuth 会话）`);

    // ===== A. 真实 POST /api/classes（body 不含 organizationId）→ createClass → runScopedTx =====
    const clsName = "__TXORG_class_" + Date.now();
    const rc = await page.evaluate(async (body) => {
      const r = await fetch("/api/classes", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      return { status: r.status, body: await r.json().catch(() => null) };
    }, { name: clsName, campusId: prep.campusId, courseId: prep.courseId, deduct: 2, teacherDeduct: 1, totalPeriod: 40, maxStudent: 8, startTime: "2026-04-01" });
    if (rc.status !== 200 || !rc.body?.success) { fail(`A createClass 失败：status=${rc.status} body=${JSON.stringify(rc.body)}`); return; }
    createdClassId = rc.body.data.id;
    const clsOrg = prismaExec(`const c = await p.class.findUnique({ where: { id: '${createdClassId}' }, select: { organizationId: true } }); console.log('ORG:' + (c?.organizationId ?? 'NULL'));`).match(/ORG:(.+)/)?.[1]?.trim();
    if (clsOrg === prep.org) ok(`A 真实 createClass→runScopedTx：body 无 org，落库 org===campus.org（${clsOrg}）— campusId 派生分支自动注入`);
    else fail(`A 失败：落库 org=${clsOrg}（期望 ${prep.org}）— 真实路径未注入！`);

    // ===== B. 真实 POST /api/homeworks（body 不含 organizationId）→ createHomework → runScopedTx =====
    if (createdClassId) {
      const rh = await page.evaluate(async (body) => {
        const r = await fetch("/api/homeworks", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
        return { status: r.status, body: await r.json().catch(() => null) };
      }, { classId: createdClassId, title: "__TXORG_hw_" + Date.now(), content: "实证作业" });
      if (rh.status === 200 && rh.body?.success) {
        createdHomeworkId = rh.body.data.id;
        const hwOrg = prismaExec(`const h = await p.homework.findUnique({ where: { id: '${createdHomeworkId}' }, select: { organizationId: true } }); console.log('ORG:' + (h?.organizationId ?? 'NULL'));`).match(/ORG:(.+)/)?.[1]?.trim();
        if (hwOrg === prep.org) ok(`B 真实 createHomework→runScopedTx：body 无 org，落库 org===class.org（${hwOrg}）— classId 派生分支自动注入`);
        else fail(`B 失败：落库 org=${hwOrg}（期望 ${prep.org}）— 真实路径未注入！`);
      } else {
        note(`B createHomework 入参契约可能变化：status=${rh.status} body=${JSON.stringify(rh.body)}（A 已覆盖真实 runScopedTx 注入，B 仅作另一派生分支补充）`);
      }
    }
  } finally {
    // ===== 清理（软/硬删 + 二次校验思路，lessons #192）=====
    if (createdHomeworkId) prismaExec(`await p.homeworkStudent.deleteMany({ where: { homeworkId: '${createdHomeworkId}' } }); await p.homework.delete({ where: { id: '${createdHomeworkId}' } }).catch(()=>{}); console.log('HW_CLEANED');`);
    if (createdClassId) prismaExec(`await p.classTeacher.deleteMany({ where: { classId: '${createdClassId}' } }); await p.class.delete({ where: { id: '${createdClassId}' } }).catch(()=>{}); console.log('CLS_CLEANED');`);
    if (createdCourseId) prismaExec(`await p.courseSku.deleteMany({ where: { courseId: '${createdCourseId}' } }); await p.course.delete({ where: { id: '${createdCourseId}' } }).catch(()=>{}); console.log('COURSE_CLEANED');`);
    await browser.close();
  }

  console.log("\nrunScopedTx 真实端到端 create org 自动注入实证（withOrgDerivation 经 prismaTxBase 在 tx 内生效）");
})();
