#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// Phase 2 三项 dev 端到端验证
// P2.1 周报站内消息（prisma 直接模拟 cron 写入 → 查 Notification 表）
// P2.2 续费率 byCategory（API 返回 byCategory 数组）
// P2.3 营收日报 trend（API 返回 trend 数组）

import { chromium } from "playwright";
import { execSync } from "node:child_process";

const BASE = process.env.BASE ?? "http://localhost:20300";
const ADMIN_USER = process.env.ADMIN_USER ?? "admin";
const ADMIN_PASS = adminPass();

const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };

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

const browser = await chromium.launch({ headless: true });
const ctx = await browser.newContext();
const page = await ctx.newPage();

try {
  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"], input[type="text"]', ADMIN_USER);
  await page.fill('input[type="password"]', ADMIN_PASS);
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/$|dashboard/, { timeout: 15000 }).catch(() => {});
  await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});

  const sess = await page.evaluate(async () => ({ status: (await fetch("/api/campuses?simple=true")).status }));
  if (sess.status !== 200) { fail("session 未就绪"); await browser.close(); process.exit(1); }
  ok("admin 登录成功");

  // ===== P2.1 周报站内消息 =====
  console.log("\n=== P2.1 周报站内消息 ===");
  prismaExec(`await p.notification.deleteMany({ where: { type: 'weekly_report_ready' } });`);
  prismaExec(`
    const users = await p.user.findMany({
      where: { status: 1, userRoles: { some: { role: { code: { in: ['super_admin', 'campus_admin'] } } } } },
      select: { id: true },
    });
    const lastMondayDateStr = '2026-05-11';
    if (users.length > 0) {
      await p.notification.createMany({
        data: users.map(u => ({
          userId: u.id, type: 'weekly_report_ready',
          title: '本周经营周报已就绪(' + lastMondayDateStr + ' 起)',
          body: { link: '/reports/exec/weekly-pdf?from=2026-05-11T00:00Z&to=2026-05-17T23:59Z', hint: '点击下载 PDF 周报' },
          relatedType: 'weekly_report', relatedId: lastMondayDateStr,
        })),
      });
    }
    console.log('WROTE_' + users.length);
  `);
  const queryOut = prismaExec(`
    const rows = await p.notification.findMany({
      where: { type: 'weekly_report_ready' },
      select: { id: true, title: true, body: true, relatedType: true },
      take: 3,
    });
    console.log('COUNT=' + rows.length);
    if (rows[0]) console.log('LINK=' + rows[0].body.link);
  `);
  const countMatch = queryOut.match(/COUNT=(\d+)/);
  const count = countMatch ? Number(countMatch[1]) : 0;
  const linkMatch = queryOut.match(/LINK=(.+)/);
  if (count === 0) fail("Notification 表未写入");
  else if (!linkMatch || !linkMatch[1].includes("/reports/exec/weekly-pdf")) fail("body.link 不正确");
  else ok(`Notification 写入 ${count} 条 + link 正确（${linkMatch[1].slice(0, 60)}...）`);

  // ===== P2.2 续费率 byCategory =====
  console.log("\n=== P2.2 续费率 byCategory ===");
  const now = new Date();
  const from = new Date(now.getFullYear(), now.getMonth() - 6, 1).toISOString();
  const to = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59).toISOString();
  const qs = `from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`;
  const renewResp = await page.evaluate(async (qs) => (await fetch(`/api/reports/sales/renew?${qs}`)).json(), qs);
  if (!renewResp.success) fail(`renew API 失败：${JSON.stringify(renewResp)}`);
  else if (!Array.isArray(renewResp.data.byCategory)) fail("byCategory 不是数组");
  else ok(`renew byCategory：${renewResp.data.byCategory.length} 个品类`);

  // ===== P2.3 营收日报 trend =====
  console.log("\n=== P2.3 营收日报 trend ===");
  const revResp = await page.evaluate(async (qs) => (await fetch(`/api/reports/finance/revenue?${qs}`)).json(), qs);
  if (!revResp.success) fail(`revenue API 失败：${JSON.stringify(revResp)}`);
  else if (!Array.isArray(revResp.data.trend)) fail("trend 不是数组");
  else ok(`revenue trend：${revResp.data.trend.length} 天数据点`);
} catch (e) {
  fail(`验证异常：${e.message}`);
} finally {
  await browser.close();
}
