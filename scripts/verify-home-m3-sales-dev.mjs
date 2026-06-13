#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// Playwright 验证（dev）：首页 M3 sales collector 真实数据接入
//
// 验证项：
//   1) test_sales 登录后 /api/home/summary?role=sales 返回真实业绩
//   2) DB 直查 sellerId=test_sales.userId + payTime>=monthStart 与 API 一致
//   3) admin 看 /home/sales 时 salesUserId=undefined（全公司汇总）
//   4) test_sales 强制只看自己（行级过滤）
//   5) 页面渲染 DonutProgress 与 leadBuckets

import { chromium } from "playwright";
import { execSync } from "node:child_process";

const BASE = process.env.BASE ?? "http://localhost:20300";
const ADMIN_USER = process.env.ADMIN_USER ?? "admin";
const ADMIN_PASS = adminPass();
const SALES_USER = process.env.SALES_USER ?? "test_sales";
const SALES_PASS = process.env.SALES_PASS ?? "abc123";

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

async function login(page, user, pass) {
  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"], input[type="text"]', user);
  await page.fill('input[type="password"]', pass);
  await page.click('button[type="submit"]');
  await page.waitForURL((url) => !url.toString().includes("/login"), { timeout: 15000 }).catch(() => {});
  await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
}

(async () => {
  note(`BASE=${BASE}`);

  // ====== DB 直查：test_sales 本月业绩 ======
  const dbOut = prismaExec(`
    const sales = await p.user.findFirst({ where: { username: '${SALES_USER}' }, select: { id: true, campusId: true } });
    if (!sales) { console.log('DB:' + JSON.stringify({ error: 'NO_SALES_USER' })); return; }
    const monthStart = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
    const newOrders = await p.order.aggregate({
      where: {
        sellerId: sales.id,
        deletedAt: null,
        businessType: 'new',
        status: { in: [5, 10, 20] },
        payTime: { gte: monthStart },
      },
      _sum: { payPrice: true }, _count: true,
    });
    const renewOrders = await p.order.aggregate({
      where: {
        sellerId: sales.id,
        deletedAt: null,
        businessType: 'renew',
        status: { in: [5, 10, 20] },
        payTime: { gte: monthStart },
      },
      _sum: { payPrice: true }, _count: true,
    });
    const monthStudents = await p.order.findMany({
      where: {
        sellerId: sales.id,
        deletedAt: null,
        status: { in: [5, 10, 20] },
        payTime: { gte: monthStart },
      },
      select: { studentId: true }, distinct: ['studentId'],
    });
    console.log('DB:' + JSON.stringify({
      salesId: sales.id,
      newCount: newOrders._count,
      newAmount: newOrders._sum.payPrice ?? 0,
      renewCount: renewOrders._count,
      renewAmount: renewOrders._sum.payPrice ?? 0,
      signed: newOrders._count + renewOrders._count,
      achievedCents: (newOrders._sum.payPrice ?? 0) + (renewOrders._sum.payPrice ?? 0),
      monthStudents: monthStudents.length,
    }));
  `);
  const match = dbOut.match(/DB:(\{.+\})/);
  if (!match) { fail(`DB 直查失败：${dbOut}`); return; }
  const db = JSON.parse(match[1]);
  if (db.error) { fail(`DB 准备失败：${db.error}`); return; }
  note(`DB test_sales: signed=${db.signed}, achieved=${db.achievedCents/100}元 (new=${db.newCount}+renew=${db.renewCount}), monthStudents=${db.monthStudents}`);

  const browser = await chromium.launch({ headless: true });
  try {
    // ====== 1) test_sales 登录拉 API（行级过滤强制 sellerId=自己） ======
    const ctx1 = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
    const page1 = await ctx1.newPage();
    await login(page1, SALES_USER, SALES_PASS);
    const r1 = await page1.evaluate(async () => {
      const r = await fetch(`/api/home/summary?role=sales`);
      return { status: r.status, body: await r.json().catch(() => null) };
    });
    if (r1.status !== 200 || !r1.body?.success) {
      fail(`test_sales API 异常：${JSON.stringify(r1).slice(0, 300)}`);
      await ctx1.close();
      await browser.close();
      return;
    }
    const apiSales = r1.body.data.data;
    note(`API test_sales kpis=${JSON.stringify(apiSales.kpis.map(k => `${k.label}:${k.value}`))}`);
    note(`API test_sales leadBuckets=${JSON.stringify(apiSales.leadBuckets)}`);
    note(`API test_sales progress=${JSON.stringify(apiSales.progress)}`);

    // 业绩数字与 DB 一致
    if (apiSales.progress.achievedYuan === Math.round(db.achievedCents / 100)) {
      ok(`test_sales 业绩进度金额一致：¥${apiSales.progress.achievedYuan} (DB=${db.achievedCents/100})`);
    } else {
      fail(`业绩金额 API=${apiSales.progress.achievedYuan} ≠ DB=${db.achievedCents/100}`);
    }
    if (apiSales.leadBuckets.signed === db.signed) {
      ok(`test_sales 本月已签约 ${db.signed} 单与 DB 一致`);
    } else {
      fail(`本月已签约 API=${apiSales.leadBuckets.signed} ≠ DB=${db.signed}`);
    }

    const monthStudentKpi = apiSales.kpis.find(k => k.label === "本月新增学员");
    if (monthStudentKpi?.value === db.monthStudents) {
      ok(`test_sales 本月新增学员 ${db.monthStudents} 人与 DB 一致`);
    } else {
      fail(`本月新增学员 API=${monthStudentKpi?.value} ≠ DB=${db.monthStudents}`);
    }

    // 业绩进度环 hint 文字
    if (apiSales.progress.target === 5000000 && apiSales.progress.targetYuan === 50000) {
      ok(`月目标默认 ¥50,000（5,000,000 分）`);
    } else {
      fail(`月目标异常：target=${apiSales.progress.target} targetYuan=${apiSales.progress.targetYuan}`);
    }

    // ====== 2) admin 切到 sales 视角看全公司 ======
    await ctx1.close();
    const ctx2 = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
    const page2 = await ctx2.newPage();
    await login(page2, ADMIN_USER, ADMIN_PASS);
    const r2 = await page2.evaluate(async () => {
      const r = await fetch(`/api/home/summary?role=sales`);
      return { status: r.status, body: await r.json().catch(() => null) };
    });
    const apiAdmin = r2.body?.data?.data;
    if (r2.status === 200 && apiAdmin) {
      note(`API admin->sales signed=${apiAdmin.leadBuckets.signed} achieved=${apiAdmin.progress.achievedYuan}元`);
      // admin 看全公司，应该 >= test_sales 个人
      if (apiAdmin.leadBuckets.signed >= apiSales.leadBuckets.signed) {
        ok(`admin 视角全公司签约 ${apiAdmin.leadBuckets.signed} ≥ test_sales 个人 ${apiSales.leadBuckets.signed}（行级过滤生效）`);
      } else {
        fail(`admin 全公司视角应 ≥ 个人：admin=${apiAdmin.leadBuckets.signed} sales=${apiSales.leadBuckets.signed}`);
      }
    } else {
      fail(`admin sales 视角 API 异常`);
    }
    await ctx2.close();

    // ====== 3) test_sales 页面渲染检查 ======
    const ctx3 = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
    const page3 = await ctx3.newPage();
    await login(page3, SALES_USER, SALES_PASS);
    await page3.goto(`${BASE}/home/sales`);
    await page3.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
    const donut = await page3.locator('text="本月签单进度"').count();
    const followUp = await page3.locator('text="待跟进"').count();
    const renew = await page3.locator('text="续费提醒"').count();
    if (donut > 0 && followUp > 0 && renew > 0) {
      ok(`/home/sales 渲染 DonutProgress + 线索分桶 + 续费提醒`);
    } else {
      fail(`/home/sales 渲染异常 donut=${donut} followUp=${followUp} renew=${renew}`);
    }
    await ctx3.close();

    console.log("\n===== 总结 =====");
    if (process.exitCode) console.log("❌ 部分验证失败"); else console.log("✅ 所有 M3 sales 验证通过");
  } finally {
    await browser.close();
  }
})();
