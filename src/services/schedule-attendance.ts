import { prisma } from "@/lib/prisma";
import { runScopedTx } from "@/lib/prisma-rls-context";
import type { Prisma } from "@prisma/client";
import type { BatchAttendanceInput } from "@/schemas/class";
import { withOrgScope, type OrgScopeInput } from "@/lib/org-scope";
import { generateAttendanceNo } from "./schedule.helpers";
import { checkAndNotifySalesLowBalance, checkAndNotifyParentLowBalance, sendRemedialCompleteNotification } from "./wechat-notification.service";
import * as Balance from "./class-hour-balance.service";
import { computeClassActiveStatus } from "./class.service";
import { ACTIVE_PAID_ORDER_STATUSES } from "@/lib/order-status";
import { resolveRootCategoryId, toAccountType, type AccountType } from "@/lib/account-type";

/**
 * 扣课时后按当期判定自动退班 — 共用守卫
 *
 * 不变量（与入班守卫 enrollStudents 完全一致）：学生是班级 C 的有效在读成员
 *   ⟺ 至少有一条关联 active 期 `periodHours - consumedHours ≥ C.deduct`（够下次点名）。
 * 点名扣课时后若该学生在本班的【全部】active 期都 < 扣课时 → 退出班级（status 1→2）。
 *
 * ⚠️ 历史 bug（2026-06-16 修）：本函数原先调 detachStudentFromClassIfNoActivePeriod 且未传 excludePeriodId，
 *   而触发它的当期此刻仍是「classId=本班 / 未退费 / 订单已支付」→ 必被该 helper 自己数进 otherActive(≥1)
 *   → 永不退班（休眠失效）。退费/转期路径正确传了 excludePeriodId 故无此问题。
 *   这里改为直接按「所有在班期最高剩余」判定，不再复用该 helper（其「有任一未退期即保留」语义只适用退费/转期）。
 */
/**
 * 解析班级的账户键(现行体系)。
 * accountType 空 → 历史班级(返回 {null, null},走 OrderItemPeriod 老逻辑);
 * accountType 非空但品类无法解析 → 抛错 fail-closed(防跨品类误扣)。
 */
async function resolveClassAccountKey(cls: {
  accountType: string | null;
  categoryId: string | null;
  name: string;
}): Promise<{ accountType: AccountType | null; rootCategoryId: string | null }> {
  const at = toAccountType(cls.accountType);
  if (!at) return { accountType: null, rootCategoryId: null };
  const rootCategoryId = await resolveRootCategoryId(cls.categoryId, prisma);
  if (!rootCategoryId) {
    throw new Error(`班级 ${cls.name} 标记为现行体系（${at}）但无法解析课程品类（categoryId 缺失）`);
  }
  return { accountType: at, rootCategoryId };
}

async function checkAndDetachIfPeriodLow(
  tx: Prisma.TransactionClient,
  args: {
    classId: string;
    studentId: string;
    classDeduct: number;
    className: string;
    reasonHint: string;
    /** 现行体系账户键(由 resolveClassAccountKey 得出);空=历史班级走 OrderItemPeriod 逻辑 */
    accountType?: AccountType | null;
    rootCategoryId?: string | null;
  },
): Promise<void> {
  if (args.classDeduct <= 0) return; // 不扣课时的班级无「余额不足」概念

  let maxRemaining: number;
  if (args.accountType) {
    // ===== 现行体系：按账户余额(ClassHour 池)判定,而非 OrderItemPeriod =====
    // 账户池化后「够不够下次点名」= 该学生该品类该账户的总剩余课时。
    const agg = await tx.classHour.aggregate({
      where: {
        studentId: args.studentId,
        rootCategoryId: args.rootCategoryId ?? undefined,
        accountType: args.accountType,
        deprecated: false,
      },
      _sum: { periodRemains: true },
    });
    maxRemaining = agg._sum.periodRemains ?? 0;
  } else {
    // ===== 历史：原 OrderItemPeriod 逻辑(一行不变) =====
    // 「已支付订单」口径 = ACTIVE_PAID_ORDER_STATUSES（5/10/20），与入班守卫 / 退费转期 detach helper /
    // 迁移回填 08f 统一。⚠️ 必须含 20（已对账）：订单上课消耗后由财务对账推进到 20，漏掉则对账后该期不可见
    // → ① 耗尽学员漏退（复发用户问题）② 误把另有已对账期(有课时)的学员当无期错退（lessons #309）。
    const linkedPeriods = await tx.orderItemPeriod.findMany({
      where: {
        classId: args.classId,
        refundedAt: null,
        orderItem: {
          order: { studentId: args.studentId, deletedAt: null, status: { in: [...ACTIVE_PAID_ORDER_STATUSES] } },
        },
      },
      select: { periodHours: true, consumedHours: true },
    });
    if (linkedPeriods.length === 0) return; // 无关联期：不由本规则管（历史/占位数据），与既有行为一致
    maxRemaining = Math.max(...linkedPeriods.map((p) => p.periodHours - p.consumedHours));
  }

  if (maxRemaining >= args.classDeduct) return; // 仍够下次点名 → 保留在班

  // 余额不足以支付下次扣课时 → 退出班级（status 1→2，幂等：仅当前在读才改）
  const cs = await tx.classStudent.findUnique({
    where: { classId_studentId: { classId: args.classId, studentId: args.studentId } },
    select: { status: true },
  });
  if (cs?.status !== 1) return;
  await tx.classStudent.update({
    where: { classId_studentId: { classId: args.classId, studentId: args.studentId } },
    data: { status: 2 },
  });
  console.log(`[自动退课] 学生 ${args.studentId} ${args.reasonHint}余额 ${maxRemaining} < 扣课时 ${args.classDeduct}，已从班级 ${args.className} 移除`);
}

