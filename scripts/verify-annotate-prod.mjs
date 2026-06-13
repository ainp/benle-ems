#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// prod 验证：作业图片批注（双轨 + 双端 API + CDN 签名 + 行级权限）
//
// 与 dev 脚本几乎一致，区别：
//   - BASE = https://ems.ben-le.cn
//   - ADMIN_PASS = abc123abc
//   - 七牛 CDN 已配置：annotatedFileUrl 出口必须签成 http(s) URL
//   - 全部自清理（lessons feedback_prod_playwright_safety），失败也清理
//
// 用 ssh + docker exec 调 prod 容器内的 prisma + signMiniToken。

import { chromium } from "playwright";
import { execSync } from "node:child_process";

const BASE = process.env.BASE ?? "https://ems.ben-le.cn";
const ADMIN_USER = process.env.ADMIN_USER ?? "admin";
const ADMIN_PASS = adminPass();
const VPS_HOST = process.env.VPS_HOST ?? "ems.ben-le.cn";
const VPS_USER = process.env.VPS_USER ?? "deploy";

const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };
const note = (m) => console.log(`ℹ️  ${m}`);

// 在 prod 容器里跑 prisma 脚本
function prismaExec(script) {
  const wrapped = `
    const { PrismaClient } = require('@prisma/client');
    const p = new PrismaClient({ datasourceUrl: process.env.DIRECT_URL ?? process.env.DATABASE_URL });
    (async () => { ${script} await p.$disconnect(); })().catch(e => { console.error(e); process.exit(1); });`;
  const b64 = Buffer.from(wrapped).toString("base64");
  // ssh 转义：单引号包裹外层，docker exec 内部用双引号
  return execSync(
    `ssh ${VPS_USER}@${VPS_HOST} "docker exec app-claude node -e \\"eval(Buffer.from('${b64}','base64').toString())\\""`,
    { encoding: "utf8" },
  );
}

// 在 prod 容器里签 mini token
function signMiniTokenProd(payload) {
  const json = JSON.stringify(payload);
  const inner = `
    (async () => {
      const { SignJWT } = await import('jose');
      const payload = ${json};
      const key = new TextEncoder().encode(process.env.AUTH_SECRET || 'fallback-secret-key');
      const t = await new SignJWT(payload).setProtectedHeader({ alg: 'HS256' }).setIssuedAt().setExpirationTime('7d').sign(key);
      console.log('TOKEN:' + t);
    })();
  `;
  const b64 = Buffer.from(inner).toString("base64");
  const out = execSync(
    `ssh ${VPS_USER}@${VPS_HOST} "docker exec app-claude node -e \\"eval(Buffer.from('${b64}','base64').toString())\\""`,
    { encoding: "utf8" },
  );
  const m = out.match(/TOKEN:(.+)/);
  if (!m) throw new Error(`签 token 失败: ${out}`);
  return m[1].trim();
}

let cleanupIds = null;

async function cleanup() {
  if (!cleanupIds) return;
  try {
    prismaExec(`
      await p.homeworkAttachment.deleteMany({ where: { id: '${cleanupIds.attId}' } });
      await p.homeworkStudent.deleteMany({ where: { homeworkId: '${cleanupIds.homeworkId}' } });
      await p.homework.deleteMany({ where: { id: '${cleanupIds.homeworkId}' } });
      await p.classTeacher.deleteMany({ where: { classId: '${cleanupIds.classId}' } });
      await p.class.deleteMany({ where: { id: '${cleanupIds.classId}' } });
      await p.student.deleteMany({ where: { id: '${cleanupIds.studentId}' } });
      await p.userRole.deleteMany({ where: { userId: { in: ['${cleanupIds.teacherAId}', '${cleanupIds.teacherBId}'] } } });
      await p.userCampus.deleteMany({ where: { userId: { in: ['${cleanupIds.teacherAId}', '${cleanupIds.teacherBId}'] } } });
      await p.user.deleteMany({ where: { id: { in: ['${cleanupIds.teacherAId}', '${cleanupIds.teacherBId}'] } } });
      await p.courseSku.deleteMany({ where: { courseId: '${cleanupIds.courseId}' } });
      await p.course.deleteMany({ where: { id: '${cleanupIds.courseId}' } });
      console.log('CLEANED');
    `);
    note("prod 测试数据已清理");
  } catch (e) {
    console.error("清理失败（手动清理 ssh + psql）:", e.message);
  }
}

process.on("SIGINT", () => cleanup().then(() => process.exit(130)));
process.on("uncaughtException", (e) => { console.error(e); cleanup().then(() => process.exit(1)); });

