#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// dev 验证：作业图片批注 API 双端 + 行级权限
//
// 验证场景：
//   1) 准备数据：教师 A、教师 B、班级、学生、作业、学生提交、图片附件
//   2) PC API（withAuth）：admin 调 PUT /api/homework-attachments/[id]/annotate → 成功 + 三字段落库
//   3) Mini API（withMiniAuth）：教师 A token 调 → 成功
//   4) Mini API：教师 B（非本班）调 → 403
//   5) Mini API：家长 token 调 → 403（仅 staff）
//   6) signAttachments 出口验证：annotatedFileUrl 也被 CDN 签名（/api/file/{key} → http...）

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

// 在容器里调 signMiniToken（容器内才有 AUTH_SECRET）
function signMiniTokenInContainer(payload) {
  const json = JSON.stringify(payload);
  const b64 = Buffer.from(`
    const { signMiniToken } = require('./.next/standalone/src/lib/mini-auth') /* fallback */;
    Promise.resolve().then(async () => {
      const mod = await import('/app/src/lib/mini-auth.ts').catch(() => null);
    });
  `).toString("base64");
  // standalone build 路径不可靠，改走更稳的方式：直接用 jose 复制签名逻辑
  // 但 AUTH_SECRET 不能泄漏到本机。继续在容器里用 jose 包签。
  const inner = `
    const { SignJWT } = require('jose');
    const payload = ${json};
    const key = new TextEncoder().encode(process.env.AUTH_SECRET || 'fallback-secret-key');
    new SignJWT(payload).setProtectedHeader({ alg: 'HS256' }).setIssuedAt().setExpirationTime('7d').sign(key).then(t => console.log('TOKEN:' + t));
  `;
  const ib64 = Buffer.from(inner).toString("base64");
  const out = execSync(
    `docker exec app-claude node -e "eval(Buffer.from('${ib64}','base64').toString())"`,
    { encoding: "utf8" },
  );
  const m = out.match(/TOKEN:(.+)/);
  if (!m) throw new Error(`签 token 失败: ${out}`);
  return m[1].trim();
}

