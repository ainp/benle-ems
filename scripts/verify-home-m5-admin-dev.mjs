#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// Playwright 验证（dev）：首页 M5 admin + campus collector
//
// 验证项：
//   1) admin 登录 /api/home/summary?role=admin 返回真实 KPI + 跨校区对比 + 趋势 + 异常
//   2) DB 直查 4 KPI 与 API 一致
//   3) directCampusComparison/franchiseComparison 与 DB（按 org type 分组）一致
//   4) BullMQ failed 数与 /api/admin/jobs 聚合一致
//   5) 7 天趋势数组长度=7
//   6) admin 看 /home/campus 视角也能渲染
//   7) /home/admin 页面渲染 BarComparison + TrendChart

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

  // ====== DB 直查全公司 KPI ======
  const dbOut = prismaExec(`
    const monthStart = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
    const monthEnd = new Date(new Date().getFullYear(), new Date().getMonth() + 1, 1);
    monthEnd.setMilliseconds(monthEnd.getMilliseconds() - 1);
    const [monthRevenue, students, monthOrders, monthRefund, campuses] = await Promise.all([
      p.payment.aggregate({
        _sum: { price: true }, _count: true,
        where: {
          status: 10,
          OR: [
            { successTime: { gte: monthStart, lte: monthEnd } },
            { reviewTime: { gte: monthStart, lte: monthEnd } },
          ],
        },
      }),
      p.classStudent.findMany({ where: { status: 1 }, select: { studentId: true }, distinct: ['studentId'] }),
      p.order.aggregate({
        _sum: { payPrice: true }, _count: true,
        where: { deletedAt: null, status: { in: [5, 10, 20] }, payTime: { gte: monthStart, lte: monthEnd } },
      }),
      p.refund.aggregate({
        _sum: { refundPrice: true }, _count: true,
        where: { approvalStatus: 1, approvedAt: { gte: monthStart, lte: monthEnd } },
      }),
      p.campus.findMany({ where: { deletedAt: null }, select: { id: true, name: true, organization: { select: { id: true, type: true } } } }),
    ]);
    // 直营按校区颗粒度，加盟按 org 汇总 —— 对照 API 的 directCampusComparison / franchiseComparison
    const directCampusCount = campuses.filter(c => c.organization?.type === 'direct').length;
    const franchiseOrgIds = new Set(
      campuses.filter(c => c.organization?.type === 'franchisee').map(c => c.organization.id)
    );
    console.log('DB:' + JSON.stringify({
      revenueCents: monthRevenue._sum.price ?? 0,
      revenueCount: monthRevenue._count ?? 0,
      activeStudents: students.length,
      newOrderCount: monthOrders._count ?? 0,
      newOrderAmount: monthOrders._sum.payPrice ?? 0,
      refundCents: monthRefund._sum.refundPrice ?? 0,
      campusCount: campuses.length,
      directCampusCount,
      franchiseOrgCount: franchiseOrgIds.size,
    }));
  `);
  const match = dbOut.match(/DB:(\{.+\})/);
  if (!match) { fail(`DB 直查失败：${dbOut}`); return; }
  const db = JSON.parse(match[1]);
  note(`DB: revenue=¥${(db.revenueCents/100).toFixed(2)} (${db.revenueCount}笔) students=${db.activeStudents} newOrders=${db.newOrderCount}单 refund=¥${(db.refundCents/100).toFixed(2)} 直营校区=${db.directCampusCount} 加盟商=${db.franchiseOrgCount}`);

  const browser = await chromium.launch({ headless: true });
  try {
    const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
    const page = await ctx.newPage();
    await login(page, ADMIN_USER, ADMIN_PASS);

    // ====== 1) admin 视角 summary API ======
    const r1 = await page.evaluate(async () => {
      const r = await fetch(`/api/home/summary?role=admin`);
      return { status: r.status, body: await r.json().catch(() => null) };
    });
    if (r1.status !== 200 || !r1.body?.success) {
      fail(`admin summary API 异常：${JSON.stringify(r1).slice(0, 300)}`);
      await ctx.close();
      await browser.close();
      return;
    }
    const apiA = r1.body.data.data;
    note(`API admin kpis=${JSON.stringify(apiA.kpis.map(k => `${k.label}:${k.value}`))}`);
    note(`API admin 直营校区=${apiA.directCampusComparison.length} 加盟商=${apiA.franchiseComparison.length} trend=${apiA.revenueTrend.length} 点 alerts=${JSON.stringify(apiA.alerts.map(a => ({ k: a.key, n: a.count })))}`);

    // 4 KPI
    const revenueKpi = apiA.kpis.find(k => k.label === "本月营收");
    const expectedRevenue = `¥${(db.revenueCents / 100).toLocaleString("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    if (revenueKpi?.value === expectedRevenue) ok(`本月营收 ${expectedRevenue} 与 DB 一致`);
    else fail(`本月营收 API=${revenueKpi?.value} ≠ DB=${expectedRevenue}`);

    const studentsKpi = apiA.kpis.find(k => k.label === "在校学员");
    if (studentsKpi?.value === db.activeStudents) ok(`在校学员 ${db.activeStudents} 与 DB 一致`);
    else fail(`在校学员 API=${studentsKpi?.value} ≠ DB=${db.activeStudents}`);

    const newOrderKpi = apiA.kpis.find(k => k.label === "本月新签");
    if (newOrderKpi?.value === db.newOrderCount) ok(`本月新签 ${db.newOrderCount} 与 DB 一致`);
    else fail(`本月新签 API=${newOrderKpi?.value} ≠ DB=${db.newOrderCount}`);

    const refundKpi = apiA.kpis.find(k => k.label === "本月退费");
    const expectedRefund = `¥${(db.refundCents / 100).toLocaleString("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    if (refundKpi?.value === expectedRefund) ok(`本月退费 ${expectedRefund} 与 DB 一致`);
    else fail(`本月退费 API=${refundKpi?.value} ≠ DB=${expectedRefund}`);

    // 营收对比项数：直营按校区、加盟按 org 汇总
    if (apiA.directCampusComparison.length === db.directCampusCount) ok(`直营校区对比 ${db.directCampusCount} 个与 DB 一致`);
    else fail(`直营校区对比 API=${apiA.directCampusComparison.length} ≠ DB=${db.directCampusCount}`);
    if (apiA.franchiseComparison.length === db.franchiseOrgCount) ok(`加盟商对比 ${db.franchiseOrgCount} 个（org 汇总）与 DB 一致`);
    else fail(`加盟商对比 API=${apiA.franchiseComparison.length} ≠ DB=${db.franchiseOrgCount}`);

    // 7 天趋势点数
    if (apiA.revenueTrend.length === 7) ok(`营收趋势 7 个数据点`);
    else fail(`营收趋势 API=${apiA.revenueTrend.length} ≠ 7`);

    // BullMQ failed 与 /api/admin/jobs 对比
    const jobsResp = await page.evaluate(async () => {
      const r = await fetch(`/api/admin/jobs`);
      return await r.json();
    });
    const jobsFailedSum = jobsResp.success
      ? jobsResp.data.items.reduce((s, item) => s + (item.counts?.failed ?? 0), 0)
      : -1;
    const apiFailedAlert = apiA.alerts.find(a => a.key === "job-failed")?.count;
    if (apiFailedAlert === jobsFailedSum) ok(`调度任务失败 ${apiFailedAlert} 与 /admin/jobs 聚合一致`);
    else fail(`failed 数 API=${apiFailedAlert} ≠ /admin/jobs=${jobsFailedSum}`);

    // ====== 2) admin 看 campus 视角 ======
    const r2 = await page.evaluate(async () => {
      const r = await fetch(`/api/home/summary?role=campus`);
      return { status: r.status, body: await r.json().catch(() => null) };
    });
    const apiC = r2.body?.data?.data;
    if (r2.status === 200 && apiC && apiC.kpis?.length === 4) {
      ok(`campus 视角 API 返回 4 个 KPI + todaySchedule(${apiC.todaySchedule.length}) + 2 todos + ${apiC.studentWarnings.length} 预警`);
    } else {
      fail(`campus 视角异常`);
    }

    // ====== 3) /home/admin 页面渲染 ======
    await page.goto(`${BASE}/home/admin`);
    await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
    const directBar = await page.locator('text="直营校区营收对比"').count();
    const franchiseBar = await page.locator('text="加盟商营收对比"').count();
    const bar = directBar > 0 && franchiseBar > 0 ? 1 : 0;
    const trend = await page.locator(':text-matches("近.*7.*天营收趋势", "i")').count();
    const reconcile = await page.locator('text="对账异常"').count();
    if (bar > 0 && trend > 0 && reconcile > 0) {
      ok(`/home/admin 渲染 直营+加盟 BarComparison + TrendChart + 异常监控`);
    } else {
      fail(`/home/admin 渲染异常 direct=${directBar} franchise=${franchiseBar} trend=${trend} reconcile=${reconcile}`);
    }

    await ctx.close();
    console.log("\n===== 总结 =====");
    if (process.exitCode) console.log("❌ 部分验证失败"); else console.log("✅ 所有 M5 admin+campus 验证通过");
  } finally {
    await browser.close();
  }
})();
