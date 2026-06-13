#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// Playwright 验证（dev）：点「标记对账异常」后弹窗自动切换到三出口面板（不需要再按"详情"）
//
// 流程：登录 admin → 财务对账 tab → 找 reviewStatus=1 + status=5 + offline 的支付单
//      → 点对应行的「审核」按钮打开弹窗 → 填说明 → 点「标记对账异常」
//      → 不关弹窗，验证三个新按钮（重新对账通过 / 金额不符退款 / 确认丢账并关闭）可见
// __E2E_anomaly_auto_switch

import { chromium } from "playwright";
import { execSync } from "node:child_process";

const BASE = process.env.BASE ?? "http://localhost:20300";
const ADMIN_USER = "admin";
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
  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const page = await ctx.newPage();

  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"], input[type="text"]', ADMIN_USER);
  await page.fill('input[type="password"]', ADMIN_PASS);
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/$|dashboard/, { timeout: 15000 }).catch(() => {});
  await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
  await page.goto(`${BASE}/finance`);
  await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
  const sessionCheck = await page.evaluate(async () => {
    const r = await fetch(`/api/orders?status=5&page=1&pageSize=1`);
    return { status: r.status };
  });
  if (sessionCheck.status !== 200) { fail(`session 未就绪：${JSON.stringify(sessionCheck)}`); await browser.close(); return; }
  ok("登录 admin（session ok）");
  const setup = await page.evaluate(async () => {
    const r = await fetch("/api/campuses?simple=true", { cache: "no-store" });
    if (!r.ok) return { error: `campuses ${r.status}` };
    const j = await r.json();
    if (!j.success || !j.data?.length) return { error: "no campuses" };
    const first = j.data[0];
    localStorage.setItem("ems-campus", JSON.stringify({
      state: { campusId: first.id, campusName: first.name, campusList: j.data }, version: 0,
    }));
    return { campusId: first.id, campusName: first.name };
  });
  if (setup?.error) { fail(`setup 失败：${setup.error}`); await browser.close(); return; }
  const currentCampus = setup.campusId;
  note(`默认校区：${currentCampus}（${setup.campusName}）`);

  // Prisma prep：在该校区下找一个 status=0 订单，建 offline Payment(status=5, reviewStatus=1)
  const prepOut = prismaExec(`
    const order = await p.order.findFirst({
      where: { status: 0, approvalStatus: { in: [0, 2] }, campusId: '${currentCampus}' },
      select: { id: true, no: true, payPrice: true, campusId: true },
    });
    if (!order) { console.log('NO_ORDER'); return; }
    const existing = await p.payment.findUnique({ where: { orderId: order.id } });
    if (existing) await p.payment.update({ where: { id: existing.id }, data: { orderId: null } });
    const pay = await p.payment.create({
      data: {
        no: 'P_E2E_AUTO_SWITCH_' + Date.now(),
        orderId: order.id,
        price: order.payPrice,
        status: 5,
        payMethod: 'offline',
        subChannel: 'pos',
        proofImages: ['__E2E_anomaly_auto_switch'],
        reviewStatus: 1,
      },
    });
    await p.order.update({ where: { id: order.id }, data: { status: 5 } });
    console.log('PREPARED:' + JSON.stringify({ orderId: order.id, orderNo: order.no, campusId: order.campusId, paymentId: pay.id, paymentNo: pay.no }));
  `);
  const match = prepOut.match(/PREPARED:(\{.+\})/);
  if (!match) { fail(`prep 失败：${prepOut}`); await browser.close(); return; }
  const target = JSON.parse(match[1]);
  note(`目标 ${target.orderNo} → Payment ${target.paymentNo}（${target.paymentId}）`);

  // 重新加载财务页拉取新的 payment
  await page.reload();
  await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});

  // 切到「支付管理」tab（默认应该已经是）+ 筛 reviewStatus=1
  // 直接通过 Payment.no 在 DOM 里找到对应行
  await page.waitForTimeout(1500);
  const rowFound = await page.locator(`tr:has-text("${target.paymentNo}")`).count();
  if (rowFound === 0) {
    fail(`财务页找不到目标行 ${target.paymentNo}（可能 reviewStatus 筛选/校区不对）`);
    await page.screenshot({ path: "/tmp/anomaly-auto-switch-no-row.png", fullPage: true });
    await browser.close();
    return;
  }
  ok(`财务页找到目标行 ${target.paymentNo}`);

  // 点该行的「审核」按钮
  const row = page.locator(`tr:has-text("${target.paymentNo}")`).first();
  await row.locator('button:has-text("审核"), button:has-text("对账")').first().click();
  await page.waitForTimeout(500);

  // 弹窗应该打开 + 有"标记对账异常"按钮
  const anomalyBtn = page.locator('button:has-text("标记对账异常"), button:has-text("标记异常")').first();
  if ((await anomalyBtn.count()) === 0) {
    fail("弹窗没有「标记对账异常」按钮");
    await page.screenshot({ path: "/tmp/anomaly-auto-switch-no-btn.png", fullPage: true });
    await browser.close();
    return;
  }
  ok("弹窗已打开，「标记对账异常」按钮可见");

  // 填说明
  await page.fill('textarea', "__E2E_anomaly_auto_switch 测试 dev");
  await anomalyBtn.click();
  await page.waitForTimeout(1500);

  // 关键断言：弹窗仍然打开
  const dialogOpen = await page.locator('[role="dialog"]').count();
  if (dialogOpen === 0) { fail("弹窗被关闭了（期望仍打开自动切到三出口）"); await browser.close(); return; }
  ok("弹窗仍打开（未关闭）");

  // 三出口按钮都出现了
  const reapproveBtn = await page.locator('button:has-text("重新对账通过")').count();
  const mismatchBtn = await page.locator('button:has-text("金额不符退款")').count();
  const lostBtn = await page.locator('button:has-text("确认丢账并关闭")').count();
  if (reapproveBtn > 0) ok('"重新对账通过" 按钮已出现');
  else fail('"重新对账通过" 按钮未出现');
  if (mismatchBtn > 0) ok('"金额不符退款" 按钮已出现');
  else fail('"金额不符退款" 按钮未出现');
  if (lostBtn > 0) ok('"确认丢账并关闭" 按钮已出现');
  else fail('"确认丢账并关闭" 按钮未出现');

  // 顶部 banner 应显示「对账异常 — 待处理」
  const banner = await page.locator('text=对账异常 — 待处理').count();
  if (banner > 0) ok('顶部 banner「对账异常 — 待处理」已出现');
  else fail('顶部 banner「对账异常 — 待处理」未出现');

  // 历史标记段应显示「刚刚」+ 刚提交的说明
  const justNow = await page.locator('text=历史标记（刚刚）').count();
  if (justNow > 0) ok('历史标记标题显示「（刚刚）」');
  else fail('历史标记未显示「（刚刚）」标识');
  const commentShown = await page.locator('text=__E2E_anomaly_auto_switch 测试 dev').count();
  if (commentShown > 0) ok('刚提交的说明在历史标记段显示');
  else fail('刚提交的说明未在历史标记段显示');

  // 截图存证
  await page.screenshot({ path: "/tmp/anomaly-auto-switch-success.png", fullPage: true });

  await browser.close();
  if (process.exitCode === 1) console.log("\n❌ 验证未全通过");
  else console.log("\n🎉 标记异常自动切三出口面板验证通过");
})();
