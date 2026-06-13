#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// Playwright 验证（dev）：首页 M2 finance collector 真实数据接入
//
// 验证项：
//   1) admin 登录访问 /home/finance，summary API 返回真实计数（4 件套 + KPI + 三方分布 + 告警）
//   2) DB 直查与 API 返回数字一致（同口径）
//   3) Page 渲染 KPI 卡片显示 ¥ 货币格式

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

(async () => {
  note(`BASE=${BASE}`);

  // ====== DB 直查：4 件套 + 本月入账（admin 全公司视角，campusId=undefined） ======
  const dbOut = prismaExec(`
    const monthStart = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
    const monthEnd = new Date(new Date().getFullYear(), new Date().getMonth() + 1, 1);
    monthEnd.setMilliseconds(monthEnd.getMilliseconds() - 1);
    const [voucherPending, reconcileAnomaly, refundPending, periodRefundPending] = await Promise.all([
      p.payment.count({ where: { reviewStatus: 1 } }),
      p.payment.count({ where: { reviewStatus: 3 } }),
      p.refund.count({ where: { approvalStatus: 0, refundType: { not: 2 } } }),
      p.refund.count({ where: { approvalStatus: 0, refundType: 2 } }),
    ]);
    const monthIncoming = await p.payment.aggregate({
      _sum: { price: true }, _count: true,
      where: {
        status: 10,
        OR: [
          { successTime: { gte: monthStart, lte: monthEnd } },
          { reviewTime: { gte: monthStart, lte: monthEnd } },
        ],
      },
    });
    const inFlight = await p.payment.aggregate({
      _sum: { price: true }, _count: true,
      where: { status: 5 },
    });
    console.log('DB:' + JSON.stringify({
      voucherPending, reconcileAnomaly, refundPending, periodRefundPending,
      monthIncomingCents: monthIncoming._sum.price ?? 0,
      monthIncomingCount: monthIncoming._count ?? 0,
      inFlightCents: inFlight._sum.price ?? 0,
      inFlightCount: inFlight._count ?? 0,
    }));
  `);
  const match = dbOut.match(/DB:(\{.+\})/);
  if (!match) { fail(`DB 直查失败：${dbOut}`); return; }
  const db = JSON.parse(match[1]);
  note(`DB voucherPending=${db.voucherPending} reconcileAnomaly=${db.reconcileAnomaly} refundPending=${db.refundPending} periodRefundPending=${db.periodRefundPending}`);
  note(`DB monthIncoming=${db.monthIncomingCents/100}元(${db.monthIncomingCount}笔) inFlight=${db.inFlightCents/100}元(${db.inFlightCount}笔)`);

  // ====== Playwright 登录 admin 拉 API ======
  const browser = await chromium.launch({ headless: true });
  try {
    const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
    const page = await ctx.newPage();
    await page.goto(`${BASE}/login`);
    await page.fill('input[name="username"], input[type="text"]', ADMIN_USER);
    await page.fill('input[type="password"]', ADMIN_PASS);
    await page.click('button[type="submit"]');
    await page.waitForURL((url) => !url.toString().includes("/login"), { timeout: 15000 }).catch(() => {});
    await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});

    // 管理员校区下拉默认会自动选择第一个 campus，导致 API 自动带 campusId。
    // 我们直接调 API（不带 campusId），让 resolveCampusFilter 对 super_admin 视为全公司。
    const apiResult = await page.evaluate(async () => {
      const r = await fetch(`/api/home/summary?role=finance`);
      return { status: r.status, body: await r.json().catch(() => null) };
    });
    if (apiResult.status !== 200 || !apiResult.body?.success) {
      fail(`API 异常：${JSON.stringify(apiResult).slice(0, 300)}`);
      return;
    }
    const apiData = apiResult.body.data.data;
    note(`API todos=${JSON.stringify(apiData.todos.map(t => ({ k: t.key, n: t.count })))}`);
    note(`API kpis=${JSON.stringify(apiData.kpis.map(k => k.value))}`);
    note(`API channelDist=${apiData.channelDistribution.length} 项 alerts=${apiData.alerts.length} 项`);

    // ====== 断言 4 件套数字与 DB 一致 ======
    const todoMap = Object.fromEntries(apiData.todos.map(t => [t.key, t.count]));
    if (todoMap["voucher-pending"] === db.voucherPending) ok(`凭证待审 ${db.voucherPending} 与 DB 一致`);
    else fail(`凭证待审 API=${todoMap["voucher-pending"]} ≠ DB=${db.voucherPending}`);

    if (todoMap["reconcile-anomaly"] === db.reconcileAnomaly) ok(`对账异常 ${db.reconcileAnomaly} 与 DB 一致`);
    else fail(`对账异常 API=${todoMap["reconcile-anomaly"]} ≠ DB=${db.reconcileAnomaly}`);

    if (todoMap["refund-pending"] === db.refundPending) ok(`退款审批 ${db.refundPending} 与 DB 一致`);
    else fail(`退款审批 API=${todoMap["refund-pending"]} ≠ DB=${db.refundPending}`);

    if (todoMap["period-refund-pending"] === db.periodRefundPending) ok(`按期退审批 ${db.periodRefundPending} 与 DB 一致`);
    else fail(`按期退审批 API=${todoMap["period-refund-pending"]} ≠ DB=${db.periodRefundPending}`);

    // ====== 断言 KPI 显示格式 ======
    const kpiLabels = apiData.kpis.map(k => k.label);
    const expected = ["本月入账", "在途资金", "本月退款", "净流入"];
    if (JSON.stringify(kpiLabels) === JSON.stringify(expected)) ok(`KPI 顺序与标签正确：${kpiLabels.join(" / ")}`);
    else fail(`KPI 顺序异常：${JSON.stringify(kpiLabels)}`);

    const moneyPattern = /^¥[0-9,]+(\.[0-9]{2})?$/;
    const allMoney = apiData.kpis.every(k => moneyPattern.test(String(k.value)));
    if (allMoney) ok(`KPI value 全为 ¥xxx 格式`);
    else fail(`KPI value 格式异常：${JSON.stringify(apiData.kpis.map(k => k.value))}`);

    // ====== 断言 KPI 数字与 DB 一致 ======
    const incoming = apiData.kpis.find(k => k.label === "本月入账");
    const expectedIncoming = `¥${(db.monthIncomingCents / 100).toLocaleString("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    if (incoming?.value === expectedIncoming) ok(`本月入账金额一致：${expectedIncoming}`);
    else fail(`本月入账 API=${incoming?.value} ≠ 预期=${expectedIncoming}`);

    const inFlightApi = apiData.kpis.find(k => k.label === "在途资金");
    const expectedInFlight = `¥${(db.inFlightCents / 100).toLocaleString("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    if (inFlightApi?.value === expectedInFlight) ok(`在途资金金额一致：${expectedInFlight}`);
    else fail(`在途资金 API=${inFlightApi?.value} ≠ 预期=${expectedInFlight}`);

    // ====== 访问 /home/finance 页面确认渲染 ======
    await page.goto(`${BASE}/home/finance`);
    await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
    const renderedKpi = await page.locator('text="本月入账"').count();
    if (renderedKpi > 0) ok(`/home/finance 页面渲染「本月入账」标签`);
    else fail(`/home/finance 页面未渲染 KPI`);

    const renderedTodo = await page.locator('text="凭证待审"').count();
    if (renderedTodo > 0) ok(`/home/finance 页面渲染「凭证待审」TodoCard`);
    else fail(`/home/finance 页面未渲染 TodoCard`);

    await ctx.close();
    console.log("\n===== 总结 =====");
    if (process.exitCode) console.log("❌ 部分验证失败"); else console.log("✅ 所有 M2 finance 验证通过");
  } finally {
    await browser.close();
  }
})();
