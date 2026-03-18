import { prisma } from "@/lib/prisma";
import type { BatchAttendanceInput } from "@/schemas/class";
import { generateAttendanceNo } from "./schedule.helpers";

/** 批量考勤点名（事务：考勤记录 + 扣课时 + Ledger） */
export async function batchAttendance(input: BatchAttendanceInput) {
  const schedule = await prisma.schedule.findUnique({
    where: { id: input.scheduleId },
    include: { class: true },
  });
  if (!schedule) throw new Error("排课不存在");

  return prisma.$transaction(async (tx) => {
    const results: { studentId: string; attendanceId: string; deducted: number }[] = [];

    for (const record of input.records) {
      let deduct = 0;
      let snapPeriodRemains: number | null = null;
      let snapTuitionRemains: number | null = null;

      if (record.status === 1 || record.status === 2) {
        deduct = record.deduct || schedule.deduct;
        const classHour = await tx.classHour.findFirst({
          where: {
            studentId: record.studentId,
            courseId: schedule.class.courseId,
            deprecated: false,
            periodRemains: { gt: 0 },
          },
          orderBy: { createdAt: "asc" },
        });

        if (classHour && deduct > 0) {
          snapPeriodRemains = classHour.periodRemains;
          snapTuitionRemains = classHour.tuitionRemains;
          const actualDeduct = Math.min(deduct, classHour.periodRemains);
          const tuitionDeduct = classHour.unitPrice * actualDeduct;

          await tx.classHour.update({
            where: { id: classHour.id },
            data: {
              periodRemains: { decrement: actualDeduct },
              tuitionRemains: { decrement: Math.min(tuitionDeduct, classHour.tuitionRemains) },
            },
          });

          await tx.classHourLedger.create({
            data: {
              classHourId: classHour.id,
              entryType: "ATTENDANCE",
              delta: -actualDeduct,
              balanceAfter: classHour.periodRemains - actualDeduct,
              sourceType: "attendance",
              sourceId: schedule.id,
              description: `考勤扣课时：${schedule.class.name} ${schedule.startTime}-${schedule.endTime}`,
            },
          });

          deduct = actualDeduct;
        }
      }

      const attendance = await tx.attendance.create({
        data: {
          no: generateAttendanceNo(),
          scheduleId: input.scheduleId,
          studentId: record.studentId,
          status: record.status,
          deduct,
          snapPeriodRemains,
          snapTuitionRemains,
          remark: record.remark,
        },
      });

      results.push({ studentId: record.studentId, attendanceId: attendance.id, deducted: deduct });
    }

    await tx.schedule.update({
      where: { id: input.scheduleId },
      data: { status: 1 },
    });

    return results;
  });
}
