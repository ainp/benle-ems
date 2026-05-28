/**
 * 修复历史考勤扣课时不足的脏数据
 *
 * 背景：旧 batchAttendance 使用 findFirst + Math.min(deduct, classHour.periodRemains)，
 * 当学生有多条 ClassHour 且首条余额不足时，只扣首条余额导致 attendance.deduct < schedule.deduct。
 *
 * 修复策略：
 * 1. 扫描所有状态为到课/迟到（1/2）且 deduct < schedule.deduct 的 Attendance
 * 2. 对差额执行 FIFO 补扣（跨多条 ClassHour），写 CORRECTION Ledger
 * 3. 更新 Attendance.deduct = schedule.deduct
 * 4. 若余额不足补扣到 schedule.deduct，则按最大可扣量补足
 *
 * 运行：npx tsx scripts/fix-attendance-underdeduct.ts
 */

import { PrismaClient } from "@prisma/client";
import * as Balance from "../src/services/class-hour-balance.service";

const prisma = new PrismaClient({ datasourceUrl: process.env.DIRECT_URL ?? process.env.DATABASE_URL });

async function main() {
  console.log("[fix] 扫描考勤扣课时不足的记录...");

  const candidates = await prisma.attendance.findMany({
    where: {
      status: { in: [1, 2] },
    },
    include: {
      schedule: { include: { class: true } },
    },
  });

  const needFix = candidates.filter((a) => a.deduct < a.schedule.deduct);
  console.log(`[fix] 共 ${candidates.length} 条已扣考勤，其中 ${needFix.length} 条需要补扣`);

  if (needFix.length === 0) {
    console.log("[fix] 无需修复");
    return;
  }

  for (const att of needFix) {
    const missing = att.schedule.deduct - att.deduct;
    const student = await prisma.student.findUnique({ where: { id: att.studentId } });
    console.log(
      `[fix] 考勤 ${att.id} 学生 ${student?.name} 班级 ${att.schedule.class.name} ` +
        `已扣 ${att.deduct} 应扣 ${att.schedule.deduct} 需补 ${missing}`,
    );

    try {
      await prisma.$transaction(async (tx) => {
        const result = await Balance.deduct(tx, {
          studentId: att.studentId,
          courseId: att.schedule.class.courseId,
          periods: missing,
          entryType: "CORRECTION",
          sourceType: "attendance",
          sourceId: att.id,
          description: `脏数据修复：补扣历史考勤差额 ${missing} 节`,
          allowPartial: true,
        });

        const actualTotal = att.deduct + result.totalDeducted;
        await tx.attendance.update({
          where: { id: att.id },
          data: { deduct: actualTotal },
        });

        console.log(
          `  ✓ 补扣 ${result.totalDeducted} 节，跨 ${result.affected.length} 条 ClassHour，` +
            `Attendance.deduct 更新为 ${actualTotal}`,
        );
      });
    } catch (e) {
      console.error(`  ✗ 修复失败：${(e as Error).message}`);
    }
  }

  console.log("[fix] 完成");
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
