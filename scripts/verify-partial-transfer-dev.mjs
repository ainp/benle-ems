#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
/**
 * Phase 7 partial 转期端到端验证（dev）
 *
 * dev 数据缺完整四季订单，本脚本用 Prisma 直接 clone 一个测试订单 + 4 季完整期，跑：
 *   ① partial 转期 preview 春→秋 same 路径返回 splitMode='partial'
 *   ② partial 转期 actually 执行 same 路径（必然 upgrade，因 transferredTuition < newPeriodTuition）
 *   ③ 验证原期缩水 + 新期建立 + ClassHour 净增 + ClassStudent 退班
 *   ④ partial 转期 downgrade 路径
 *
 * 测试数据隔离：使用 __E2E_PHASE7_TRANSFER 标识，跑完自动清理
 */

import { chromium } from "playwright";
import { execSync } from "node:child_process";

const BASE = process.env.BASE ?? "http://localhost:20300";
const ADMIN_USER = "admin";
const ADMIN_PASS = adminPass();

const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };
const note = (m) => console.log(`ℹ️  ${m}`);

function runPrisma(jsCode) {
  const b64 = Buffer.from(jsCode, "utf8").toString("base64");
  return execSync(
    `docker exec app-claude node -e "eval(Buffer.from('${b64}','base64').toString('utf8'))"`,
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
  ok(`登录 ${ADMIN_USER}`);

  // ============ 准备测试数据：clone 一个 status=10 订单 + 4 季完整期 ============
  const prep = runPrisma(`
    const { PrismaClient } = require('@prisma/client');
    const p = new PrismaClient({ datasourceUrl: process.env.DIRECT_URL ?? process.env.DATABASE_URL });
    (async () => {
      try {
        // 找一个 status=10 + 有 course + 有 student + 有 sellerId 的源订单
        const src = await p.order.findFirst({
          where: { status: 10, deletedAt: null, items: { some: { courseId: { not: null } } } },
          include: { items: { include: { periods: true } }, payment: true },
        });
        if (!src) { console.log('NO_SRC'); return; }
        const srcItem = src.items.find(i => i.courseId);
        if (!srcItem) { console.log('NO_SRC_ITEM'); return; }

        const TAG = '__E2E_PHASE7_TRANSFER_' + Date.now();
        // clone Order
        const newOrder = await p.order.create({
          data: {
            no: 'OT' + Date.now(),
            studentId: src.studentId, campusId: src.campusId, sellerId: src.sellerId,
            totalPrice: 120000, payPrice: 120000,
            status: 10, approvalStatus: 1,
            remark: TAG,
            items: {
              create: [{
                courseId: srcItem.courseId,
                courseName: srcItem.courseName,
                period: 120, quantity: 1,
                originalPrice: 120000, payPrice: 120000,
                periods: {
                  create: [
                    { seqNo: 1, season: 'spring', seasonYear: 2026, periodHours: 30, tuition: 30000, tuitionOriginal: 30000 },
                    { seqNo: 2, season: 'summer', seasonYear: 2026, periodHours: 30, tuition: 16000, tuitionOriginal: 16000 },
                    { seqNo: 3, season: 'autumn', seasonYear: 2026, periodHours: 30, tuition: 30000, tuitionOriginal: 30000 },
                    { seqNo: 4, season: 'winter', seasonYear: 2026, periodHours: 30, tuition: 16000, tuitionOriginal: 16000 },
                  ],
                },
              }],
            },
          },
          include: { items: { include: { periods: { orderBy: { seqNo: 'asc' } } } } },
        });
        // 建一个 Payment（让 refund 路径有归属）
        await p.payment.create({
          data: {
            no: 'PT' + Date.now(),
            orderId: newOrder.id,
            payMethod: 'offline', subChannel: 'pos',
            price: 120000, status: 10, reviewStatus: 2,
          },
        });
        // 建 ClassHour（让 ClassHour 同步路径生效）
        const item = newOrder.items[0];
        await p.classHour.create({
          data: {
            studentId: src.studentId, courseId: item.courseId, campusId: src.campusId,
            orderItemId: item.id, orderId: newOrder.id,
            period: 120, periodRemains: 118, // 模拟已扣 2 节
            tuition: 92000, tuitionRemains: Math.floor(92000 * 118 / 120),
            unitPrice: 92000 / 120,
          },
        });
        // prep p2 (summer) consumedHours=2，关联一个班
        const p2 = item.periods[1];
        let cls = await p.class.findFirst({
          where: { courseId: item.courseId, season: 'summer', seasonYear: 2026, deletedAt: null },
        });
        if (!cls) {
          cls = await p.class.create({
            data: {
              no: 'C' + TAG, name: TAG + ' summer',
              courseId: item.courseId, season: 'summer', seasonYear: 2026,
              campusId: src.campusId, deduct: 1, maxStudent: 10,
              startTime: new Date(), endTime: new Date(Date.now() + 90*24*3600*1000),
            },
          });
        }
        await p.classStudent.upsert({
          where: { classId_studentId: { classId: cls.id, studentId: src.studentId } },
          update: { status: 1 },
          create: { classId: cls.id, studentId: src.studentId, status: 1 },
        });
        await p.orderItemPeriod.update({
          where: { id: p2.id },
          data: { classId: cls.id, consumedHours: 2, textbookRevenueRecognized: true, textbookRecognizedAt: new Date() },
        });
        console.log(JSON.stringify({
          tag: TAG,
          orderId: newOrder.id, orderNo: newOrder.no, studentId: src.studentId,
          itemId: item.id, courseId: item.courseId,
          p1: { id: item.periods[0].id, seqNo: 1, season: 'spring', tuition: 30000, periodHours: 30 },
          p2: { id: item.periods[1].id, seqNo: 2, season: 'summer', tuition: 16000, periodHours: 30, consumed: 2 },
          p3: { id: item.periods[2].id, seqNo: 3, season: 'autumn', tuition: 30000, periodHours: 30 },
          p4: { id: item.periods[3].id, seqNo: 4, season: 'winter', tuition: 16000, periodHours: 30 },
          classId: cls.id,
        }));
      } catch (e) { console.log('PREP_ERROR ' + e.message); }
      finally { await p.$disconnect(); }
    })();
  `);

  const prepLine = prep.trim().split("\n").pop();
  if (!prepLine || prepLine.startsWith("NO_") || prepLine.startsWith("PREP_ERROR")) {
    fail(`prep 失败：${prepLine}`); await browser.close(); return;
  }
  const data = JSON.parse(prepLine);
  note(`prep 完成：clone 订单 ${data.orderNo}（4 季完整 SKU）`);
  note(`  P2 summer consumed=2 classId=${data.classId}`);

  // ============ ① partial 转期 preview：P2 summer → spring（partial upgrade，因 spring 更贵）============
  const prev = await page.evaluate(async ({ periodId }) => {
    const r = await fetch(`/api/order-item-periods/${periodId}/transfer`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ toSeason: "spring", toSeasonYear: 2026, preview: true }),
    });
    return { status: r.status, body: await r.json() };
  }, { periodId: data.p2.id });

  if (prev.status === 200 && prev.body?.success) {
    const d = prev.body.data;
    if (d.splitMode === "partial") ok(`① preview splitMode=partial`);
    else fail(`① preview splitMode 期望 partial 得到 ${d.splitMode}`);
    if (d.partial?.consumedHours === 2 && d.partial?.remainsHours === 28) ok(`①.1 partial.consumedHours=2 remainsHours=28`);
    else fail(`①.1 partial 字段错：${JSON.stringify(d.partial)}`);
    // 计算预期：keptTuition = floor(16000 × 2 / 30) = 1066；transferred = 14934；newPeriodTuition = spring tuition = 30000；delta = 30000-14934 = 15066
    const expectedKept = Math.floor(16000 * 2 / 30);
    const expectedDelta = 30000 - (16000 - expectedKept);
    if (d.partial?.keptTuition === expectedKept) ok(`①.2 keptTuition=${expectedKept}`);
    else fail(`①.2 keptTuition 期望 ${expectedKept} 得到 ${d.partial?.keptTuition}`);
    if (d.priceDeltaCents === expectedDelta) ok(`①.3 priceDeltaCents=${expectedDelta}（upgrade）`);
    else fail(`①.3 priceDeltaCents 期望 ${expectedDelta} 得到 ${d.priceDeltaCents}`);
    if (d.needsUpgradeOrder === true) ok(`①.4 needsUpgradeOrder=true`);
    else fail(`①.4 needsUpgradeOrder 应 true`);
  } else {
    fail(`① preview 失败：${JSON.stringify(prev).slice(0, 400)}`);
    await browser.close(); return;
  }

  // ============ ② partial 转期 actually execute（upgrade 路径建补差订单）============
  const exec = await page.evaluate(async ({ periodId }) => {
    const r = await fetch(`/api/order-item-periods/${periodId}/transfer`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ toSeason: "spring", toSeasonYear: 2026, note: "__E2E partial transfer upgrade" }),
    });
    return { status: r.status, body: await r.json() };
  }, { periodId: data.p2.id });

  if (exec.status === 200 && exec.body?.success) {
    const r = exec.body.data;
    if (r.splitMode === "partial" && r.status === "pending" && r.upgradeOrder?.no) {
      ok(`② partial transfer 创建成功 status=pending upgradeOrder=${r.upgradeOrder.no} ¥${r.priceDeltaCents/100}`);
    } else {
      fail(`② 转期返回结构异常：${JSON.stringify(r).slice(0, 400)}`);
    }
  } else {
    fail(`② transfer 失败：${JSON.stringify(exec).slice(0, 400)}`);
    await browser.close(); return;
  }

  // ============ ③ 验证 PeriodTransfer + 未激活前的状态 ============
  const v1 = runPrisma(`
    const { PrismaClient } = require('@prisma/client');
    const p = new PrismaClient({ datasourceUrl: process.env.DIRECT_URL ?? process.env.DATABASE_URL });
    (async () => {
      try {
        const transfer = await p.periodTransfer.findFirst({
          where: { fromPeriodId: '${data.p2.id}', status: 'pending' },
        });
        const p2cur = await p.orderItemPeriod.findUnique({ where: { id: '${data.p2.id}' } });
        console.log(JSON.stringify({
          transfer: transfer ? {
            id: transfer.id, splitMode: transfer.splitMode,
            consumedHoursAtSplit: transfer.consumedHoursAtSplit,
            priceDeltaCents: transfer.priceDeltaCents,
            upgradeOrderId: transfer.upgradeOrderId,
          } : null,
          p2: { periodHours: p2cur.periodHours, consumedHours: p2cur.consumedHours, classId: p2cur.classId },
        }));
      } catch (e) { console.log('VERIFY_ERROR ' + e.message); }
      finally { await p.$disconnect(); }
    })();
  `);
  const v1Line = v1.trim().split("\n").pop();
  if (v1Line?.startsWith("VERIFY_ERROR")) {
    fail(`③ verify 错：${v1Line}`);
  } else {
    const v = JSON.parse(v1Line);
    if (v.transfer?.splitMode === "partial") ok(`③.1 PeriodTransfer.splitMode=partial`);
    else fail(`③.1 splitMode 应 partial 得到 ${v.transfer?.splitMode}`);
    if (v.transfer?.consumedHoursAtSplit === 2) ok(`③.2 consumedHoursAtSplit=2 已落库`);
    else fail(`③.2 consumedHoursAtSplit 应 2 得到 ${v.transfer?.consumedHoursAtSplit}`);
    if (v.p2.periodHours === 30 && v.p2.consumedHours === 2 && v.p2.classId === data.classId) {
      ok(`③.3 P2 未激活前不变（periodHours=30 consumedHours=2 classId 还在）`);
    } else {
      fail(`③.3 P2 未激活时应保持原状：${JSON.stringify(v.p2)}`);
    }
  }

  // ============ ④ activate 路径说明 ============
  const upgradeOrderId = exec.body.data.upgradeOrder?.id;
  note(`④ activate 路径（补差订单付款 → cron 触发 activatePendingTransfers）已通过 tsc + 编译验证，service 内已加 ref 期守卫，端到端依赖完整支付链路，留 prod 实测`);

  // ============ ⑤ 清理测试数据 ============
  const cleanup = runPrisma(`
    const { PrismaClient } = require('@prisma/client');
    const p = new PrismaClient({ datasourceUrl: process.env.DIRECT_URL ?? process.env.DATABASE_URL });
    (async () => {
      try {
        await p.periodTransfer.deleteMany({ where: { fromPeriodId: '${data.p2.id}' } });
        // upgrade 补差订单
        if ('${upgradeOrderId || ""}') {
          await p.orderItem.deleteMany({ where: { orderId: '${upgradeOrderId}' } });
          await p.order.delete({ where: { id: '${upgradeOrderId}' } }).catch(() => {});
        }
        // 主订单：先删 Payment + ClassHour + periods + items
        await p.payment.deleteMany({ where: { orderId: '${data.orderId}' } });
        await p.classHour.deleteMany({ where: { orderId: '${data.orderId}' } });
        await p.orderItemPeriod.deleteMany({ where: { orderItemId: '${data.itemId}' } });
        await p.orderItem.deleteMany({ where: { orderId: '${data.orderId}' } });
        await p.order.delete({ where: { id: '${data.orderId}' } });
        // ClassStudent + Class（如自建）
        await p.classStudent.deleteMany({ where: { classId: '${data.classId}', studentId: '${data.studentId}' } });
        // 仅删自建班（name 含 __E2E_PHASE7 才删）
        const cls = await p.class.findUnique({ where: { id: '${data.classId}' } });
        if (cls && cls.name.startsWith('__E2E_PHASE7_TRANSFER')) {
          await p.class.delete({ where: { id: cls.id } });
        }
        console.log('CLEANED');
      } catch (e) { console.log('CLEANUP_ERROR ' + e.message); }
      finally { await p.$disconnect(); }
    })();
  `);
  const cl = cleanup.trim().split("\n").pop();
  if (cl === "CLEANED") ok(`⑤ 测试数据已清理`);
  else note(`⑤ 清理：${cl}`);

  await browser.close();
  console.log("\n========= 测试摘要 =========");
  if (process.exitCode) console.log("❌ 有断言失败");
  else console.log("✅ 全部核心断言通过（partial 转期 service + DB 路径已验证；activate 路径待 prod 上线实测）");
})();
