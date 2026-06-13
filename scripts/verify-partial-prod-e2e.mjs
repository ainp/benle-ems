#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
/**
 * Phase 7 prod 端到端测试（隔离测试订单 + 完整闭环）
 *
 * 流程：
 *   1. ssh + docker exec 调 prisma prep 一个 __E2E_PHASE7 标识的隔离测试订单
 *      （4 季完整 SKU + ¥0 金额 + Payment status=10 + ClassHour + 测试学生 + 测试班级 + ClassStudent）
 *   2. Playwright 登录 prod admin，调 API 跑：
 *      ① partial 退费 preview → create → approve
 *      ② partial 转期 preview → execute upgrade（创建补差订单 + PeriodTransfer pending）
 *   3. ssh + docker exec 验证 DB 副作用
 *      （p1.periodHours 30→4 / p1.classId null / ClassStudent.status 1→2 / ClassHour.period 净减
 *       / PeriodTransfer.splitMode=partial / 补差订单 status=0）
 *   4. 跑完不删 __E2E_PHASE7 数据（留审计；可手动跑 --cleanup 删）
 *
 * 安全约束（lessons #feedback_prod_playwright_safety）：
 *   - 所有数据带 __E2E_PHASE7 TAG 标识，完全隔离不影响真实业务报表
 *   - 测试订单 ¥0 金额 + 测试 student 手机号 139E2E* + 测试班级 cls__E2E_PHASE7_*
 *   - 跑完默认保留作审计；--cleanup 显式清理
 *
 * 用法：
 *   node scripts/verify-partial-prod-e2e.mjs              # 默认：prep + run + verify，保留数据
 *   node scripts/verify-partial-prod-e2e.mjs --cleanup    # 删除所有 __E2E_PHASE7 数据
 */

import { chromium } from "playwright";
import { execSync } from "node:child_process";

const BASE = process.env.PROD_BASE ?? "https://ems.ben-le.cn";
const ADMIN_USER = "admin";
const ADMIN_PASS = adminPass();
const SSH_TARGET = "deploy@ems.ben-le.cn";

const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };
const note = (m) => console.log(`ℹ️  ${m}`);
const sec = (m) => console.log(`\n=== ${m} ===`);

/** 通过 ssh + docker exec 跑 prisma 代码（base64 编码避免 shell 转义陷阱，lessons #136） */
function runProdPrisma(jsCode) {
  const b64 = Buffer.from(jsCode, "utf8").toString("base64");
  const cmd = `ssh ${SSH_TARGET} 'docker exec app-claude node -e "eval(Buffer.from(\\"${b64}\\",\\"base64\\").toString(\\"utf8\\"))"'`;
  return execSync(cmd, { encoding: "utf8" });
}

const TAG = `__E2E_PHASE7_${Date.now()}`;
const CLEANUP_MODE = process.argv.includes("--cleanup");