/** 批量考勤点名（事务：考勤记录 + FIFO 跨多记录扣课时 + Ledger）— 入口加 org 守卫 */
export async function batchAttendance(input: BatchAttendanceInput, orgScope: OrgScopeInput) {
  const schedule = await prisma.schedule.findFirst({
    where: withOrgScope({ id: input.scheduleId }, orgScope),
    include: { class: true },
  });
  if (!schedule) throw new Error("排课不存在");

  // 现行体系账户键(班级级别,算一次):决定扣课时/自动退班走账户池(rootCat+accountType)还是 courseId(历史)
  const classAccountKey = await resolveClassAccountKey(schedule.class);

  const recordStudentIds = input.records.map((r) => r.studentId);

  // ① org 数据完整性守卫（安全底线，独立于调用者 scope）：
  // 考勤对象必须与本排课同属一个 org（student.org === schedule.org 单值比较）。
  // 为何不是「学生 org ∈ 调用者 orgIds 集合」：多 org scope 用户（orgIds=[A,B]）即便能看到两个 org，
  // 也不能在 A org 的排课上给 B org 学生点名——Balance.deduct 扣的是该学生 ClassHour（其 org 随学生派生），
  // 这是跨组织扣课时。member/remedial 业务检查也不能兜（历史脏 ClassStudent 行 / 跨 org 学生持指向本排课的 remedial）。
  // 口径对齐：排课归属与学生归属都取 denormalized 的 `organizationId` 列（与 withOrgScope/RLS/getOrgIdBySchedule 同一真理源），
  // 不再用 class.campus 关系链重新派生——否则两条路径漂移（如班级改派校区而冗余列未更新）会引入跨 org 回归。
  // 不变量与调用者 scope 无关，对 orgScopeAll 同样成立。
  const expectedOrgId = schedule.organizationId;
  const recordStudents = await prisma.student.findMany({
    where: { id: { in: recordStudentIds } },
    select: { id: true, organizationId: true },
  });
  const studentOrgMap = new Map(recordStudents.map((s) => [s.id, s.organizationId]));
  // fail-closed：拒绝以下任一情况——
  // (a) 学生不存在（不在 map）；
  // (b) 排课归属为空（expectedOrgId == null）；
  // (c) 学生归属为空（sOrg == null）；
  // (d) 学生 org 与排课 org 不相等。
  // 关键：nullable 列的 `!==` 比较会把 null===null 当成相等放行，必须先各自非空再比较，
  // 否则两条都未回填的脏数据（学生 org=null、排课 org=null）会被当成「同 org」而通过守卫。
  // prod 已 backfill（schedules/students null-org 行均为 0），此处仅为防御历史/未来脏数据兜底。
  const crossOrg = recordStudentIds.filter((sid) => {
    if (!studentOrgMap.has(sid)) return true;
    const sOrg = studentOrgMap.get(sid);
    return expectedOrgId == null || sOrg == null || sOrg !== expectedOrgId;
  });
  if (crossOrg.length > 0) throw new Error("存在跨组织的考勤对象");

  // ② 业务收口：考勤对象必须是本班在读成员，或对本排课有待补课记录（插班补课）。
  // 防止给同 org 内、非本班的学生乱点名扣课时。
  const [members, remedials] = await Promise.all([
    prisma.classStudent.findMany({
      where: { classId: schedule.classId, studentId: { in: recordStudentIds }, status: 1 },
      select: { studentId: true },
    }),
    prisma.remedial.findMany({
      where: { scheduleId: input.scheduleId, studentId: { in: recordStudentIds }, status: 0, remedialType: 1 },
      select: { studentId: true },
    }),
  ]);
  const allowedStudentIds = new Set([
    ...members.map((m) => m.studentId),
    ...remedials.map((r) => r.studentId),
  ]);
  const invalid = recordStudentIds.filter((sid) => !allowedStudentIds.has(sid));
  if (invalid.length > 0) throw new Error("存在不属于该班级的考勤对象");

  const completedRemedialIds: string[] = [];
  const attendanceResults = await runScopedTx(async (tx) => {
    const results: { studentId: string; attendanceId: string; deducted: number; status: number; isRemedial: boolean }[] = [];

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
          rootCategoryId: classAccountKey.rootCategoryId,
          accountType: classAccountKey.accountType,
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
        // 收集待通知 ID，事务提交后体外发送（helper 内部用全局 prisma，不能在 runScopedTx 体内触发守卫）
        completedRemedialIds.push(pr.id);
      }

      if (deduct > 0) {
        await checkAndDetachIfPeriodLow(tx, {
          classId: schedule.classId,
          studentId: record.studentId,
          classDeduct: schedule.class.deduct,
          className: schedule.class.name,
          reasonHint: "",
          accountType: classAccountKey.accountType,
          rootCategoryId: classAccountKey.rootCategoryId,
        });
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

    return results;
  });

  // 事务提交后再发补课完成通知（fire-and-forget；helper 内部用全局 prisma，须在 runScopedTx 体外执行）
  for (const id of completedRemedialIds) void sendRemedialCompleteNotification(id);
  return attendanceResults;
}

