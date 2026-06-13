#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// W2.6 snapshot 回填 dev 端到端验证
// 1) POST /api/admin/snapshot-rebuild?date=YYYY-MM-DD&force=true
// 2) 返回 metricsWritten > 0
// 3) docker exec prisma 查 MetricsDaily 看 report.finance.revenue.* 至少 5 条 + count >= 6 校区*5 = 30 条左右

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

const yesterday = new Date(Date.now() - 24 * 3600 * 1000).toISOString().slice(0, 10);

const browser = await chromium.launch({ headless: true });
const ctx = await browser.newContext({ ignoreHTTPSErrors: true });
const page = await ctx.newPage();

try {
  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"], input[type="text"]', ADMIN_USER);
  await page.fill('input[type="password"]', ADMIN_PASS);
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/$|dashboard/, { timeout: 15000 }).catch(() => {});
  await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});

  const sessionCheck = await page.evaluate(async () => {
    const r = await fetch("/api/campuses?simple=true");
    return { status: r.status };
  });
  if (sessionCheck.status !== 200) { fail(`session 未就绪`); await browser.close(); process.exit(1); }
  ok("admin 登录成功");

  // 触发回填
  const rebuildResp = await page.evaluate(async (date) => {
    const r = await fetch(`/api/admin/snapshot-rebuild?date=${date}&force=true`, { method: "POST" });
    return { status: r.status, body: await r.json() };
  }, yesterday);

  if (rebuildResp.status !== 200 || !rebuildResp.body.success) {
    fail(`回填失败：${JSON.stringify(rebuildResp.body)}`);
  } else {
    const d = rebuildResp.body.data;
    if (d.metricsWritten < 5) fail(`回填条数太少 ${d.metricsWritten}`);
    else ok(`回填完成：date=${d.date} metricsWritten=${d.metricsWritten}`);
  }

  // 校验 metric 分布
  const out = prismaExec(`
    const rows = await p.metricsDaily.findMany({
      where: { metric: { startsWith: 'report.' }, date: new Date('${yesterday}') },
      select: { metric: true, campusId: true },
    });
    const summary = rows.reduce((m, r) => {
      const prefix = r.metric.split('.').slice(0, 3).join('.');
      m[prefix] = (m[prefix] || 0) + 1;
      return m;
    }, {});
    console.log(JSON.stringify({ total: rows.length, summary }));
  `);
  const parsed = JSON.parse(out.trim().split("\n").pop());
  const revKey = "report.finance.revenue";
  const revCount = parsed.summary[revKey] ?? 0;
  if (revCount < 5) fail(`report.finance.revenue.* 条数太少：${revCount}`);
  else ok(`metric 分布合法：总 ${parsed.total} 条 / revenue ${revCount} 条`);
} catch (e) {
  fail(`验证异常：${e.message}`);
} finally {
  await browser.close();
}