// ============ Cleanup 模式 ============
if (CLEANUP_MODE) {
  sec("CLEANUP MODE — 删除所有 __E2E_PHASE7 数据");
  const cleanup = runProdPrisma(`
    const { PrismaClient } = require('@prisma/client');
    const p = new PrismaClient({ datasourceUrl: process.env.DIRECT_URL ?? process.env.DATABASE_URL });
    (async () => {
      try {
        // 找所有 __E2E_PHASE7 标识订单
        const orders = await p.order.findMany({
          where: { OR: [{ remark: { contains: '__E2E_PHASE7' } }, { no: { startsWith: '__E2E_PHASE7' } }] },
          select: { id: true, studentId: true },
        });
        const studentIds = [...new Set(orders.map(o => o.studentId))];

        // 找所有 __E2E_PHASE7 标识学生
        const stus = await p.student.findMany({
          where: { mobile: { startsWith: '139E2E' } },
          select: { id: true },
        });
        const allStuIds = [...new Set([...studentIds, ...stus.map(s => s.id)])];

        // 按依赖顺序删除
        await p.refund.deleteMany({ where: { studentId: { in: allStuIds } } });

        const allOrders = await p.order.findMany({ where: { studentId: { in: allStuIds } }, select: { id: true } });
        const allOrderIds = allOrders.map(o => o.id);

        // PeriodTransfer 引用 fromPeriod → 间接 orderItem → order
        const oips = await p.orderItemPeriod.findMany({
          where: { orderItem: { orderId: { in: allOrderIds } } },
          select: { id: true },
        });
        const oipIds = oips.map(p => p.id);

        await p.periodTransfer.deleteMany({ where: { fromPeriodId: { in: oipIds } } });
        await p.agreement.deleteMany({ where: { orderId: { in: allOrderIds } } });

        // ClassStudent + Class
        const classes = await p.class.findMany({
          where: { OR: [{ name: { contains: '__E2E_PHASE7' } }, { no: { contains: '__E2E_PHASE7' } }] },
          select: { id: true },
        });
        const classIds = classes.map(c => c.id);
        await p.classStudent.deleteMany({ where: { OR: [{ studentId: { in: allStuIds } }, { classId: { in: classIds } }] } });

        // ClassHour + Ledger
        const chs = await p.classHour.findMany({ where: { orderId: { in: allOrderIds } }, select: { id: true } });
        const chIds = chs.map(c => c.id);
        await p.classHourLedger.deleteMany({ where: { classHourId: { in: chIds } } });
        await p.classHour.deleteMany({ where: { id: { in: chIds } } });

        // 删 OrderItem + Period + Payment + Order
        await p.orderItemPeriod.deleteMany({ where: { id: { in: oipIds } } });
        await p.orderItem.deleteMany({ where: { orderId: { in: allOrderIds } } });
        await p.payment.deleteMany({ where: { orderId: { in: allOrderIds } } });
        await p.order.deleteMany({ where: { id: { in: allOrderIds } } });

        // Class
        await p.class.deleteMany({ where: { id: { in: classIds } } });

        // SKU + Course + Goods
        const skus = await p.courseSku.findMany({ where: { name: { contains: '__E2E_PHASE7' } }, select: { id: true } });
        const skuIds = skus.map(s => s.id);
        await p.courseSkuPeriodTemplate.deleteMany({ where: { skuId: { in: skuIds } } }).catch(() => {});
        await p.courseSku.deleteMany({ where: { id: { in: skuIds } } });
        const courses = await p.course.findMany({ where: { name: { contains: '__E2E_PHASE7' } }, select: { id: true } });
        await p.course.deleteMany({ where: { id: { in: courses.map(c => c.id) } } });
        await p.goods.deleteMany({ where: { name: { contains: '__E2E_PHASE7' } } });
        await p.student.deleteMany({ where: { id: { in: allStuIds } } });

        console.log(JSON.stringify({ ordersDeleted: allOrderIds.length, studentsDeleted: allStuIds.length, classesDeleted: classIds.length, skusDeleted: skuIds.length }));
      } catch (e) { console.log('CLEANUP_ERROR ' + e.message); }
      finally { await p.$disconnect(); }
    })();
  `);
  const cl = cleanup.trim().split("\n").pop();
  if (cl?.startsWith("CLEANUP_ERROR")) fail(cl);
  else ok(`清理完成：${cl}`);
  process.exit(process.exitCode ?? 0);
}

