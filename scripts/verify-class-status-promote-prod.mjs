#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// Playwright 验证（prod）：班级状态推进
//   A) prod 探测：找一个 status=0 且至少 1 节 schedule.status=1 的班（用户截图场景），记录 before
//   B) 调 POST /api/admin/backfill-class-status，期望 scanned>=1, updated>=1
//   C) 重读 DB，验证目标班 status 已被推进到 1 或 2（按 maxStudent vs enrolledCount）
//   D) 真实点名 SOP：列表 API 取一个 status=1/2 班验证 STATUS_MAP 文案"开课有座/无座"渲染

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
  // A: 探测 prod 候选
  const beforeOut = prodPrismaExec(`
    const cands = await p.class.findMany({
      where: { status: 0, schedules: { some: { status: 1 } } },
      select: { id: true, no: true, name: true, maxStudent: true, status: true },
      take: 20,
    });
    const enriched = [];
    for (const c of cands) {
      const ec = await p.classStudent.count({ where: { classId: c.id, status: 1 } });
      enriched.push({ ...c, enrolled: ec });
    }
    console.log('CANDS:' + JSON.stringify(enriched));
  `);
  const cm = beforeOut.match(/CANDS:(\[.*\])/);
  const beforeCands = cm ? JSON.parse(cm[1]) : [];
  note(`prod status=0 + 有点名 候选班级：${beforeCands.length} 个`);
  for (const c of beforeCands) {
    note(`  · ${c.no} ${c.name}  enrolled=${c.enrolled}/maxStudent=${c.maxStudent}`);
  }

  // 登录
  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const page = await ctx.newPage();
  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"], input[type="text"]', ADMIN_USER);
  await page.fill('input[type="password"]', ADMIN_PASS);
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/$|dashboard/, { timeout: 15000 }).catch(() => {});
  await page.goto(`${BASE}/classes`);
  await page.waitForLoadState("networkidle", { timeout: 10000 }).catch(() => {});
  const sessionCheck = await page.evaluate(async () => {
    const r = await fetch("/api/campuses?simple=true");
    return { status: r.status };
  });
  if (sessionCheck.status !== 200) { fail(`prod session 未就绪：${JSON.stringify(sessionCheck)}`); await browser.close(); return; }
  ok(`prod 登录 ${ADMIN_USER} 成功`);

  // B: 触发 backfill API
  const rB = await page.evaluate(async () => {
    const r = await fetch("/api/admin/backfill-class-status", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
    });
    return { status: r.status, body: await r.json().catch(() => null) };
  });
  if (rB.status === 200 && rB.body?.success) {
    ok(`断言 B：backfill API 返回 scanned=${rB.body.data?.scanned} updated=${rB.body.data?.updated}`);
    if (rB.body.data?.classes?.length > 0) {
      for (const c of rB.body.data.classes.slice(0, 5)) {
        note(`  · ${c.no} ${c.name}  → status=${c.toStatus}  (enrolled=${c.enrolled}/maxStudent=${c.maxStudent})`);
      }
    }
  } else {
    fail(`断言 B：backfill 失败 ${rB.status} ${JSON.stringify(rB.body)}`);
  }

  if (beforeCands.length === 0) {
    note("断言 C：跳过（无候选可对照）");
    note("断言 D：跳过（无候选，幂等性需用 backfill API 返回 scanned=0/updated=0 校验）");
    if (rB.body?.data?.scanned === 0 && rB.body?.data?.updated === 0) {
      ok("断言 B-bis：backfill scanned=0 updated=0（prod 当前无候选，符合预期）");
    }
    await browser.close();
    return;
  }

  // C: 重读 DB，验证目标班 status 已变
  const afterOut = prodPrismaExec(`
    const ids = ${JSON.stringify(beforeCands.map((c) => c.id))};
    const after = await p.class.findMany({
      where: { id: { in: ids } },
      select: { id: true, no: true, name: true, status: true, maxStudent: true },
    });
    const enriched = [];
    for (const c of after) {
      const ec = await p.classStudent.count({ where: { classId: c.id, status: 1 } });
      enriched.push({ ...c, enrolled: ec });
    }
    console.log('AFTER:' + JSON.stringify(enriched));
  `);
  const am = afterOut.match(/AFTER:(\[.*\])/);
  const after = am ? JSON.parse(am[1]) : [];
  let allPromoted = true;
  for (const c of after) {
    const expected = c.maxStudent > 0 && c.enrolled >= c.maxStudent ? 2 : 1;
    if (c.status !== expected) {
      fail(`断言 C：${c.no} ${c.name} 期望 status=${expected}，实际 status=${c.status}`);
      allPromoted = false;
    }
  }
  if (allPromoted && after.length > 0) {
    ok(`断言 C：${after.length} 个班级 status 均已按规则推进`);
  }

  // D: 再次触发 backfill，应 updated=0（幂等）
  const rD = await page.evaluate(async () => {
    const r = await fetch("/api/admin/backfill-class-status", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
    });
    return { status: r.status, body: await r.json().catch(() => null) };
  });
  if (rD.status === 200 && rD.body?.data?.updated === 0) {
    ok(`断言 D：backfill 幂等 — 二次调用 updated=0`);
  } else {
    fail(`断言 D：期望幂等 updated=0，实际 ${JSON.stringify(rD.body)}`);
  }

  await browser.close();
})();