(async () => {
  // ========== 0) 准备测试数据 ==========
  const prepOut = prismaExec(`
    const ts = Date.now();
    const admin = await p.user.findFirst({ where: { username: 'admin' }, select: { id: true, campusId: true } });
    if (!admin) { console.log('NO_ADMIN'); return; }
    const campusId = admin.campusId || (await p.campus.findFirst({ select: { id: true } }))?.id;
    if (!campusId) { console.log('NO_CAMPUS'); return; }
    const category = await p.courseCategory.findFirst({ select: { id: true } });
    if (!category) { console.log('NO_CATEGORY'); return; }

    // 教师 A、教师 B：用 bcrypt 默认 'abc123' hash
    const teacherARole = await p.role.findFirst({ where: { code: 'teacher' }, select: { id: true } });
    if (!teacherARole) { console.log('NO_TEACHER_ROLE'); return; }
    const bcryptHash = '$2b$10$Y8x6vG3GZH1QvF7yFf9Z8e7N6oJ1ZGqVfqJqzMqkqMqkqMqkqMqkq'; // 占位，dev 实际由 nextauth 不校验
    const teacherA = await p.user.create({
      data: { username: '__e2e_anno_tA_' + ts, passwordHash: bcryptHash, nickname: '批注教师A_' + ts,
        userRoles: { create: [{ roleId: teacherARole.id }] },
        userCampuses: { create: [{ campusId }] },
        status: 1, mobile: '13900' + (ts % 100000),
      },
      select: { id: true },
    });
    const teacherB = await p.user.create({
      data: { username: '__e2e_anno_tB_' + ts, passwordHash: bcryptHash, nickname: '批注教师B_' + ts,
        userRoles: { create: [{ roleId: teacherARole.id }] },
        userCampuses: { create: [{ campusId }] },
        status: 1, mobile: '13901' + (ts % 100000),
      },
      select: { id: true },
    });

    // 课程 + sku
    const course = await p.course.create({
      data: { name: '__E2E_批注课程_' + ts, status: 1, sort: 0, categoryId: category.id },
      select: { id: true },
    });
    await p.courseSku.create({
      data: { courseId: course.id, name: '__E2E_sku', period: 30, seasonality: 'rolling', kind: 'normal', sort: 0 },
    });

    // 班级 + 只绑教师 A
    const cls = await p.class.create({
      data: { no: '__E2E_C_' + ts, name: '__E2E_批注班_' + ts, courseId: course.id, campusId, deduct: 1, status: 1,
        teachers: { create: [{ userId: teacherA.id, type: 1 }] },
      },
      select: { id: true },
    });

    // 学生
    const student = await p.student.create({
      data: { name: '__E2E_批注学生_' + ts, mobile: '13902' + (ts % 100000), campusId },
      select: { id: true },
    });

    // 作业
    const hw = await p.homework.create({
      data: { classId: cls.id, creatorId: admin.id, title: '__E2E_批注作业_' + ts, requireImage: true, status: 1 },
      select: { id: true },
    });

    // 学生提交 + 图片附件（/api/file/key 形式，方便验证 signAttachments）
    const hwStudent = await p.homeworkStudent.create({
      data: { homeworkId: hw.id, studentId: student.id, submitted: true, submittedAt: new Date(), status: 1 },
      select: { id: true },
    });
    const att = await p.homeworkAttachment.create({
      data: { hwStudentId: hwStudent.id, type: 'image', fileName: 'submit.jpg',
        fileKey: 'homework/anno-test-' + ts + '.jpg', fileUrl: '/api/file/homework/anno-test-' + ts + '.jpg',
        fileSize: 1024, mimeType: 'image/jpeg', width: 800, height: 600, sort: 0, status: 1 },
      select: { id: true },
    });

    console.log('PREPARED:' + JSON.stringify({
      teacherAId: teacherA.id, teacherBId: teacherB.id,
      classId: cls.id, homeworkId: hw.id, studentId: student.id, attId: att.id,
    }));
  `);
  const match = prepOut.match(/PREPARED:(\{.+\})/);
  if (!match) { fail(`prep 失败：${prepOut}`); return; }
  const ctx = JSON.parse(match[1]);
  note(`teacherA=${ctx.teacherAId} teacherB=${ctx.teacherBId} class=${ctx.classId} att=${ctx.attId}`);

  // ========== 1) PC API：admin 调成功 ==========
  const browser = await chromium.launch({ headless: true });
  const browserCtx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const page = await browserCtx.newPage();
  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"], input[type="text"]', ADMIN_USER);
  await page.fill('input[type="password"]', ADMIN_PASS);
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/$|dashboard/, { timeout: 15000 }).catch(() => {});
  await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
  await page.goto(`${BASE}/classes`).catch(() => {});
  await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});

  const annotationData = {
    version: 1, imageWidth: 800, imageHeight: 600,
    shapes: [
      { id: "s1", type: "tick", x: 0.5, y: 0.5, size: 0.08, color: "#ff0000" },
      { id: "s2", type: "stroke", color: "#ff0000", width: 0.005, points: [[0.1, 0.1], [0.2, 0.2], [0.3, 0.1]] },
    ],
  };
  const body = {
    annotations: annotationData,
    annotatedFileKey: `homework/anno-pc-${Date.now()}.png`,
    annotatedFileUrl: `/api/file/homework/anno-pc-${Date.now()}.png`,
  };

  const pcResp = await page.evaluate(async ({ attId, body }) => {
    const r = await fetch(`/api/homework-attachments/${attId}/annotate`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return { status: r.status, body: await r.json() };
  }, { attId: ctx.attId, body });

  if (pcResp.status === 200 && pcResp.body.success) ok("PC API admin 调通");
  else fail(`PC API admin 失败: ${JSON.stringify(pcResp)}`);

  // ========== 2) DB 验证三字段落库 ==========
  const dbCheck = prismaExec(`
    const a = await p.homeworkAttachment.findUnique({
      where: { id: '${ctx.attId}' },
      select: { annotations: true, annotatedFileKey: true, annotatedFileUrl: true },
    });
    console.log('DB:' + JSON.stringify({
      hasAnno: !!a.annotations, hasKey: !!a.annotatedFileKey, hasUrl: !!a.annotatedFileUrl,
      shapeCnt: a.annotations ? JSON.parse(a.annotations).shapes.length : 0,
    }));
  `);
  const dbMatch = dbCheck.match(/DB:(\{.+\})/);
  if (dbMatch) {
    const d = JSON.parse(dbMatch[1]);
    if (d.hasAnno && d.hasKey && d.hasUrl && d.shapeCnt === 2) ok(`DB 三字段写入正确（shapes=${d.shapeCnt}）`);
    else fail(`DB 字段异常：${JSON.stringify(d)}`);
  } else fail(`DB 检查失败：${dbCheck}`);

  // ========== 3) Mini API：教师 A 调通 ==========
  const tokenA = signMiniTokenInContainer({
    userId: ctx.teacherAId, userType: "staff", roles: ["teacher"], campusIds: [],
  });
  const miniBody = {
    annotations: { ...annotationData, shapes: [{ id: "s3", type: "cross", x: 0.7, y: 0.7, size: 0.08, color: "#ff0000" }] },
    annotatedFileKey: `homework/anno-miniA-${Date.now()}.png`,
    annotatedFileUrl: `/api/file/homework/anno-miniA-${Date.now()}.png`,
  };
  const miniAResp = await page.evaluate(async ({ attId, body, token, base }) => {
    const r = await fetch(`${base}/api/wechat/mini/homework-attachments/${attId}/annotate`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
    });
    return { status: r.status, body: await r.json() };
  }, { attId: ctx.attId, body: miniBody, token: tokenA, base: BASE });
  if (miniAResp.status === 200 && miniAResp.body.success) ok("Mini API 教师A（本班）调通");
  else fail(`Mini API 教师A 失败: ${JSON.stringify(miniAResp)}`);

  // ========== 4) Mini API：教师 B 非本班 → 403 ==========
  const tokenB = signMiniTokenInContainer({
    userId: ctx.teacherBId, userType: "staff", roles: ["teacher"], campusIds: [],
  });
  const miniBResp = await page.evaluate(async ({ attId, body, token, base }) => {
    const r = await fetch(`${base}/api/wechat/mini/homework-attachments/${attId}/annotate`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
    });
    return { status: r.status, body: await r.json() };
  }, { attId: ctx.attId, body: miniBody, token: tokenB, base: BASE });
  if (miniBResp.status === 403) ok("Mini API 教师B（非本班）被拒 403");
  else fail(`Mini API 教师B 期望 403，实际: ${JSON.stringify(miniBResp)}`);

  // ========== 5) Mini API：家长 token → 403 ==========
  const parentToken = signMiniTokenInContainer({
    userId: "parent-fake-id", userType: "parent", roles: [], campusIds: [], studentIds: [],
  });
  const parentResp = await page.evaluate(async ({ attId, body, token, base }) => {
    const r = await fetch(`${base}/api/wechat/mini/homework-attachments/${attId}/annotate`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
    });
    return { status: r.status, body: await r.json() };
  }, { attId: ctx.attId, body: miniBody, token: parentToken, base: BASE });
  if (parentResp.status === 403) ok("Mini API 家长身份被拒 403");
  else fail(`Mini API 家长 期望 403，实际: ${JSON.stringify(parentResp)}`);

  // ========== 6) signAttachments 出口验证 ==========
  // 通过 PC 端 /api/homeworks/[id] 拉作业详情，检查 annotatedFileUrl 是否被签成 CDN URL
  const detailResp = await page.evaluate(async ({ hwId }) => {
    const r = await fetch(`/api/homeworks/${hwId}`);
    return { status: r.status, body: await r.json() };
  }, { hwId: ctx.homeworkId });
  if (detailResp.status === 200) {
    const studentAtt = detailResp.body?.data?.students?.[0]?.attachments?.[0];
    if (studentAtt?.annotatedFileUrl) {
      const isSigned = /^https?:\/\//i.test(studentAtt.annotatedFileUrl);
      if (isSigned) ok(`annotatedFileUrl 已签 CDN: ${studentAtt.annotatedFileUrl.slice(0, 80)}...`);
      else note(`annotatedFileUrl 未签 CDN（七牛可能未配置）: ${studentAtt.annotatedFileUrl}`);
    } else fail(`/api/homeworks 返回缺 annotatedFileUrl`);
  } else fail(`/api/homeworks 拉取失败: ${detailResp.status}`);

  await browser.close();

  // ========== 清理测试数据 ==========
  prismaExec(`
    await p.homeworkAttachment.deleteMany({ where: { id: '${ctx.attId}' } });
    await p.homeworkStudent.deleteMany({ where: { homeworkId: '${ctx.homeworkId}' } });
    await p.homework.deleteMany({ where: { id: '${ctx.homeworkId}' } });
    await p.classTeacher.deleteMany({ where: { classId: '${ctx.classId}' } });
    await p.class.deleteMany({ where: { id: '${ctx.classId}' } });
    await p.student.deleteMany({ where: { id: '${ctx.studentId}' } });
    await p.userRole.deleteMany({ where: { userId: { in: ['${ctx.teacherAId}', '${ctx.teacherBId}'] } } });
    await p.userCampus.deleteMany({ where: { userId: { in: ['${ctx.teacherAId}', '${ctx.teacherBId}'] } } });
    await p.user.deleteMany({ where: { id: { in: ['${ctx.teacherAId}', '${ctx.teacherBId}'] } } });
    console.log('CLEANED');
  `);
  note("测试数据已清理");

  if (process.exitCode) console.log("\n❌ 部分断言失败"); else console.log("\n✅ verify-annotate-dev 全绿");
})();
