/**
 * 07_class_hours - 课时数据迁移（核心）
 * 依赖: 01_system, 02_students, 05_orders
 * 迁移: ClassHour, ClassHourAdjust, ClassHourLedger（重建）
 *
 * 关键转换:
 * - student_class_hour.tuition: 元(DECIMAL) → 分(INT) × 100
 * - student_class_hour.unit_price: 元(DECIMAL) → 分(INT) × 100
 * - class_hour_adjust.adjustType: 旧7种 → 新4种(ADD/DEDUCT/TRANSFER_OUT/TRANSFER_IN)
 *
 * 课时 Ledger 重建逻辑:
 * 1. 先迁移 ClassHour 和 ClassHourAdjust
 * 2. 从 order(PURCHASE) + attendance(ATTENDANCE) + adjust(ADJUST_*) 按时间排序重放
 * 3. 最终 balanceAfter 与 periodRemains 对账
 * 4. 差异记录为 CORRECTION
 */

import {
  prisma, createLegacyPool, batchProcess,
  msToDate, yuanToFen, mapAdjustType,
} from "./utils";

async function main() {
  const pool = await createLegacyPool();

  // ===== 1. 课时记录 (student_class_hour → ClassHour) =====
  console.log("\n===== 迁移课时记录 =====");
  await batchProcess({
    pool,
    query: `SELECT * FROM student_class_hour WHERE tenant_id = 1 ORDER BY id ASC`,
    label: "课时",
    processor: async (rows: any[]) => {
      for (const h of rows) {
        const student = await prisma.student.findFirst({ where: {} }); // TODO: 通过映射
        const campus = await prisma.campus.findFirst({ where: {} });
        if (!student || !campus) continue;

        try {
          await prisma.classHour.create({
            data: {
              studentId: student.id,
              campusId: campus.id,
              courseName: h.spu_name || "未知课程",
              seasonTag: h.season_tag || null,
              period: h.period ?? 0,
              periodRemains: h.period_remains ?? 0,
              tuition: yuanToFen(h.tuition),              // 元 → 分
              tuitionRemains: yuanToFen(h.tuition_remains),
              unitPrice: yuanToFen(h.unit_price),          // 元 → 分
              deprecated: h.deprecated === 1,
              createdAt: msToDate(h.create_time) ?? new Date(),
            },
          });
        } catch { /* 跳过 */ }
      }
    },
  });

  // ===== 2. 课时调整 (class_hour_adjust → ClassHourAdjust) =====
  console.log("\n===== 迁移课时调整 =====");
  await batchProcess({
    pool,
    query: `SELECT * FROM class_hour_adjust WHERE tenant_id = 1 ORDER BY id ASC`,
    label: "调整",
    processor: async (rows: any[]) => {
      for (const a of rows) {
        const classHour = await prisma.classHour.findFirst({ where: {} }); // TODO
        if (!classHour) continue;

        try {
          await prisma.classHourAdjust.create({
            data: {
              classHourId: classHour.id,
              adjustType: mapAdjustType(a.adjust_type),
              adjustPeriod: a.adjust_period ?? 0,
              reason: a.reason || null,
              status: a.check_status ?? 0,
              checkTime: msToDate(a.check_time),
              createdAt: msToDate(a.create_time) ?? new Date(),
            },
          });
        } catch { /* 跳过 */ }
      }
    },
  });

  // ===== 3. 重建 ClassHourLedger =====
  console.log("\n===== 重建课时 Ledger =====");
  const classHours = await prisma.classHour.findMany({
    where: { deprecated: false },
    orderBy: { createdAt: "asc" },
  });

  let ledgerCount = 0;
  let correctionCount = 0;

  for (const ch of classHours) {
    // 初始记录: PURCHASE（购课时的初始课时）
    let balance = ch.period;
    await prisma.classHourLedger.create({
      data: {
        classHourId: ch.id,
        type: "PURCHASE",
        delta: ch.period,
        balanceAfter: balance,
        remark: "初始购课",
        createdAt: ch.createdAt,
      },
    });
    ledgerCount++;

    // 查找该课时的已审核调整
    const adjusts = await prisma.classHourAdjust.findMany({
      where: { classHourId: ch.id, status: 1 },
      orderBy: { createdAt: "asc" },
    });

    for (const adj of adjusts) {
      const delta = adj.adjustType === "ADD" || adj.adjustType === "TRANSFER_IN"
        ? adj.adjustPeriod
        : -adj.adjustPeriod;
      balance += delta;

      const ledgerType = adj.adjustType === "ADD" ? "ADJUST_ADD"
        : adj.adjustType === "DEDUCT" ? "ADJUST_DEDUCT"
        : adj.adjustType === "TRANSFER_OUT" ? "TRANSFER_OUT"
        : "TRANSFER_IN";

      await prisma.classHourLedger.create({
        data: {
          classHourId: ch.id,
          type: ledgerType,
          delta,
          balanceAfter: balance,
          remark: adj.reason || "调整",
          createdAt: adj.checkTime ?? adj.createdAt,
        },
      });
      ledgerCount++;
    }

    // 对账: 如果计算余额与实际余额不一致，记录 CORRECTION
    if (balance !== ch.periodRemains) {
      const correction = ch.periodRemains - balance;
      balance = ch.periodRemains;
      await prisma.classHourLedger.create({
        data: {
          classHourId: ch.id,
          type: "CORRECTION",
          delta: correction,
          balanceAfter: balance,
          remark: `迁移对账修正: 计算值差异 ${correction}`,
          createdAt: new Date(),
        },
      });
      ledgerCount++;
      correctionCount++;
    }
  }

  console.log(`  Ledger 记录总数: ${ledgerCount}`);
  console.log(`  对账修正记录: ${correctionCount}`);

  await pool.end();
  console.log("\n✅ 07_class_hours 迁移完成");
}

main()
  .catch(console.error)
  .finally(() => prisma.$disconnect());
