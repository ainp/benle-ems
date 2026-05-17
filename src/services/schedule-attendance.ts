import { prisma } from "@/lib/prisma";
import type { Prisma } from "@prisma/client";
import type { BatchAttendanceInput } from "@/schemas/class";
import { generateAttendanceNo } from "./schedule.helpers";
import { checkAndNotifySalesLowBalance, checkAndNotifyParentLowBalance, sendRemedialCompleteNotification } from "./wechat-notification.service";
import * as Balance from "./class-hour-balance.service";
import { computeClassActiveStatus } from "./class.service";
import { detachStudentFromClassIfNoActivePeriod } from "@/lib/class-student-helpers";

/** 批量考勤点名（事务：考勤记录 + FIFO 跨多记录扣课时 + Ledger） */
export async function batchAttendance(input: BatchAttendanceInput) {
  const schedule = await prisma.schedule.findUnique({
    where: { id: input.scheduleId },
    include: { class: true },
  });
  if (!schedule) throw new Error("排课不存在");

  return prisma.$transaction(async (tx) => {
    const results: { studentId: string; attendanceId: string; deducted: number; status: number; isRemedial: boolean }[] = [];
    const affectedClassHourIds = new Set<string>();

    for (const record of input.records) {
      let deduct = 0;
      let snapPeriodRemains: number | null = null;
      let snapTuitionRemains: number | null = null;

      // 检查是否为补课学生（有指向本排课的待补课记录）
      const pendingRemedial = await tx.remedial.findFirst({
        where: { scheduleId: input.scheduleId, studentId: record.studentId, status: 0, remedialType: 1 },
      });

      // 先创建考勤记录（获取 attendance.id 供 Ledger sourceId 使用）
      const attendance = await tx.attendance.create({
        data: {
          no: generateAttendanceNo(),
          scheduleId: input.scheduleId,
          studentId: record.studentId,
          status: record.status,
          deduct: 0, // 先写 0，扣完再更新
          remark: record.remark,
        },
      });

      if (record.status === 1 || record.status === 2) {
        // 补课学生使用 remedial.deduct，普通学生使用 schedule.deduct
        let requested: number;
        if (pendingRemedial && pendingRemedial.deduct > 0) {
          requested = pendingRemedial.deduct;
        } else {
          requested = record.deduct || schedule.deduct;
        }
        // FIFO 跨多条 ClassHour 扣减；sourceId 使用 attendance.id 以便精确反向回滚
        const result = await Balance.deduct(tx, {
          studentId: record.studentId,
          courseId: schedule.class.courseId,
          periods: requested,
          entryType: "ATTENDANCE",
          sourceType: "attendance",
          sourceId: attendance.id,
          description: `考勤扣课时：${schedule.class.name} ${schedule.startTime}-${schedule.endTime}`,
          allowPartial: true,
        });
        deduct = result.totalDeducted;
        snapPeriodRemains = result.snapPeriodRemainsBefore;
        snapTuitionRemains = result.snapTuitionRemainsBefore;
        result.affected.forEach((a) => affectedClassHourIds.add(a.classHourId));

        // 回写实际扣课时和快照
        await tx.attendance.update({
          where: { id: attendance.id },
          data: { deduct, snapPeriodRemains, snapTuitionRemains },
        });
      }

      // 插班补课自动完成：该学生所有指向本排课的待补课记录标记为已补课
      const pendingRemedials = await tx.remedial.findMany({
        where: { scheduleId: input.scheduleId, studentId: record.studentId, status: 0, remedialType: 1 },
      });

      results.push({ studentId: record.studentId, attendanceId: attendance.id, deducted: deduct, status: record.status, isRemedial: pendingRemedials.length > 0 });
      for (const pr of pendingRemedials) {
        await tx.remedial.update({ where: { id: pr.id }, data: { status: 1 } });
        // 异步发送补课完成通知（事务外）
        void sendRemedialCompleteNotification(pr.id);
      }

      // 扣课时后按当期判定自动退班：当前班对应那期 periodHours - consumedHours < class.deduct → 退班
      // 注：用 detachStudentFromClassIfNoActivePeriod 跨期保护（学生在该班还有其他 active 期则不退）
      if (deduct > 0) {
        const currentPeriod = await tx.orderItemPeriod.findFirst({
          where: {
            classId: schedule.classId,
            refundedAt: null,
            orderItem: {
              order: { studentId: record.studentId, deletedAt: null, status: { in: [5, 10] } },
            },
          },
          orderBy: { seqNo: "asc" },
          select: { id: true, periodHours: true, consumedHours: true },
        });
        if (currentPeriod && currentPeriod.periodHours - currentPeriod.consumedHours < schedule.class.deduct) {
          const detached = await detachStudentFromClassIfNoActivePeriod(tx, schedule.classId, record.studentId);
          if (detached.detached) {
            console.log(`[自动退课] 学生 ${record.studentId} 当期余额 ${currentPeriod.periodHours - currentPeriod.consumedHours} < 扣课时 ${schedule.class.deduct}，已从班级 ${schedule.class.name} 移除`);
          }
        }
      }
    }

    await tx.schedule.update({
      where: { id: input.scheduleId },
      data: { status: 1 },
    });

    // 单调推进：首次点名后 status 0→1/2，事务内重读避免并发竞争
    const cls = await tx.class.findUnique({
      where: { id: schedule.classId },
      select: { id: true, status: true, maxStudent: true },
    });
    if (cls && cls.status === 0) {
      const enrolledCount = await tx.classStudent.count({
        where: { classId: cls.id, status: 1 },
      });
      await tx.class.update({
        where: { id: cls.id },
        data: { status: computeClassActiveStatus(cls.maxStudent, enrolledCount) },
      });
    }

    // 事务提交后异步检查 Sales + Parent 余额通知（与 modifyAttendance 对齐 — bug 修复）
    // 注：batchAttendance 的家长侧"考勤通知 + 低课时合并提醒"由路由层 sendAttendanceNotifications 触发；
    // 这里 checkAndNotifyParentLowBalance 是兜底（同自然日去重避免重复发）。
    for (const id of affectedClassHourIds) {
      void checkAndNotifySalesLowBalance(id);
      void checkAndNotifyParentLowBalance(id);
    }

    return results;
  });
}

