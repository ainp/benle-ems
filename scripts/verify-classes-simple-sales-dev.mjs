#!/usr/bin/env node
// 验证：sales 角色访问 /api/classes?simple=true 能正常返回（修 sales 选班下拉空 bug）

import { chromium } from "playwright";
import { execSync } from "node:child_process";

const BASE = "http://localhost:20300";
const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };

function prismaExec(script) {
  const wrapped = `
    const { PrismaClient } = require('@prisma/client');
    const p = new PrismaClient({ datasourceUrl: process.env.DIRECT_URL ?? process.env.DATABASE_URL });
    (async () => { ${script} await p.$disconnect(); })().catch(e => { console.error(e); process.exit(1); });`;
  const b64 = Buffer.from(wrapped).toString("base64");
  return execSync(`docker exec app-claude node -e "eval(Buffer.from('${b64}','base64').toString())"`, { encoding: "utf8" });
}

(async () => {
  const salesUser = { username: "test_sales" };
  console.log(`使用 sales 用户: ${salesUser.username}`);

  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const page = await ctx.newPage();

  // 用 sales 账号登录（dev 默认密码 abc123）
  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"], input[type="text"]', salesUser.username);
  await page.fill('input[type="password"]', "abc123");
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/$|dashboard/, { timeout: 15000 }).catch(() => {});

  // sales 访问 simple API — 应 200 + success=true
  const r1 = await page.request.get(`${BASE}/api/classes?simple=true`);
  const j1 = await r1.json();
  if (r1.status() === 200 && j1.success) ok(`sales /api/classes?simple=true 200 + success=true (count=${j1.data?.length})`);
  else fail(`sales simple 失败: ${r1.status()} ${JSON.stringify(j1)}`);

  // sales 访问非 simple — 应 403
  const r2 = await page.request.get(`${BASE}/api/classes`);
  const j2 = await r2.json();
  if (r2.status() === 403 && !j2.success) ok(`sales /api/classes (非 simple) 正确 403`);
  else fail(`sales 非 simple 应 403 但实际: ${r2.status()} ${JSON.stringify(j2)}`);

  // 带 season+courseId 参数也应正常
  const anyCls = j1.data?.[0];
  if (anyCls) {
    const r3 = await page.request.get(`${BASE}/api/classes?simple=true&courseId=${anyCls.courseId ?? ''}&season=spring&seasonYear=2026`);
    const j3 = await r3.json();
    if (r3.status() === 200 && j3.success) ok(`sales 带 season 参数也通过 (count=${j3.data?.length})`);
    else fail(`sales 带 season 失败: ${r3.status()}`);
  }

  await browser.close();
  console.log("\n========== 验证完成 ==========");
})();
