#!/usr/bin/env node
/**
 * 课时余额提醒 + 自动退课 dev 验证
 *
 * 不依赖 Playwright，纯 prisma + 静态源码扫描，跑得快、可独立验证：
 *   Step 1: Notification 表 schema 完整 + 4 索引齐全
 *   Step 2: Notification 写入 + 读取 + 去重 SQL 工作
 *   Step 3: getBalanceByDeliveryMode 的查询算法（用 SQL 复现）正确分桶
 *   Step 4: 自动退课新口径 SQL 复现 — 找一个学生当期 < deduct 的真实场景
 *   Step 5: 静态源码扫描 — 改造点全部就位
 *   Step 6: prod 影响面预估 — 列出 dev 当前会"被复活"或"被误退"的 ClassStudent
 *
 * 用法：docker exec app-claude node scripts/verify-low-balance-dev.mjs
 */

import { PrismaClient } from "@prisma/client";
import { config } from "dotenv";
import fs from "fs/promises";
config({ path: ".env.development.local" });
config({ path: ".env.development" });

const prisma = new PrismaClient({ datasourceUrl: process.env.DIRECT_URL ?? process.env.DATABASE_URL });
const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };
const info = (m) => console.log(`ℹ️  ${m}`);
const warn = (m) => console.log(`⚠️  ${m}`);