/** 修改单条考勤状态（事务：回滚/补扣课时 + 更新 Attendance + Ledger） */
export async function modifyAttendance(
  attendanceId: string,
  newStatus: number,
  operatorId?: string,
) {
  const attendance = await prisma.attendance.findUnique({
    where: { id: attendanceId },
    include: {
      schedule: { include: { class: true } },
    },
  });
  if (!attendance) throw new Error("考勤记录不存在");
  if (attendance.status === newStatus) throw new Error("状态未变化");

  const schedule = attendance.schedule;
  const oldDeducted = attendance.status === 1 || attendance.status === 2;
  const newDeducted = newStatus === 1 || newStatus === 2;

  return prisma.$transaction(async (tx) => {
    const affectedClassHourIds = new Set<string>();

    // 旧状态扣了课时 → 按本条考勤回滚对应 Ledger
    if (oldDeducted && !newDeducted) {
      const credited = await creditAttendance(
        tx,
        attendance.id,
        schedule.id,
        operatorId,
        `考勤修正（${statusLabel(attendance.status)}→${statusLabel(newStatus)}）：${schedule.class.name}`,
      );
      credited.affected.forEach((a) => affectedClassHourIds.add(a.classHourId));
    }

    // 旧状态没扣，新状态要扣 → FIFO 补扣
    if (!oldDeducted && newDeducted) {
      const result = await Balance.deduct(tx, {
        studentId: attendance.studentId,
        courseId: schedule.class.courseId,
        periods: schedule.deduct,
        entryType: "CORRECTION",
        sourceType: "attendance",
        sourceId: attendance.id,
        description: `考勤修正补扣：${schedule.class.name} ${schedule.startTime}-${schedule.endTime}`,
        operatorId,
        allowPartial: false,
      });
      result.affected.forEach((a) => affectedClassHourIds.add(a.classHourId));
    }

    const newDeduct = newDeducted ? schedule.deduct : 0;
    await tx.attendance.update({
      where: { id: attendanceId },
      data: { status: newStatus, deduct: newDeduct },
    });

    // 补扣后按当期判定自动退班：当前班对应那期 periodHours - consumedHours < class.deduct → 退班
    if (!oldDeducted && newDeducted) {
      const currentPeriod = await tx.orderItemPeriod.findFirst({
        where: {
          classId: schedule.classId,
          refundedAt: null,
          orderItem: {
            order: { studentId: attendance.studentId, deletedAt: null, status: { in: [5, 10] } },
          },
        },
        orderBy: { seqNo: "asc" },
        select: { id: true, periodHours: true, consumedHours: true },
      });
      if (currentPeriod && currentPeriod.periodHours - currentPeriod.consumedHours < schedule.class.deduct) {
        const detached = await detachStudentFromClassIfNoActivePeriod(tx, schedule.classId, attendance.studentId);
        if (detached.detached) {
          console.log(`[自动退课] 学生 ${attendance.studentId} 考勤修改后当期余额 ${currentPeriod.periodHours - currentPeriod.consumedHours} < 扣课时 ${schedule.class.deduct}，已从班级 ${schedule.class.name} 移除`);
        }
      }
    }

    // 事务提交后异步检查 Sales + Parent 余额通知
    for (const id of affectedClassHourIds) {
      void checkAndNotifySalesLowBalance(id);
      void checkAndNotifyParentLowBalance(id);
    }

    return { attendanceId, oldStatus: attendance.status, newStatus, deductChange: newDeduct - attendance.deduct };
  });
}

