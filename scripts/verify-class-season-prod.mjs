#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// Playwright 验证（prod，仅读 + 隔离创建）：双课程体系班级 season/seasonYear 已上 prod
//
// 安全策略：
//   1) ssh + psql 验证 classes.season / classes.seasonYear 列存在 + course_skus.seasonality 存在
//   2) admin 登录 prod，GET /api/courses?simple=true 验证返回包含 SKU.seasonality
//   3) GET /api/classes?campusId=... 验证列表 API 返回 season + seasonYear 字段（即使值为 null）
//   4) POST /api/classes 创建带 __E2E_PROD_ 前缀的测试班级（rolling + seasonal 各一），事后通过 ssh+sql 立刻删除
//   5) GET /api/classes?simple=true&courseId=...&season=... 验证季节过滤生效
//
// 创建/删除路径都走只触及自建数据，不动存量

import { chromium } from "playwright";
import { execSync } from "node:child_process";

const BASE = process.env.BASE ?? "https://ems.ben-le.cn";
const ADMIN_USER = process.env.ADMIN_USER ?? "admin";
const ADMIN_PASS = adminPass();

const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };
const note = (m) => console.log(`ℹ️  ${m}`);

function ssh(sql) {
  return execSync(
    `ssh deploy@ems.ben-le.cn "docker exec postgres-claude psql -U ems_prod -d ems -tAc \\"${sql.replace(/"/g, '\\"')}\\""`,
    { encoding: "utf8" },
  ).trim();
}