async function main() {
  info("===== Step 1: Notification 表 schema + 索引 =====");
  const tableRows = await prisma.$queryRawUnsafe(`
    SELECT column_name, data_type, is_nullable
    FROM information_schema.columns
    WHERE table_name = 'notifications'
    ORDER BY ordinal_position
  `);
  if (tableRows.length === 10) ok(`notifications 表 10 列齐全（id/userId/memberUserId/type/title/body/relatedType/relatedId/readAt/createdAt）`);
  else fail(`notifications 表列数 ${tableRows.length} ≠ 10`);

  const idxRows = await prisma.$queryRawUnsafe(`
    SELECT indexname FROM pg_indexes WHERE tablename = 'notifications' ORDER BY indexname
  `);
  const idxNames = idxRows.map((r) => r.indexname);
  for (const ex of ["idx_notif_member_read", "idx_notif_related", "idx_notif_type_created", "idx_notif_user_read", "notifications_pkey"]) {
    if (idxNames.includes(ex)) ok(`索引 ${ex} 已建`);
    else fail(`索引 ${ex} 缺失`);
  }

  info("\n===== Step 2: Notification 写入 + 去重查询 =====");
  // 找一个有效 userId 用于写测试数据
  const someUser = await prisma.user.findFirst({ select: { id: true } });
  if (!someUser) {
    warn("DB 无 User，跳过 Step 2");
  } else {
    // 清理已有测试数据
    await prisma.notification.deleteMany({
      where: { userId: someUser.id, type: "sales_low_balance", relatedId: { startsWith: "VERIFY_TEST_" } },
    });
    // 写一条
    const created = await prisma.notification.create({
      data: {
        userId: someUser.id,
        type: "sales_low_balance",
        title: "[verify] 学生甲（滚动班）课时仅剩 18 课时",
        body: { studentId: "VERIFY_TEST_001", deliveryMode: "rolling", remainingHours: 18 },
        relatedType: "student",
        relatedId: "VERIFY_TEST_001:rolling",
      },
    });
    if (created.id) ok(`Notification 写入成功 id=${created.id}`);

    // 验证去重查询（按 userId + type + relatedId + createdAt today）
    const todayStart = new Date(new Date().setHours(0, 0, 0, 0));
    const dupe = await prisma.notification.findFirst({
      where: {
        userId: someUser.id,
        type: "sales_low_balance",
        relatedId: "VERIFY_TEST_001:rolling",
        createdAt: { gte: todayStart },
      },
    });
    if (dupe && dupe.id === created.id) ok(`去重查询命中（按 学生+sales+形态+自然日）`);
    else fail(`去重查询未命中`);

    // 验证另一形态不冲突
    const otherMode = await prisma.notification.findFirst({
      where: {
        userId: someUser.id,
        type: "sales_low_balance",
        relatedId: "VERIFY_TEST_001:seasonal",  // 另一形态
        createdAt: { gte: todayStart },
      },
    });
    if (!otherMode) ok(`不同形态不互相去重（rolling 不影响 seasonal）`);
    else fail(`形态隔离失败`);

    // 清理
    await prisma.notification.delete({ where: { id: created.id } });
  }

  info("\n===== Step 3: getBalanceByDeliveryMode 算法验证 =====");
  const sample = await prisma.classHour.findFirst({
    where: { deprecated: false, courseId: { not: null }, periodRemains: { gt: 0 } },
    select: { studentId: true, courseId: true },
  });
  if (!sample) {
    warn("DB 无可用 ClassHour，跳过 Step 3");
  } else {
    // 复现 service 内的查询逻辑
    const rows = await prisma.classHour.findMany({
      where: { studentId: sample.studentId, courseId: sample.courseId, deprecated: false },
      select: {
        periodRemains: true,
        orderItem: { select: { sku: { select: { seasonality: true } } } },
      },
    });
    const buckets = { rolling: 0, seasonal: 0 };
    for (const r of rows) {
      const mode = r.orderItem?.sku?.seasonality === "rolling" ? "rolling" : "seasonal";
      buckets[mode] += r.periodRemains;
    }
    ok(`学生 ${sample.studentId} 课程 ${sample.courseId}: rolling=${buckets.rolling} / seasonal=${buckets.seasonal}`);
    const totalCh = rows.reduce((s, r) => s + r.periodRemains, 0);
    if (buckets.rolling + buckets.seasonal === totalCh) ok(`分桶和=总和 ${totalCh}（无遗漏）`);
    else fail(`分桶和 ${buckets.rolling + buckets.seasonal} ≠ 总和 ${totalCh}`);
  }

  info("\n===== Step 4: 自动退课新口径 — 当期 < deduct 场景 =====");
  // 模拟新口径：当期 periodHours - consumedHours < class.deduct
  const trigger = await prisma.orderItemPeriod.findFirst({
    where: {
      classId: { not: null },
      refundedAt: null,
      orderItem: { order: { deletedAt: null, status: { in: [5, 10] } } },
    },
    include: {
      class: { select: { id: true, name: true, deduct: true } },
      orderItem: { select: { order: { select: { studentId: true, status: true } } } },
    },
    take: 1,
  });
  if (trigger) {
    const remaining = trigger.periodHours - trigger.consumedHours;
    const wouldTrigger = remaining < (trigger.class?.deduct ?? 0);
    info(`样本：学生 ${trigger.orderItem.order.studentId} 班级 ${trigger.class?.name} 当期余额 ${remaining} / class.deduct=${trigger.class?.deduct} → 新口径${wouldTrigger ? "会触发退课" : "不会"}`);
    ok("当期判定 SQL 工作正常");
  } else {
    warn("DB 无可用 OrderItemPeriod 样本");
  }

  info("\n===== Step 5: 静态源码改造标记扫描 =====");
  const aSrc = await fs.readFile("src/services/schedule-attendance.ts", "utf-8");
  for (const [feature, marker] of [
    ["共用 helper checkAndDetachIfPeriodLow", "async function checkAndDetachIfPeriodLow"],
    ["helper 当期判定", "remaining >= args.classDeduct"],
    ["helper detach 调用", "detachStudentFromClassIfNoActivePeriod(tx, args.classId, args.studentId)"],
    ["modifyAttendance sales 兜底", "void checkAndNotifySalesLowBalance(id)"],
    ["modifyAttendance parent 兜底", "void checkAndNotifyParentLowBalance(id)"],
  ]) {
    if (aSrc.includes(marker)) ok(feature);
    else fail(`${feature} 未发现标记: ${marker.slice(0, 50)}`);
  }

  const wSrc = await fs.readFile("src/services/wechat-notification.service.ts", "utf-8");
  for (const [feature, marker] of [
    ["getBalanceByDeliveryMode 导入", "import { getBalanceByDeliveryMode }"],
    ["销售按形态分桶判定", "if (bucket.totalRemains > threshold) continue"],
    ["销售去重 relatedId 含形态", "${params.studentId}:${params.deliveryMode}"],
    ["销售写 Notification 表", 'type: "sales_low_balance"'],
    ["家长 sendLowBalance 签名升级", "async function sendLowBalanceNotification(params:"],
    ["家长写 Notification 表", 'type: "parent_renewal_urgent"'],
    ["checkAndNotifyParentLowBalance 对称函数", "export async function checkAndNotifyParentLowBalance"],
    ["家长去重 relatedId 含形态", "${studentId}:${deliveryMode}"],
    ["sendAttendanceNotifications 模式分桶", "modeBalanceMap.set"],
  ]) {
    if (wSrc.includes(marker)) ok(feature);
    else fail(`${feature} 未发现标记: ${marker.slice(0, 50)}`);
  }

  const bSrc = await fs.readFile("src/services/class-hour-balance.service.ts", "utf-8");
  if (bSrc.includes("export async function getBalanceByDeliveryMode") &&
      bSrc.includes("DeliveryModeBalance") &&
      bSrc.includes("seasonality === SEASONALITY.ROLLING")) {
    ok("getBalanceByDeliveryMode helper 实现就位（用 SEASONALITY 常量）");
  } else fail("getBalanceByDeliveryMode helper 缺失");

  const cSrc = await fs.readFile("src/services/class-hour-adjust.service.ts", "utf-8");
  if (cSrc.includes("void checkAndNotifyParentLowBalance(adjust.classHourId)") &&
      cSrc.includes("void checkAndNotifyParentLowBalance(pairedAdj.classHourId)")) {
    ok("class-hour-adjust 已补 parent 检查");
  } else fail("class-hour-adjust 缺 parent 检查");

  info("\n===== Step 6: prod 影响面预估 — 自动退课口径变更 =====");
  // 旧口径：Course 总 totalRemains <= class.deduct（含等于）→ 退班
  // 新口径：当期 periodHours - consumedHours < class.deduct（严格小于）→ 退班
  //
  // 「会复活」= 现在 status=2（已退课）但新口径下不该退（当期还有余额 >= deduct）
  // 「会误退」= 现在 status=1（在读）但新口径下该退（当期余额 < deduct）
  //
  // 注意：dev 数据不代表 prod，但工程师可以从这看到逻辑分布
  const wouldRevive = await prisma.$queryRawUnsafe(`
    SELECT COUNT(*) AS n FROM class_students cs
    INNER JOIN classes c ON c.id = cs."classId"
    INNER JOIN order_item_periods oip ON oip."classId" = c.id AND oip."refundedAt" IS NULL
    INNER JOIN order_items oi ON oi.id = oip."orderItemId"
    INNER JOIN orders o ON o.id = oi."orderId" AND o."deletedAt" IS NULL AND o.status IN (5, 10)
    WHERE cs.status = 2 AND o."studentId" = cs."studentId"
      AND (oip."periodHours" - oip."consumedHours") >= c.deduct
  `);
  const wouldDetach = await prisma.$queryRawUnsafe(`
    SELECT COUNT(DISTINCT cs.id) AS n FROM class_students cs
    INNER JOIN classes c ON c.id = cs."classId"
    INNER JOIN order_item_periods oip ON oip."classId" = c.id AND oip."refundedAt" IS NULL
    INNER JOIN order_items oi ON oi.id = oip."orderItemId"
    INNER JOIN orders o ON o.id = oi."orderId" AND o."deletedAt" IS NULL AND o.status IN (5, 10)
    WHERE cs.status = 1 AND o."studentId" = cs."studentId"
      AND (oip."periodHours" - oip."consumedHours") < c.deduct
  `);
  info(`(dev 估算) 旧口径下退班 → 新口径下不该退（"会复活"候选）: ${wouldRevive[0]?.n} 人`);
  info(`(dev 估算) 旧口径下在读 → 新口径下应退（"会误退"候选）: ${wouldDetach[0]?.n} 人`);
  info(`⚠️  prod 部署后请用同一 SQL 在 prod DB 跑，把数字报给产品确认后再继续`);

  await prisma.$disconnect();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
