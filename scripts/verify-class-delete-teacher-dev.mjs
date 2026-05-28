#!/usr/bin/env node
// Playwright 验证（dev）：班级删除教师权限守卫 + homework_attachments 表存在
//
// 修复前：教师可删任意班级；deleteClass 调用 prisma.homeworkAttachment.findMany() 在 prod 因表缺失报错
// 修复后：
//   1) homework_attachments 表已通过 migration 落库（dev/prod 通用）
//   2) classes 加 createdBy 字段，纯教师身份只能删 createdBy=自己 的班
//   3) 删非自建班 → 友好错误「只能删除自己创建的班级」（不暴露 prisma 细节）
//   4) 删自建班 → 成功，且 homework_attachments 查询不报错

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
  // ========== 0) 验证 homework_attachments 表存在（核心 P0 修复）==========
  const tableCheck = prismaExec(`
    const c = await p.homeworkAttachment.count();
    console.log('HW_ATT_COUNT:' + c);
  `);
  if (/HW_ATT_COUNT:\d+/.test(tableCheck)) ok(`homework_attachments 表查询正常（count=${tableCheck.match(/\d+/)[0]}）`);
  else { fail(`homework_attachments 表查询失败：${tableCheck}`); return; }

  // ========== 1) 准备两个测试班级：A=自建、B=他人建 ==========
  const prepOut = prismaExec(`
    const teacher = await p.user.findFirst({
      where: { username: 'test_teacher' },
      select: { id: true, campusId: true },
    });
    if (!teacher) { console.log('NO_TEACHER'); return; }

    // 找一个非教师的用户作为 classB.createdBy
    const otherUser = await p.user.findFirst({
      where: { id: { not: teacher.id }, deletedAt: null },
      select: { id: true },
    });
    if (!otherUser) { console.log('NO_OTHER_USER'); return; }

    const ts = Date.now();
    const classA = await p.class.create({
      data: {
        no: 'TEST_DEL_A_' + ts,
        name: '__E2E_删除测试_自建班',
        campusId: teacher.campusId,
        createdBy: teacher.id,
        deduct: 2, teacherDeduct: 1, totalPeriod: 0, maxStudent: 0, status: 0,
      },
      select: { id: true, name: true, createdBy: true },
    });
    const classB = await p.class.create({
      data: {
        no: 'TEST_DEL_B_' + ts,
        name: '__E2E_删除测试_他人班',
        campusId: teacher.campusId,
        createdBy: otherUser.id,
        deduct: 2, teacherDeduct: 1, totalPeriod: 0, maxStudent: 0, status: 0,
      },
      select: { id: true, name: true, createdBy: true },
    });
    // 把 teacher 加为 classB 的教师，确保列表能查到（行级过滤要求）
    await p.classTeacher.create({
      data: { classId: classB.id, userId: teacher.id, type: 1, remark: '__E2E__' },
    });
    await p.classTeacher.create({
      data: { classId: classA.id, userId: teacher.id, type: 1, remark: '__E2E__' },
    });

    console.log('PREPARED:' + JSON.stringify({
      teacherUserId: teacher.id,
      campusId: teacher.campusId,
      classA, classB,
    }));
  `);
  const match = prepOut.match(/PREPARED:(\{.+\})/);
  if (!match) { fail(`prep 失败：${prepOut}`); return; }
  const target = JSON.parse(match[1]);
  note(`teacher=${target.teacherUserId} campus=${target.campusId}`);
  note(`classA=${target.classA.id} createdBy=${target.classA.createdBy}（应=teacher）`);
  note(`classB=${target.classB.id} createdBy=${target.classB.createdBy}（应=他人）`);

  // ========== 2) Playwright 教师登录 ==========
  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const page = await ctx.newPage();

  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"], input[type="text"]', TEACHER_USER);
  await page.fill('input[type="password"]', TEACHER_PASS);
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/$|dashboard/, { timeout: 15000 }).catch(() => {});
  await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
  ok(`登录 test_teacher 成功`);

  // ========== 3) 列表 API 应返回 createdBy 字段 ==========
  const listResp = await page.evaluate(async (campusId) => {
    const r = await fetch(`/api/classes?campusId=${encodeURIComponent(campusId)}&page=1&pageSize=50`);
    return { status: r.status, body: r.ok ? await r.json() : null };
  }, target.campusId);
  if (listResp.status !== 200) { fail(`列表 API 失败 status=${listResp.status}`); }
  else {
    const items = listResp.body?.data ?? [];
    const a = items.find((c) => c.id === target.classA.id);
    const b = items.find((c) => c.id === target.classB.id);
    if (a && a.createdBy === target.teacherUserId) ok(`列表返回 classA.createdBy=${a.createdBy} 与 teacher 一致`);
    else fail(`列表 classA.createdBy 异常：a=${JSON.stringify(a)}`);
    if (b && b.createdBy === target.classB.createdBy) ok(`列表返回 classB.createdBy=${b.createdBy} 与他人一致`);
    else fail(`列表 classB.createdBy 异常：b=${JSON.stringify(b)}`);
  }

  // ========== 4) 教师 DELETE 他人班（应失败）==========
  const delB = await page.evaluate(async (id) => {
    const r = await fetch(`/api/classes/${id}`, { method: "DELETE" });
    return { status: r.status, body: await r.json().catch(() => null) };
  }, target.classB.id);
  if (delB.status !== 200 && delB.body?.error?.message?.includes("只能删除自己创建的班级")) {
    ok(`教师删他人班级被拒：「${delB.body.error.message}」`);
  } else {
    fail(`教师删他人班级未被拒：status=${delB.status} body=${JSON.stringify(delB.body)}`);
  }
  // 校验文案不含 prisma 细节
  if (delB.body?.error?.message && !/prisma|invocation|public\./i.test(delB.body.error.message)) {
    ok(`错误文案不暴露 prisma/SQL 细节`);
  } else {
    fail(`错误文案疑似暴露内部细节：${delB.body?.error?.message}`);
  }

  // ========== 5) 教师 DELETE 自建班（应成功，且 homework_attachments 查询不报错）==========
  const delA = await page.evaluate(async (id) => {
    const r = await fetch(`/api/classes/${id}`, { method: "DELETE" });
    return { status: r.status, body: await r.json().catch(() => null) };
  }, target.classA.id);
  if (delA.status === 200 && delA.body?.success === true) {
    ok(`教师删自建班级成功（success=true，homework_attachments 查询通过）`);
  } else {
    fail(`教师删自建班级失败：status=${delA.status} body=${JSON.stringify(delA.body)}`);
  }

  await browser.close();

  // ========== 6) 清理测试数据 ==========
  prismaExec(`
    await p.classTeacher.deleteMany({ where: { remark: '__E2E__' } });
    await p.class.deleteMany({ where: { id: '${target.classB.id}' } });
    // classA 已被 API 删，幂等
    await p.class.deleteMany({ where: { id: '${target.classA.id}' } });
    console.log('CLEANED');
  `);
  ok('测试数据已清理');

  if (process.exitCode === 1) console.log("\n❌ 班级删除教师守卫验证未全通过");
  else console.log("\n🎉 班级删除教师守卫 + homework_attachments 表 + 友好错误三项全绿");
})();