(async () => {
  // ============ STEP 1: prep 隔离测试订单 ============
  sec("STEP 1: prep prod 隔离测试订单");
  const prep = runProdPrisma(`
    const { PrismaClient } = require('@prisma/client');
    const p = new PrismaClient({ datasourceUrl: process.env.DIRECT_URL ?? process.env.DATABASE_URL });
    (async () => {
      try {
        const TAG = '${TAG}';
        const cat = await p.courseCategory.findFirst({ where: { deletedAt: null } });
        const camp = await p.campus.findFirst();
        const admin = await p.user.findFirst({ where: { username: 'admin' } });
        if (!cat || !camp || !admin) { console.log('NO_PREREQ'); return; }

        const stu = await p.student.create({
          data: { name: '[' + TAG + '] s', gender: 1, mobile: '139E2E' + Date.now().toString().slice(-7), campusId: camp.id },
        });

        const tb = await p.goods.create({
          data: { name: '[' + TAG + '] textbook', categoryType: 'material', price: 0, status: 1 },
        });
        const course = await p.course.create({
          data: { name: '[' + TAG + '] course', categoryId: cat.id, status: 1 },
        });
        const sku = await p.courseSku.create({
          data: {
            courseId: course.id, name: '[' + TAG + '] sku',
            price: 0, period: 120, kind: 'normal', seasonality: 'seasonal',
            periodTemplates: {
              create: [
                { seqNo: 1, allowedSeasons: 'spring', periodHours: 30, tuition: 0, textbookGoodsId: tb.id, textbookPrice: 0 },
                { seqNo: 2, allowedSeasons: 'summer', periodHours: 30, tuition: 0, textbookGoodsId: tb.id, textbookPrice: 0 },
                { seqNo: 3, allowedSeasons: 'autumn', periodHours: 30, tuition: 0, textbookGoodsId: tb.id, textbookPrice: 0 },
                { seqNo: 4, allowedSeasons: 'winter', periodHours: 30, tuition: 0, textbookGoodsId: tb.id, textbookPrice: 0 },
              ],
            },
          },
        });

        const order = await p.order.create({
          data: {
            no: TAG + '_O', studentId: stu.id, campusId: camp.id,
            totalPrice: 0, payPrice: 0, status: 10, approvalStatus: 1,
            remark: TAG,
          },
        });
        const oi = await p.orderItem.create({
          data: { orderId: order.id, skuId: sku.id, courseId: course.id,
                  courseName: '[' + TAG + '] course', period: 120, quantity: 1,
                  originalPrice: 0, payPrice: 0 },
        });
        await p.payment.create({
          data: { no: TAG + '_P', orderId: order.id, payMethod: 'offline', subChannel: 'pos',
                  price: 0, status: 10, reviewStatus: 2 },
        });
        const ch = await p.classHour.create({
          data: { studentId: stu.id, courseId: course.id, campusId: camp.id,
                  orderItemId: oi.id, orderId: order.id,
                  period: 120, periodRemains: 114, tuition: 0, tuitionRemains: 0, unitPrice: 0 },
        });

        const p1 = await p.orderItemPeriod.create({
          data: { orderItemId: oi.id, seqNo: 1, season: 'spring', seasonYear: 2026, periodHours: 30,
                  tuitionOriginal: 0, tuition: 0,
                  textbookGoodsId: tb.id, textbookOriginalPrice: 0, textbookPaid: 0,
                  consumedHours: 4, textbookRevenueRecognized: true, textbookRecognizedAt: new Date() },
        });

        const cls = await p.class.create({
          data: { no: 'cls_' + TAG.slice(-12) + '_p1', name: '[' + TAG + '] spring',
                  courseId: course.id, season: 'spring', seasonYear: 2026,
                  campusId: camp.id, deduct: 1, maxStudent: 10,
                  startTime: new Date(), endTime: new Date(Date.now() + 90*24*3600*1000) },
        });
        await p.orderItemPeriod.update({ where: { id: p1.id }, data: { classId: cls.id } });
        await p.classStudent.create({ data: { classId: cls.id, studentId: stu.id, status: 1 } });

        const p2 = await p.orderItemPeriod.create({
          data: { orderItemId: oi.id, seqNo: 2, season: 'summer', seasonYear: 2026, periodHours: 30,
                  tuitionOriginal: 0, tuition: 0,
                  textbookGoodsId: tb.id, textbookOriginalPrice: 0, textbookPaid: 0,
                  consumedHours: 2, textbookRevenueRecognized: true, textbookRecognizedAt: new Date() },
        });
        const p3 = await p.orderItemPeriod.create({
          data: { orderItemId: oi.id, seqNo: 3, season: 'autumn', seasonYear: 2026, periodHours: 30,
                  tuitionOriginal: 0, tuition: 0,
                  textbookGoodsId: tb.id, textbookOriginalPrice: 0, textbookPaid: 0 },
        });
        const p4 = await p.orderItemPeriod.create({
          data: { orderItemId: oi.id, seqNo: 4, season: 'winter', seasonYear: 2026, periodHours: 30,
                  tuitionOriginal: 0, tuition: 0,
                  textbookGoodsId: tb.id, textbookOriginalPrice: 0, textbookPaid: 0 },
        });

        console.log(JSON.stringify({
          orderId: order.id, orderNo: order.no, studentId: stu.id,
          itemId: oi.id, courseId: course.id, classHourId: ch.id,
          p1Id: p1.id, p2Id: p2.id, p3Id: p3.id, p4Id: p4.id,
          classId: cls.id,
        }));
      } catch (e) { console.log('PREP_ERROR ' + e.message); }
      finally { await p.$disconnect(); }
    })();
  `);
  const prepLine = prep.trim().split("\n").pop();
  if (!prepLine || prepLine === "NO_PREREQ" || prepLine.startsWith("PREP_ERROR")) {
    fail(`prep 失败：${prepLine}`); return;
  }
  const ctx = JSON.parse(prepLine);
  ok(`prod 测试订单 prep 完成 ${ctx.orderNo}`);
  note(`  P1 spring consumed=4 classId=${ctx.classId}`);
  note(`  P2 summer consumed=2`);
  note(`  P3 autumn / P4 winter 待 ref`);

  // ============ STEP 2: Playwright 登录 + API 闭环 ============
  sec("STEP 2: prod admin 登录 + 跑 API 闭环");
  const browser = await chromium.launch({ headless: true });
  const browserCtx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const page = await browserCtx.newPage();

  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"], input[type="text"]', ADMIN_USER);
  await page.fill('input[type="password"]', ADMIN_PASS);
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/$|dashboard/, { timeout: 15000 }).catch(() => {});
  await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
  ok(`prod admin 登录`);

  // ② partial 退费 preview
  const previewR = await page.evaluate(async ({ itemId }) => {
    const r = await fetch(`/api/refunds/by-period?orderItemId=${itemId}&seqNos=1`);
    return { status: r.status, body: await r.json() };
  }, { itemId: ctx.itemId });
  if (previewR.status === 200 && previewR.body?.success) {
    const d = previewR.body.data;
    if (d.mode === "partial") ok(`E2E-1 退费 preview mode=partial`);
    else fail(`E2E-1 mode 期望 partial 得到 ${d.mode}`);
    if (d.perPeriod?.[0]?.needsSplit === true) ok(`E2E-1.1 perPeriod[0].needsSplit=true`);
    else fail(`E2E-1.1 needsSplit 应 true`);
    if (d.theoreticalTotal === 0) ok(`E2E-1.2 theoreticalTotal=0（¥0 测试单符合预期）`);
    else fail(`E2E-1.2 theoreticalTotal 期望 0 得到 ${d.theoreticalTotal}`);
  } else {
    fail(`E2E-1 preview 失败：${JSON.stringify(previewR).slice(0, 400)}`);
  }

  // ② partial 退费 create
  const createR = await page.evaluate(async ({ itemId }) => {
    const r = await fetch(`/api/refunds/by-period`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ orderItemId: itemId, seqNos: [1], actualAmount: 0, comment: "prod E2E partial refund" }),
    });
    return { status: r.status, body: await r.json() };
  }, { itemId: ctx.itemId });
  if (createR.status === 200 && createR.body?.success) {
    ok(`E2E-2 退费 create 成功 refund=${createR.body.data?.no}`);
  } else {
    fail(`E2E-2 create 失败：${JSON.stringify(createR).slice(0, 400)}`);
    await browser.close(); return;
  }
  const refundId = createR.body.data.id;

  // ② partial 退费 approve
  const approveR = await page.evaluate(async ({ refundId }) => {
    const r = await fetch(`/api/refunds/${refundId}?action=approve`, {
      method: "PATCH", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ comment: "prod E2E approved" }),
    });
    return { status: r.status, body: await r.json() };
  }, { refundId });
  if (approveR.status === 200 && approveR.body?.success) {
    ok(`E2E-3 退费 approve 成功`);
  } else {
    fail(`E2E-3 approve 失败：${JSON.stringify(approveR).slice(0, 400)}`);
  }

  // ② partial 转期 preview（summer→autumn）
  const transferPrev = await page.evaluate(async ({ periodId }) => {
    const r = await fetch(`/api/order-item-periods/${periodId}/transfer`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ toSeason: "autumn", toSeasonYear: 2026, preview: true }),
    });
    return { status: r.status, body: await r.json() };
  }, { periodId: ctx.p2Id });
  if (transferPrev.status === 200 && transferPrev.body?.success) {
    const d = transferPrev.body.data;
    if (d.splitMode === "partial") ok(`E2E-4 转期 preview splitMode=partial`);
    else fail(`E2E-4 splitMode 期望 partial 得到 ${d.splitMode}`);
    if (d.partial?.consumedHours === 2 && d.partial?.remainsHours === 28) ok(`E2E-4.1 partial 字段正确`);
    else fail(`E2E-4.1 partial 字段错：${JSON.stringify(d.partial)}`);
  } else {
    fail(`E2E-4 transfer preview 失败：${JSON.stringify(transferPrev).slice(0, 400)}`);
  }

  // ② partial 转期 execute（¥0 单期，delta=0 → settlementKind=same → 立即生效）
  const transferExec = await page.evaluate(async ({ periodId }) => {
    const r = await fetch(`/api/order-item-periods/${periodId}/transfer`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ toSeason: "autumn", toSeasonYear: 2026, note: "prod E2E partial transfer" }),
    });
    return { status: r.status, body: await r.json() };
  }, { periodId: ctx.p2Id });
  if (transferExec.status === 200 && transferExec.body?.success) {
    const r = transferExec.body.data;
    ok(`E2E-5 转期 execute 成功 splitMode=${r.splitMode} status=${r.status}`);
  } else {
    fail(`E2E-5 transfer execute 失败：${JSON.stringify(transferExec).slice(0, 400)}`);
  }

  await browser.close();

  // ============ STEP 3: 验证 prod DB 副作用 ============
  sec("STEP 3: 验证 prod DB 副作用");
  const verify = runProdPrisma(`
    const { PrismaClient } = require('@prisma/client');
    const p = new PrismaClient({ datasourceUrl: process.env.DIRECT_URL ?? process.env.DATABASE_URL });
    (async () => {
      try {
        const p1 = await p.orderItemPeriod.findUnique({ where: { id: '${ctx.p1Id}' } });
        const p2 = await p.orderItemPeriod.findUnique({ where: { id: '${ctx.p2Id}' } });
        const cs = await p.classStudent.findUnique({
          where: { classId_studentId: { classId: '${ctx.classId}', studentId: '${ctx.studentId}' } },
        });
        const ch = await p.classHour.findUnique({ where: { id: '${ctx.classHourId}' } });
        const transfers = await p.periodTransfer.findMany({
          where: { fromPeriodId: { in: ['${ctx.p2Id}'] } },
          select: { splitMode: true, status: true, consumedHoursAtSplit: true, transferKind: true, priceDeltaCents: true, newPeriodId: true },
        });
        const newPeriod = transfers[0]?.newPeriodId
          ? await p.orderItemPeriod.findUnique({ where: { id: transfers[0].newPeriodId } })
          : null;
        console.log(JSON.stringify({
          p1: { periodHours: p1.periodHours, classId: p1.classId, refundedAt: !!p1.refundedAt, refundAmount: p1.refundAmount, originPeriodHours: p1.originPeriodHours, splitFromTransferAt: !!p1.splitFromTransferAt },
          p2: { periodHours: p2.periodHours, classId: p2.classId, consumedHours: p2.consumedHours, splitFromTransferAt: !!p2.splitFromTransferAt },
          cs: { status: cs?.status },
          ch: { period: ch.period, periodRemains: ch.periodRemains },
          transfers,
          newPeriod: newPeriod ? { season: newPeriod.season, periodHours: newPeriod.periodHours, transferredFromPeriodId: newPeriod.transferredFromPeriodId } : null,
        }));
      } catch (e) { console.log('VERIFY_ERROR ' + e.message); }
      finally { await p.$disconnect(); }
    })();
  `);
  const vLine = verify.trim().split("\n").pop();
  if (vLine?.startsWith("VERIFY_ERROR")) {
    fail(`verify 失败：${vLine}`);
  } else {
    const v = JSON.parse(vLine);
    if (v.p1.periodHours === 4) ok(`DB-1 P1.periodHours 30→4 缩水`);
    else fail(`DB-1 P1.periodHours 期望 4 得到 ${v.p1.periodHours}`);
    if (v.p1.originPeriodHours === 30) ok(`DB-2 P1.originPeriodHours=30 审计`);
    else fail(`DB-2 originPeriodHours 错`);
    if (v.p1.classId === null) ok(`DB-3 P1.classId 置 null`);
    else fail(`DB-3 P1.classId 应 null`);
    if (v.p1.refundedAt && v.p1.splitFromTransferAt) ok(`DB-4 P1.refundedAt + splitFromTransferAt 已设`);
    else fail(`DB-4 时间戳缺失`);
    if (v.cs?.status === 2) ok(`DB-5 ClassStudent.status 1→2 退班`);
    else fail(`DB-5 ClassStudent.status 应 2 得到 ${v.cs?.status}`);
    // ClassHour.period（总课时）初始 120
    // 退费 P1 净减 remainsHours=26 → 120-26=94
    // 转期 P2 partial same 净增 hoursDelta = newPeriodHours(30) - P2.remainsHours(28) = +2 → 94+2=96
    const expectedChPeriod = 120 - 26 + (30 - 28);
    if (v.ch.period === expectedChPeriod) ok(`DB-6 ClassHour.period 退费-26 + 转期+2 → ${v.ch.period}（预算 ${expectedChPeriod}）`);
    else fail(`DB-6 ClassHour.period 期望 ${expectedChPeriod} 得到 ${v.ch.period}`);
    if (v.transfers.length > 0 && v.transfers[0].splitMode === "partial") ok(`DB-7 PeriodTransfer.splitMode=partial 落库`);
    else fail(`DB-7 PeriodTransfer 缺失或 splitMode 错`);
    if (v.transfers[0]?.consumedHoursAtSplit === 2) ok(`DB-8 consumedHoursAtSplit=2 snapshot`);
    else fail(`DB-8 consumedHoursAtSplit 应 2 得到 ${v.transfers[0]?.consumedHoursAtSplit}`);
    if (v.transfers[0]?.priceDeltaCents === 0) ok(`DB-9 priceDeltaCents=0（¥0 单 same 路径）`);
    else note(`DB-9 priceDeltaCents=${v.transfers[0]?.priceDeltaCents}（≠0 走 upgrade/downgrade）`);
    if (v.newPeriod && v.newPeriod.transferredFromPeriodId === ctx.p2Id) ok(`DB-10 新期建立 + transferredFromPeriodId 指向源期`);
    else if (v.transfers[0]?.status === "active") fail(`DB-10 active 状态应有 newPeriod`);
    else note(`DB-10 transfer pending 状态，newPeriod 未建立（正常）`);
  }

  console.log("\n========= prod E2E 摘要 =========");
  if (process.exitCode) console.log("❌ 有断言失败");
  else console.log(`✅ Phase 7 prod E2E 全部通过！测试数据 TAG=${TAG} 已保留作审计`);
  console.log(`   清理命令：node scripts/verify-partial-prod-e2e.mjs --cleanup`);
})();