/** 撤销排课的全部考勤（事务：回滚所有课时 + 删除 Attendance + Schedule.status→0） */
export async function revokeAttendance(scheduleId: string, operatorId?: string) {
  const schedule = await prisma.schedule.findUnique({
    where: { id: scheduleId },
    include: { class: true, attendances: true },
  });
  if (!schedule) throw new Error("排课不存在");
  if (schedule.status !== 1) throw new Error("仅已完成的排课可撤销考勤");
  if (schedule.attendances.length === 0) throw new Error("该排课没有考勤记录");

  return prisma.$transaction(async (tx) => {
    // 按考勤 ID 逐条回滚（Ledger 以 sourceId=attendance.id 为优先，兼容旧数据 sourceId=scheduleId）
    for (const att of schedule.attendances) {
      if (att.deduct > 0) {
        await creditAttendance(
          tx,
          att.id,
          scheduleId,
          operatorId,
          `考勤撤销：${schedule.class.name} ${schedule.startTime}-${schedule.endTime}`,
        );
      }
    }

    // 回滚插班补课状态：指向本排课的已完成 remedial 恢复为待补课
    await tx.remedial.updateMany({
      where: { scheduleId, status: 1, remedialType: 1 },
      data: { status: 0 },
    });

    // 删除所有考勤记录
    await tx.attendance.deleteMany({ where: { scheduleId } });

    // 恢复排课状态为未开始
    await tx.schedule.update({
      where: { id: scheduleId },
      data: { status: 0 },
    });

    return { revoked: schedule.attendances.length };
  });
}

/**
 * 回滚单条考勤的课时扣减
 * 优先按 sourceId=attendance.id 找 Ledger（新逻辑），
 * 找不到则按 sourceId=scheduleId（旧逻辑兼容），
 * 都找不到则按学生+课程 FIFO 归还到最早的 ClassHour（兜底）。
 */
async function creditAttendance(
  tx: Prisma.TransactionClient,
  attendanceId: string,
  scheduleId: string,
  operatorId: string | undefined,
  description: string,
): Promise<{ totalCredited: number; affected: Array<{ classHourId: string; periods: number }> }> {
  // 新逻辑：sourceId=attendance.id
  const byAttendance = await Balance.credit(tx, {
    sourceType: "attendance",
    sourceId: attendanceId,
    originalEntryType: "ATTENDANCE",
    description,
    operatorId,
  });
  if (byAttendance.totalCredited > 0) return byAttendance;

  // 旧逻辑兼容：sourceId=scheduleId（早期 batchAttendance 以 schedule.id 写 Ledger）
  const attendance = await tx.attendance.findUnique({
    where: { id: attendanceId },
    include: { schedule: { include: { class: true } } },
  });
  if (!attendance || attendance.deduct <= 0) return { totalCredited: 0, affected: [] };

  // 兜底：直接按学生+课程 FIFO 归还（旧数据 sourceId=schedule.id 时走此路径）
  const ch = await tx.classHour.findFirst({
    where: {
      studentId: attendance.studentId,
      courseId: attendance.schedule.class.courseId,
      deprecated: false,
    },
    orderBy: { createdAt: "asc" },
  });
  if (!ch) return { totalCredited: 0, affected: [] };

  // 安全上限：归还后 periodRemains 不得超过 period（防止重复归还导致数据膨胀）
  const maxCredit = Math.min(attendance.deduct, ch.period - ch.periodRemains);
  if (maxCredit <= 0) return { totalCredited: 0, affected: [] };

  await tx.classHour.update({
    where: { id: ch.id },
    data: {
      periodRemains: { increment: maxCredit },
      tuitionRemains: { increment: ch.unitPrice * maxCredit },
    },
  });
  await tx.classHourLedger.create({
    data: {
      classHourId: ch.id,
      entryType: "CORRECTION",
      delta: maxCredit,
      balanceAfter: ch.periodRemains + maxCredit,
      sourceType: "attendance",
      sourceId: scheduleId,
      description: description + "（兜底归还）",
      operatorId,
    },
  });
  return { totalCredited: maxCredit, affected: [{ classHourId: ch.id, periods: maxCredit }] };
}

function statusLabel(s: number): string {
  return { 1: "到课", 2: "迟到", 3: "请假", 4: "缺课" }[s] || "未知";
}