/** 修改单条考勤状态（事务：回滚/补扣课时 + 更新 Attendance + Ledger）— 入口加 org 守卫 */
export async function modifyAttendance(
  attendanceId: string,
  newStatus: number,
  orgScope: OrgScopeInput,
  operatorId?: string,
) {
  const attendance = await prisma.attendance.findFirst({
    where: withOrgScope({ id: attendanceId }, orgScope),
    include: {
      schedule: { include: { class: true } },
    },
  });
  if (!attendance) throw new Error("考勤记录不存在");
  if (attendance.status === newStatus) throw new Error("状态未变化");

  const schedule = attendance.schedule;
  const classAccountKey = await resolveClassAccountKey(schedule.class);
  const oldDeducted = attendance.status === 1 || attendance.status === 2;
  const newDeducted = newStatus === 1 || newStatus === 2;

  const affectedClassHourIds = new Set<string>();
  const modifyResult = await runScopedTx(async (tx) => {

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
        rootCategoryId: classAccountKey.rootCategoryId,
        accountType: classAccountKey.accountType,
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

    if (!oldDeducted && newDeducted) {
      await checkAndDetachIfPeriodLow(tx, {
        classId: schedule.classId,
        studentId: attendance.studentId,
        classDeduct: schedule.class.deduct,
        className: schedule.class.name,
        reasonHint: "考勤修改后",
        accountType: classAccountKey.accountType,
        rootCategoryId: classAccountKey.rootCategoryId,
      });
    }

    return { attendanceId, oldStatus: attendance.status, newStatus, deductChange: newDeduct - attendance.deduct };
  });

  // 事务提交后再检查 Sales + Parent 余额通知（fire-and-forget；helper 用全局 prisma，须在 runScopedTx 体外执行）
  for (const id of affectedClassHourIds) {
    void checkAndNotifySalesLowBalance(id);
    void checkAndNotifyParentLowBalance(id);
  }

  return modifyResult;
}

/** 撤销排课的全部考勤（事务：回滚所有课时 + 删除 Attendance + Schedule.status→0）— 入口加 org 守卫 */
export async function revokeAttendance(
  scheduleId: string,
  orgScope: OrgScopeInput,
  operatorId?: string,
) {
  const schedule = await prisma.schedule.findFirst({
    where: withOrgScope({ id: scheduleId }, orgScope),
    include: { class: true, attendances: true },
  });
  if (!schedule) throw new Error("排课不存在");
  if (schedule.status !== 1) throw new Error("仅已完成的排课可撤销考勤");
  if (schedule.attendances.length === 0) throw new Error("该排课没有考勤记录");

  return runScopedTx(async (tx) => {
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