(async () => {
  // 1) ssh 验 migration 上线 + 字段存在
  try {
    const ddl = execSync(
      `ssh ${VPS_USER}@${VPS_HOST} "docker exec postgres-claude psql -U ems_prod -d ems -c '\\d homework_attachments'"`,
      { encoding: "utf8" },
    );
    if (ddl.includes("annotatedFileKey") && ddl.includes("annotatedFileUrl") && ddl.includes("annotations")) {
      ok("prod DB 字段已上线：annotations / annotatedFileKey / annotatedFileUrl");
    } else fail(`prod DB 字段缺失: ${ddl.slice(0, 300)}`);
  } catch (e) {
    fail(`ssh psql 查表失败: ${e.message}`);
    return;
  }

  // 2) 准备 prod 测试数据
  const prepOut = prismaExec(`
    const ts = Date.now();
    const admin = await p.user.findFirst({ where: { username: 'admin' }, select: { id: true, campusId: true } });
    if (!admin) { console.log('NO_ADMIN'); return; }
    const campusId = admin.campusId || (await p.campus.findFirst({ select: { id: true } }))?.id;
    const category = await p.courseCategory.findFirst({ select: { id: true } });
    const teacherRole = await p.role.findFirst({ where: { code: 'teacher' }, select: { id: true } });
    const bcryptHash = '\\$2b\\$10\\$Y8x6vG3GZH1QvF7yFf9Z8e7N6oJ1ZGqVfqJqzMqkqMqkqMqkqMqkq';
    const teacherA = await p.user.create({
      data: { username: '__E2E_anno_PA_' + ts, passwordHash: bcryptHash, nickname: '批注A_' + ts,
        userRoles: { create: [{ roleId: teacherRole.id }] },
        userCampuses: { create: [{ campusId }] },
        status: 1, mobile: '13980' + (ts % 100000),
      },
      select: { id: true },
    });
    const teacherB = await p.user.create({
      data: { username: '__E2E_anno_PB_' + ts, passwordHash: bcryptHash, nickname: '批注B_' + ts,
        userRoles: { create: [{ roleId: teacherRole.id }] },
        userCampuses: { create: [{ campusId }] },
        status: 1, mobile: '13981' + (ts % 100000),
      },
      select: { id: true },
    });
    const course = await p.course.create({ data: { name: '__E2E_批注prod_' + ts, status: 1, sort: 0, categoryId: category.id }, select: { id: true } });
    await p.courseSku.create({ data: { courseId: course.id, name: '__sku', period: 30, seasonality: 'rolling', kind: 'normal', sort: 0 } });
    const cls = await p.class.create({
      data: { no: '__E2E_AP_' + ts, name: '__E2E_批注prod_' + ts, courseId: course.id, campusId, deduct: 1, status: 1,
        teachers: { create: [{ userId: teacherA.id, type: 1 }] },
      },
      select: { id: true },
    });
    const stu = await p.student.create({ data: { name: '__E2E_prodAnno_' + ts, mobile: '13982' + (ts % 100000), campusId }, select: { id: true } });
    const hw = await p.homework.create({
      data: { classId: cls.id, creatorId: admin.id, title: '__E2E_批注prod作业_' + ts, requireImage: true, status: 1 },
      select: { id: true },
    });
    const hwStu = await p.homeworkStudent.create({
      data: { homeworkId: hw.id, studentId: stu.id, submitted: true, submittedAt: new Date(), status: 1 },
      select: { id: true },
    });
    const att = await p.homeworkAttachment.create({
      data: { hwStudentId: hwStu.id, type: 'image', fileName: 'submit.jpg',
        fileKey: 'homework/prod-anno-' + ts + '.jpg', fileUrl: '/api/file/homework/prod-anno-' + ts + '.jpg',
        fileSize: 1024, mimeType: 'image/jpeg', width: 800, height: 600, sort: 0, status: 1 },
      select: { id: true },
    });
    console.log('PREPARED:' + JSON.stringify({
      teacherAId: teacherA.id, teacherBId: teacherB.id, courseId: course.id,
      classId: cls.id, homeworkId: hw.id, studentId: stu.id, attId: att.id,
    }));
  `);
  const m = prepOut.match(/PREPARED:(\{.+\})/);
  if (!m) { fail(`prod prep 失败: ${prepOut.slice(0, 500)}`); return; }
  cleanupIds = JSON.parse(m[1]);
  note(`prod prep OK att=${cleanupIds.attId}`);

  try {
    // 3) Playwright + admin 登录 → 调 PC annotate API
    const browser = await chromium.launch({ headless: true });
    const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 }, ignoreHTTPSErrors: true });
    const page = await ctx.newPage();
    await page.goto(`${BASE}/login`);
    await page.fill('input[name="username"], input[type="text"]', ADMIN_USER);
    await page.fill('input[type="password"]', ADMIN_PASS);
    await page.click('button[type="submit"]');
    await page.waitForURL(/\/$|dashboard/, { timeout: 20000 }).catch(() => {});
    await page.waitForLoadState("networkidle", { timeout: 10000 }).catch(() => {});

    const annotation = {
      version: 1, imageWidth: 800, imageHeight: 600,
      shapes: [
        { id: "p1", type: "tick", x: 0.5, y: 0.5, size: 0.08, color: "#ff0000" },
        { id: "p2", type: "stroke", color: "#ff0000", width: 0.005, points: [[0.1, 0.1], [0.3, 0.3]] },
      ],
    };
    const fakeKey = `homework/annotated/__E2E_prod_${Date.now()}.png`;
    const body = {
      annotations: annotation,
      annotatedFileKey: fakeKey,
      annotatedFileUrl: `/api/file/${fakeKey}`,
    };

    const pcResp = await page.evaluate(async ({ attId, body }) => {
      const r = await fetch(`/api/homework-attachments/${attId}/annotate`, {
        method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      return { status: r.status, body: await r.json() };
    }, { attId: cleanupIds.attId, body });
    if (pcResp.status === 200 && pcResp.body.success) ok("prod PC API admin 调通");
    else fail(`prod PC API admin 失败: ${JSON.stringify(pcResp)}`);

    // 4) Mini API：教师 A 本班放行
    const tokenA = signMiniTokenProd({ userId: cleanupIds.teacherAId, userType: "staff", roles: ["teacher"], campusIds: [] });
    const miniBody = { ...body, annotatedFileKey: `${fakeKey}-A`, annotatedFileUrl: `/api/file/${fakeKey}-A` };
    const miniA = await page.evaluate(async ({ attId, body, token, base }) => {
      const r = await fetch(`${base}/api/wechat/mini/homework-attachments/${attId}/annotate`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify(body),
      });
      return { status: r.status, body: await r.json() };
    }, { attId: cleanupIds.attId, body: miniBody, token: tokenA, base: BASE });
    if (miniA.status === 200 && miniA.body.success) ok("prod Mini API 教师A 调通");
    else fail(`prod Mini API 教师A 失败: ${JSON.stringify(miniA)}`);

    // 5) Mini API：教师 B 非本班 → 403
    const tokenB = signMiniTokenProd({ userId: cleanupIds.teacherBId, userType: "staff", roles: ["teacher"], campusIds: [] });
    const miniB = await page.evaluate(async ({ attId, body, token, base }) => {
      const r = await fetch(`${base}/api/wechat/mini/homework-attachments/${attId}/annotate`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify(body),
      });
      return { status: r.status, body: await r.json() };
    }, { attId: cleanupIds.attId, body: miniBody, token: tokenB, base: BASE });
    if (miniB.status === 403) ok("prod Mini API 教师B 非本班 403");
    else fail(`prod Mini API 教师B 期望 403, 实际: ${JSON.stringify(miniB)}`);

    // 6) 出口签 CDN：prod 七牛配齐，annotatedFileUrl 应为 http(s)
    const detail = await page.evaluate(async ({ hwId }) => {
      const r = await fetch(`/api/homeworks/${hwId}`);
      return await r.json();
    }, { hwId: cleanupIds.homeworkId });
    const sa = detail?.data?.students?.[0]?.attachments?.[0];
    if (sa?.annotatedFileUrl?.startsWith("http")) ok(`prod 出口签 CDN OK: ${sa.annotatedFileUrl.slice(0, 80)}…`);
    else fail(`prod 出口 annotatedFileUrl 未签 CDN: ${sa?.annotatedFileUrl}`);
    if (sa?.annotations) {
      try {
        const p = JSON.parse(sa.annotations);
        if (p.version === 1 && p.shapes.length === 2) ok(`prod annotations JSON 合法（shapes=2）`);
        else fail(`prod annotations 结构异常: ${JSON.stringify(p).slice(0, 200)}`);
      } catch { fail("prod annotations 解析失败"); }
    } else fail("prod 出口缺 annotations");

    await browser.close();
  } finally {
    await cleanup();
  }

  if (process.exitCode) console.log("\n❌ prod 部分断言失败"); else console.log("\n✅ verify-annotate-prod 全绿");
})();