(async () => {
  // ========== 1) DB schema 验证 ==========
  try {
    const cols = ssh("SELECT column_name FROM information_schema.columns WHERE table_name='classes' AND column_name IN ('season','seasonYear') ORDER BY column_name;");
    const set = new Set(cols.split("\n").map((s) => s.trim()));
    if (set.has("season") && set.has("seasonYear")) ok("prod classes.season / classes.seasonYear 字段存在");
    else fail(`prod classes 缺字段：${cols}`);
  } catch (e) { fail(`ssh psql 字段检查失败: ${e.message}`); }

  try {
    const colOut = ssh("SELECT column_name FROM information_schema.columns WHERE table_name='course_skus' AND column_name='seasonality';");
    if (colOut === "seasonality") ok("prod course_skus.seasonality 字段存在");
    else fail(`prod course_skus.seasonality 字段缺失：${colOut}`);
  } catch (e) { fail(`ssh psql seasonality 检查失败: ${e.message}`); }

  // ========== 2) Playwright 登录 prod ==========
  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 }, ignoreHTTPSErrors: true });
  const page = await ctx.newPage();

  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"], input[type="text"]', ADMIN_USER);
  await page.fill('input[type="password"]', ADMIN_PASS);
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/$|dashboard/, { timeout: 15000 }).catch(() => {});
  await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
  await page.goto(`${BASE}/classes`);
  await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
  const sess = await page.evaluate(async () => {
    const r = await fetch("/api/campuses?simple=true");
    return { status: r.status };
  });
  if (sess.status !== 200) { fail(`prod session 未就绪：${JSON.stringify(sess)}`); await browser.close(); return; }
  ok(`prod 登录 ${ADMIN_USER} 成功（session ok）`);

  // ========== 3) GET /api/courses?simple=true 返回 SKU.seasonality ==========
  const coursesResp = await page.evaluate(async () => {
    const r = await fetch("/api/courses?simple=true");
    return { status: r.status, body: await r.json().catch(() => null) };
  });
  if (coursesResp.status === 200 && Array.isArray(coursesResp.body?.data)) {
    const sample = coursesResp.body.data.find((c) => Array.isArray(c.skus) && c.skus.length > 0);
    if (sample && sample.skus[0]?.seasonality) {
      ok(`/api/courses?simple=true 返回 SKU.seasonality（示例：${sample.skus[0].seasonality}）`);
    } else {
      fail(`courses API 缺 seasonality：sample=${JSON.stringify(sample)?.slice(0, 200)}`);
    }
  } else {
    fail(`courses API 异常：status=${coursesResp.status}`);
  }

  // ========== 4) GET /api/classes 返回 season/seasonYear 字段（即使 null） ==========
  const campusResp = await page.evaluate(async () => {
    const r = await fetch("/api/campuses?simple=true");
    return r.ok ? (await r.json()).data : [];
  });
  const firstCampus = campusResp?.[0];
  if (!firstCampus) { fail("无可用 campus"); await browser.close(); return; }

  const listResp = await page.evaluate(async (campusId) => {
    const r = await fetch(`/api/classes?campusId=${encodeURIComponent(campusId)}&page=1&pageSize=10`);
    return { status: r.status, body: await r.json().catch(() => null) };
  }, firstCampus.id);
  if (listResp.status === 200 && Array.isArray(listResp.body?.data)) {
    const sample = listResp.body.data[0];
    if (!sample) {
      note(`/api/classes 列表为空（campus=${firstCampus.name}），跳过 schema 字段校验`);
    } else if ("season" in sample && "seasonYear" in sample) {
      ok(`/api/classes 列表 schema 含 season + seasonYear（sample season=${sample.season} year=${sample.seasonYear}）`);
    } else {
      fail(`列表样本缺字段：${Object.keys(sample).join(",")}`);
    }
  } else {
    fail(`/api/classes 列表 API 异常 status=${listResp.status}`);
  }

  // ========== 5) 创建一个 rolling 测试班级（隔离 + 立刻清理） ==========
  // 选一个已存在的课程：找一个有 SKU 的；优先使用 rolling 课程；找不到就跳过该用例
  const courseList = coursesResp.body?.data ?? [];
  const rollingCourse = courseList.find((c) => Array.isArray(c.skus) && c.skus.length > 0 && c.skus.every((s) => s.seasonality === "rolling"));
  const seasonalCourse = courseList.find((c) => Array.isArray(c.skus) && c.skus.some((s) => s.seasonality === "seasonal"));

  let createdRollingId = null;
  let createdSeasonalId = null;
  const cleanupNoPrefix = `C_E2E_PROD_S_${Date.now()}`;

  if (rollingCourse) {
    const resp = await page.evaluate(async (body) => {
      const r = await fetch("/api/classes", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      return { status: r.status, body: await r.json().catch(() => null) };
    }, {
      name: `__E2E_PROD_滚动测试_${Date.now()}`,
      campusId: firstCampus.id,
      courseId: rollingCourse.id,
      season: "summer", seasonYear: 2099, // 防御式应被清空
      deduct: 2, teacherDeduct: 1, totalPeriod: 40, maxStudent: 1,
      startTime: "2099-01-01",
    });
    if (resp.status === 200 && resp.body?.data?.season === null && resp.body?.data?.seasonYear === null) {
      createdRollingId = resp.body.data.id;
      ok(`prod rolling 班级 防御式清空 season 验证通过 (id=${createdRollingId})`);
    } else {
      fail(`prod rolling 班级创建/防御式校验异常：status=${resp.status} body=${JSON.stringify(resp.body)?.slice(0, 200)}`);
    }
  } else {
    note(`prod 暂无 rolling 课程，跳过 rolling 创建用例`);
  }

  if (seasonalCourse) {
    // 故意不传 season，验证服务端拒绝
    const respReject = await page.evaluate(async (body) => {
      const r = await fetch("/api/classes", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      return { status: r.status, body: await r.json().catch(() => null) };
    }, {
      name: `__E2E_PROD_拒绝测试_${Date.now()}`,
      campusId: firstCampus.id,
      courseId: seasonalCourse.id,
      deduct: 2, teacherDeduct: 1, totalPeriod: 30, maxStudent: 1,
      startTime: "2099-01-01",
    });
    if (respReject.status !== 200 && respReject.body?.error?.message?.includes("旧课程体系")) {
      ok(`prod seasonal 不传 season 被服务端拒绝（${respReject.body.error.message}）`);
    } else {
      fail(`prod seasonal 拒绝路径异常：status=${respReject.status} body=${JSON.stringify(respReject.body)?.slice(0, 200)}`);
    }

    // 再传完整 season 创建
    const respCreate = await page.evaluate(async (body) => {
      const r = await fetch("/api/classes", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      return { status: r.status, body: await r.json().catch(() => null) };
    }, {
      name: `__E2E_PROD_季节测试_${Date.now()}`,
      campusId: firstCampus.id,
      courseId: seasonalCourse.id,
      season: "spring", seasonYear: 2099,
      deduct: 2, teacherDeduct: 1, totalPeriod: 30, maxStudent: 1,
      startTime: "2099-01-01",
    });
    if (respCreate.status === 200 && respCreate.body?.data?.season === "spring" && respCreate.body?.data?.seasonYear === 2099) {
      createdSeasonalId = respCreate.body.data.id;
      ok(`prod seasonal 班级创建成功 season=spring year=2099 (id=${createdSeasonalId})`);
    } else {
      fail(`prod seasonal 创建异常：status=${respCreate.status} body=${JSON.stringify(respCreate.body)?.slice(0, 200)}`);
    }

    // 选班 API 过滤验证
    if (createdSeasonalId) {
      const respFilter = await page.evaluate(async ({ courseId }) => {
        const r = await fetch(`/api/classes?simple=true&courseId=${courseId}&season=spring&seasonYear=2099`);
        return { status: r.status, body: await r.json().catch(() => null) };
      }, { courseId: seasonalCourse.id });
      const matched = (respFilter.body?.data ?? []).some((c) => c.id === createdSeasonalId);
      if (matched) ok(`prod 季节过滤 API 命中刚创建的 2099春班`);
      else fail(`prod 季节过滤 API 未命中刚创建的 2099春班：${JSON.stringify(respFilter.body?.data)?.slice(0, 200)}`);
    }
  } else {
    note(`prod 暂无 seasonal 课程，跳过 seasonal 用例`);
  }

  await browser.close();

  // ========== 6) 立刻清理 prod 测试数据 ==========
  // 走 prod 容器内 Prisma Client（避开 psql 双引号驼峰列名的多层 shell 转义地狱）
  // 安全断言：只删 __E2E_PROD_ 前缀 + 本次创建的 ID 集
  const idsToDelete = [createdRollingId, createdSeasonalId].filter(Boolean);
  if (idsToDelete.length > 0) {
    const idsJson = JSON.stringify(idsToDelete);
    const script = `
      const ids = ${idsJson};
      const rows = await p.class.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } });
      const bad = rows.filter(r => !r.name.startsWith('__E2E_PROD_'));
      if (bad.length > 0) { console.log('UNSAFE:' + JSON.stringify(bad)); return; }
      await p.classTeacher.deleteMany({ where: { classId: { in: ids } } });
      const del = await p.class.deleteMany({ where: { id: { in: ids }, name: { startsWith: '__E2E_PROD_' } } });
      console.log('CLEANED:' + del.count);
    `;
    const b64 = Buffer.from(`
      const { PrismaClient } = require('@prisma/client');
      const p = new PrismaClient({ datasourceUrl: process.env.DIRECT_URL ?? process.env.DATABASE_URL });
      (async () => { ${script} await p.$disconnect(); })().catch(e => { console.error(e); process.exit(1); });
    `).toString("base64");
    try {
      const out = execSync(
        `ssh deploy@ems.ben-le.cn "docker exec app-claude node -e \\"eval(Buffer.from('${b64}','base64').toString())\\""`,
        { encoding: "utf8" },
      ).trim();
      if (out.startsWith("CLEANED:")) ok(`prod 测试数据已清理：${out.split(":")[1]} 条`);
      else if (out.startsWith("UNSAFE:")) fail(`安全断言失败：${out}`);
      else fail(`清理输出异常：${out}`);
    } catch (e) {
      fail(`prod 清理失败：${e.message}`);
    }
  } else {
    note(`未创建测试数据，无需清理`);
  }
  void cleanupNoPrefix;
})().catch((e) => { console.error(e); process.exit(1); });
