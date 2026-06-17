import { prisma } from "@/lib/prisma";
import { runScopedTx } from "@/lib/prisma-rls-context";
import { withOrgScope, buildOrgScopeClause, type OrgScopeInput } from "@/lib/org-scope";
import type {
  CreateRemedialInput,
  UpdateRemedialInput,
  RemedialQueryInput,
  PendingRemedialQueryInput,
  BatchCreateRemedialInput,
} from "@/schemas/class";
import { Prisma } from "@prisma/client";
import * as Balance from "./class-hour-balance.service";
import { resolveRootCategoryId, toAccountType } from "@/lib/account-type";
import { sendRemedialCompleteNotification } from "./wechat-notification.service";

const ERR_SAME_CLASS = "插班补课不可选学生原班的排课";

/**
 * Remedial 无 organizationId 直列（campusId nullable，studentId 非空）→ 走 student.organizationId 嵌套。
 * Student 有 organizationId canonical 直列，比 nullable campus 更可靠。
 */
function remedialOrgWhere(orgScope: OrgScopeInput): Prisma.RemedialWhereInput {
  if (orgScope.orgScopeAll) return {};
  const orgIds = orgScope.orgIds.length > 0 ? orgScope.orgIds : ["__NO_ORG__"];
  return { student: { organizationId: { in: orgIds } } };
}

/** 向后兼容：旧补课记录 deduct=0 视为原始排课的 deduct */
function effectiveDeduct(remedialDeduct: number, scheduleDeduct: number): number {
  return remedialDeduct > 0 ? remedialDeduct : scheduleDeduct;
}

/** 创建补课安排 */
export async function createRemedial(input: CreateRemedialInput, orgScope: OrgScopeInput) {
  // 入口守卫：考勤记录必须在可见 org（Attendance 有 organizationId 直列）
  const attendance = await prisma.attendance.findFirst({
    where: withOrgScope({ id: input.attendanceId }, orgScope),
  });
  if (!attendance) throw new Error("考勤记录不存在");
  if (attendance.status !== 3 && attendance.status !== 4) {
    throw new Error("仅请假或缺课的考勤可安排补课");
  }
  // 入口守卫：补课对象学生必须在可见 org（Student 有直列）——补课最终扣的是该生 ClassHour
  const studentInScope = await prisma.student.findFirst({
    where: withOrgScope({ id: input.studentId }, orgScope),
    select: { id: true },
  });
  if (!studentInScope) throw new Error("学生不存在");

  const origSchedule = await prisma.schedule.findUnique({
    where: { id: attendance.scheduleId },
    select: { deduct: true, campusId: true, classId: true },
  });
  const origDeduct = origSchedule?.deduct ?? 0;

  // 校验：已补课时总量不超过原始 deduct（允许多条补课记录）
  const existingRemedials = await prisma.remedial.findMany({
    where: { attendanceId: input.attendanceId, status: { in: [0, 1] } },
    select: { deduct: true },
  });
  const sumRemedied = existingRemedials.reduce(
    (s, r) => s + effectiveDeduct(r.deduct, origDeduct), 0
  );
  const remainingUnremedied = origDeduct - sumRemedied;
  if (remainingUnremedied <= 0) {
    throw new Error("该考勤已补完全部课时，不可再安排");
  }

  // 计算本次补课 deduct
  let remedialDeduct: number;

  // 插班补课需要目标排课
  if (input.remedialType === 1) {
    if (!input.scheduleId) throw new Error("插班补课需选择目标排课");
    // 入口守卫：目标排课必须在可见 org（Schedule 有直列）——防把跨 org 排课设为插班目标
    const targetSchedule = await prisma.schedule.findFirst({
      where: withOrgScope({ id: input.scheduleId }, orgScope),
      select: { deduct: true, status: true, classId: true },
    });
    if (!targetSchedule) throw new Error("目标排课不存在");
    if (targetSchedule.status !== 0) throw new Error("目标排课不在未开始状态");
    if (origSchedule?.classId && targetSchedule.classId === origSchedule.classId) {
      throw new Error(ERR_SAME_CLASS);
    }
    remedialDeduct = Math.min(remainingUnremedied, targetSchedule.deduct);
  } else {
    // 单独补课：一次补完剩余
    if (!input.remedialDate || !input.startTime || !input.endTime) {
      throw new Error("单独补课需填写日期和时间");
    }
    remedialDeduct = remainingUnremedied;
  }

  // 解析 campusId：优先用考勤排课的 campusId，其次学生的 campusId
  let campusId: string | null = origSchedule?.campusId ?? null;
  if (!campusId) {
    const student = await prisma.student.findUnique({
      where: { id: input.studentId },
      select: { campusId: true },
    });
    campusId = student?.campusId ?? null;
  }

  return prisma.remedial.create({
    data: {
      attendanceId: input.attendanceId,
      studentId: input.studentId,
      campusId,
      remedialType: input.remedialType,
      scheduleId: input.remedialType === 1 ? input.scheduleId : null,
      remedialDate: input.remedialDate ? new Date(input.remedialDate) : null,
      startTime: input.startTime || null,
      endTime: input.endTime || null,
      classroomId: input.classroomId || null,
      remark: input.remark || null,
      deduct: remedialDeduct,
      status: 0,
    },
    include: {
      student: { select: { id: true, name: true } },
    },
  });
}

/** 补课列表查询 */
export async function listRemedials(query: RemedialQueryInput, orgScope: OrgScopeInput) {
  const { page = 1, pageSize = 20, campusId, classId, scheduleId, studentId, status, keyword, remedialType } = query;

  const where: Prisma.RemedialWhereInput = { ...remedialOrgWhere(orgScope) };
  if (studentId) where.studentId = studentId;
  if (status !== undefined) where.status = status;
  if (remedialType !== undefined) where.remedialType = remedialType;
  if (scheduleId) where.scheduleId = scheduleId;
  // keyword 合并进 student 过滤（保留 remedialOrgWhere 已注入的 organizationId，避免覆盖）
  if (keyword) where.student = { ...(where.student as object | undefined), name: { contains: keyword } };
  if (campusId) where.campusId = campusId;

  // classId 仍通过 attendance → schedule 过滤（班级强绑考勤）
  if (classId) {
    where.attendance = { schedule: { classId } };
  }

  const [data, total] = await Promise.all([
    prisma.remedial.findMany({
      where,
      include: {
        student: { select: { id: true, name: true, mobile: true } },
        attendance: {
          select: {
            id: true,
            status: true,
            schedule: {
              select: {
                id: true,
                scheduleDate: true,
                startTime: true,
                endTime: true,
                deduct: true,
                class: { select: { id: true, name: true } },
              },
            },
          },
        },
        schedule: {
          select: {
            id: true,
            scheduleDate: true,
            startTime: true,
            endTime: true,
            class: { select: { id: true, name: true } },
          },
        },
      },
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.remedial.count({ where }),
  ]);

  return { data, total };
}

/** 编辑补课安排（仅待补课状态可编辑） */
export async function updateRemedial(id: string, input: UpdateRemedialInput, orgScope: OrgScopeInput) {
  const remedial = await prisma.remedial.findFirst({ where: { id, ...remedialOrgWhere(orgScope) } });
  if (!remedial) throw new Error("补课记录不存在");
  if (remedial.status !== 0) throw new Error("仅待补课状态可编辑");

  const newType = input.remedialType ?? remedial.remedialType;

  // 使用直接字段更新（避免关联操作的复杂性）
  const data: Record<string, unknown> = {};

  if (input.remark !== undefined) data.remark = input.remark || null;
  if (input.remedialType !== undefined) data.remedialType = input.remedialType;
  if (input.classroomId !== undefined) data.classroomId = input.classroomId || null;

  if (newType === 1) {
    const targetScheduleId = input.scheduleId ?? remedial.scheduleId;
    if (!targetScheduleId) throw new Error("插班补课需选择目标排课");
    // 入口守卫：目标排课必须在可见 org（防改为跨 org 排课）
    const schedule = await prisma.schedule.findFirst({ where: withOrgScope({ id: targetScheduleId }, orgScope) });
    if (!schedule) throw new Error("目标排课不存在");
    if (schedule.status !== 0) throw new Error("目标排课不在未开始状态");

    const attendance = remedial.attendanceId
      ? await prisma.attendance.findUnique({
          where: { id: remedial.attendanceId },
          select: { schedule: { select: { classId: true, deduct: true } } },
        })
      : null;

    if (attendance?.schedule.classId && attendance.schedule.classId === schedule.classId) {
      throw new Error(ERR_SAME_CLASS);
    }

    if (input.scheduleId !== undefined) data.scheduleId = input.scheduleId;

    if (attendance && remedial.attendanceId) {
      const origDeduct = attendance.schedule.deduct;
      const otherRemedials = await prisma.remedial.findMany({
        where: { attendanceId: remedial.attendanceId, status: { in: [0, 1] }, id: { not: id } },
        select: { deduct: true },
      });
      const sumOther = otherRemedials.reduce((s, r) => s + effectiveDeduct(r.deduct, origDeduct), 0);
      data.deduct = Math.min(origDeduct - sumOther, schedule.deduct);
    }

    data.remedialDate = null;
    data.startTime = null;
    data.endTime = null;
  } else {
    // 单独补课：需要日期时间
    const date = input.remedialDate ?? (remedial.remedialDate ? remedial.remedialDate.toISOString().slice(0, 10) : null);
    const start = input.startTime ?? remedial.startTime;
    const end = input.endTime ?? remedial.endTime;
    if (!date || !start || !end) throw new Error("单独补课需填写日期和时间");
    if (input.remedialDate !== undefined) data.remedialDate = new Date(input.remedialDate);
    if (input.startTime !== undefined) data.startTime = input.startTime;
    if (input.endTime !== undefined) data.endTime = input.endTime;
    // 清空插班排课关联
    data.scheduleId = null;
  }

  return prisma.remedial.update({
    where: { id },
    data,
    include: { student: { select: { id: true, name: true } } },
  });
}

/** 标记补课完成 */
export async function completeRemedial(id: string, orgScope: OrgScopeInput) {
  const remedial = await prisma.remedial.findFirst({ where: { id, ...remedialOrgWhere(orgScope) } });
  if (!remedial) throw new Error("补课记录不存在");
  if (remedial.status !== 0) throw new Error("仅待补课状态可标记完成");

  const result = await prisma.remedial.update({
    where: { id },
    data: { status: 1 },
  });
  // 异步发送补课完成通知
  void sendRemedialCompleteNotification(id);
  return result;
}

/** 取消补课 */
export async function cancelRemedial(id: string, orgScope: OrgScopeInput) {
  const remedial = await prisma.remedial.findFirst({ where: { id, ...remedialOrgWhere(orgScope) } });
  if (!remedial) throw new Error("补课记录不存在");
  if (remedial.status !== 0) throw new Error("仅待补课状态可取消");

  return prisma.remedial.update({
    where: { id },
    data: { status: 2 },
  });
}

/**
 * 「待安排补课」SQL 过滤条件共用构造（list + count 同口径）。
 *
 * ⚠️ 性能约束：prod 请假/缺课考勤 30 万+ 行，绝不能 findMany 全量载入内存再 JS 过滤
 * （历史实现把 app 容器打到 1GiB cgroup OOM 重启循环）。
 * 「未补满」判定（sum(active remedial effectiveDeduct) < schedule.deduct）下推到 SQL 子查询。
 */
function buildPendingWhereSql(
  orgScope: OrgScopeInput,
  filters: { campusId?: string; classId?: string; keyword?: string; recentDays?: number },
): Prisma.Sql {
  const { campusId, classId, keyword, recentDays } = filters;
  const orgClause = buildOrgScopeClause(
    orgScope,
    (ids) => Prisma.sql`AND a."organizationId" IN (${Prisma.join(ids)})`,
  );
  // scheduleDate 是 date 类型：边界必须在纯 date 空间比较（参数传 YYYY-MM-DD + ::date 显式转型）。
  // 传 Date 参数会按 timestamptz 比较，会话时区 Asia/Shanghai 下 date 被提升为「当天 00:00+08」，
  // 比 UTC 零点参数早 8 小时 → 边界日整天被错误排除，且计数随请求时刻漂移。
  const sinceDay = recentDays
    ? new Date(Date.now() - recentDays * 24 * 60 * 60 * 1000)
        .toLocaleDateString("en-CA", { timeZone: "Asia/Shanghai" })
    : undefined;
  return Prisma.sql`
    a.status IN (3, 4)
    ${orgClause}
    ${campusId ? Prisma.sql`AND s."campusId" = ${campusId}` : Prisma.empty}
    ${classId ? Prisma.sql`AND s."classId" = ${classId}` : Prisma.empty}
    ${sinceDay ? Prisma.sql`AND s."scheduleDate" >= ${sinceDay}::date` : Prisma.empty}
    ${keyword ? Prisma.sql`AND EXISTS (SELECT 1 FROM students st WHERE st.id = a."studentId" AND st.name LIKE ${`%${keyword}%`})` : Prisma.empty}
    AND COALESCE((
      SELECT sum(CASE WHEN r.deduct > 0 THEN r.deduct ELSE s.deduct END)
      FROM remedials r
      WHERE r."attendanceId" = a.id AND r.status IN (0, 1)
    ), 0) < s.deduct`;
}

/**
 * 待安排补课列表：请假/缺课 且补课课时未补满的考勤
 * - status IN (3,4)：3=请假 4=缺课
 * - sum(active remedial deduct) < schedule.deduct（effectiveDeduct 口径，deduct=0 legacy 视为整课时）
 * - 按校区过滤（通过 attendance.schedule.campusId）
 */
export async function listPendingAttendances(query: PendingRemedialQueryInput, orgScope: OrgScopeInput) {
  const { page = 1, pageSize = 20, campusId, classId, keyword, recentDays, countOnly } = query;

  const whereSql = buildPendingWhereSql(orgScope, { campusId, classId, keyword, recentDays });

  const countRows = await prisma.$queryRaw<{ count: number }[]>`
    SELECT count(*)::int AS count
    FROM attendances a
    JOIN schedules s ON s.id = a."scheduleId"
    WHERE ${whereSql}`;
  const total = countRows[0]?.count ?? 0;

  // countOnly 模式：仅返回总数
  if (countOnly) {
    return { data: [], total };
  }

  // SQL 内排序 + 分页拿当页 id，再按 id 取关联详情（单页 pageSize 行，内存可控）
  const idRows = await prisma.$queryRaw<{ id: string }[]>`
    SELECT a.id
    FROM attendances a
    JOIN schedules s ON s.id = a."scheduleId"
    WHERE ${whereSql}
    ORDER BY s."scheduleDate" DESC, a."createdAt" DESC, a.id DESC
    LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`;
  const pageIds = idRows.map((r) => r.id);

  const pageData = await prisma.attendance.findMany({
    where: { id: { in: pageIds } },
    include: {
      student: { select: { id: true, name: true, mobile: true } },
      schedule: {
        select: {
          id: true,
          scheduleDate: true,
          startTime: true,
          endTime: true,
          deduct: true,
          class: {
            select: { id: true, name: true, courseId: true, accountType: true, categoryId: true },
          },
        },
      },
      remedials: {
        where: { status: { in: [0, 1] } },
        select: { deduct: true },
      },
    },
  });
  // findMany(id IN) 不保序 → 按 SQL 排序结果重排
  const byId = new Map(pageData.map((a) => [a.id, a]));
  const paged = pageIds.map((id) => byId.get(id)).filter((a) => a !== undefined);

  // 现行体系班级 courseId=null,按账户键(品类+账户)查余额;历史按 courseId。
  // 预解析每个班级的 rootCategoryId(现行体系一次),避免循环内重复查 category
  const classAccountCache = new Map<string, { accountType: ReturnType<typeof toAccountType>; rootCategoryId: string | null }>();
  for (const a of paged) {
    const cls = a.schedule.class;
    if (classAccountCache.has(cls.id)) continue;
    const at = toAccountType(cls.accountType);
    classAccountCache.set(cls.id, {
      accountType: at,
      rootCategoryId: at ? await resolveRootCategoryId(cls.categoryId, prisma) : null,
    });
  }

  // 附带每个学生当前余额(账户键唯一化:现行=studentId|rootCat|account;历史=studentId|courseId)
  const balanceKeys = new Map<string, { studentId: string; courseId: string | null; accountType: ReturnType<typeof toAccountType>; rootCategoryId: string | null }>();
  for (const a of paged) {
    const cls = a.schedule.class;
    const acct = classAccountCache.get(cls.id)!;
    const key = acct.accountType
      ? `${a.studentId}|${acct.rootCategoryId}|${acct.accountType}`
      : (cls.courseId ? `${a.studentId}|${cls.courseId}` : null);
    if (!key || balanceKeys.has(key)) continue;
    balanceKeys.set(key, { studentId: a.studentId, courseId: cls.courseId, accountType: acct.accountType, rootCategoryId: acct.rootCategoryId });
  }
  const balances = new Map<string, number>();
  for (const [key, k] of balanceKeys) {
    const b = await Balance.getBalance(prisma, k.studentId, k.courseId, orgScope,
      k.accountType ? { rootCategoryId: k.rootCategoryId, accountType: k.accountType } : undefined);
    balances.set(key, b.totalRemains);
  }

  const enriched = paged.map((a) => {
    const cls = a.schedule.class;
    const acct = classAccountCache.get(cls.id)!;
    const balKey = acct.accountType
      ? `${a.studentId}|${acct.rootCategoryId}|${acct.accountType}`
      : (cls.courseId ? `${a.studentId}|${cls.courseId}` : null);
    const origDeduct = a.schedule.deduct;
    const sumRemedied = a.remedials.reduce(
      (s, r) => s + effectiveDeduct(r.deduct, origDeduct), 0
    );
    return {
      id: a.id,
      studentId: a.studentId,
      student: a.student,
      status: a.status,
      createdAt: a.createdAt,
      schedule: a.schedule,
      remainPeriods: balKey ? (balances.get(balKey) ?? 0) : 0,
      origDeduct,
      sumRemedied,
    };
  });

  return { data: enriched, total };
}

/** 仅统计待安排数量（用于侧边栏徽标）。SQL 聚合，绝不全量载入（见 buildPendingWhereSql 注释） */
export async function countPendingAttendances(
  orgScope: OrgScopeInput,
  campusId?: string,
  recentDays?: number,
) {
  const whereSql = buildPendingWhereSql(orgScope, { campusId, recentDays });
  const rows = await prisma.$queryRaw<{ count: number }[]>`
    SELECT count(*)::int AS count
    FROM attendances a
    JOIN schedules s ON s.id = a."scheduleId"
    WHERE ${whereSql}`;
  return rows[0]?.count ?? 0;
}

/**
 * 批量安排插班补课：将多条考勤关联到同一目标排课
 * - 校验目标排课存在且未开始（status=0）
 * - 校验每条考勤：status IN (3,4)、补课课时未补满
 * - 每条记录独立计算 remedialDeduct = min(remainingUnremedied, targetSchedule.deduct)
 * - 校验每个学生剩余课时 >= remedialDeduct
 * - 事务内批量创建
 */
export async function batchCreateRemedial(input: BatchCreateRemedialInput, orgScope: OrgScopeInput) {
  return runScopedTx(async (tx) => {
    // 入口守卫：目标排课必须在可见 org（Schedule 有直列）
    const targetSchedule = await tx.schedule.findFirst({
      where: withOrgScope({ id: input.scheduleId }, orgScope),
      select: { id: true, status: true, campusId: true, deduct: true, classId: true, class: { select: { courseId: true, accountType: true, categoryId: true } } },
    });
    if (!targetSchedule) throw new Error("目标排课不存在");
    if (targetSchedule.status !== 0) throw new Error("目标排课不在未开始状态");
    const targetCourseId = targetSchedule.class.courseId;
    // 现行体系班级:绑品类+账户(courseId 留空),按账户键校验余额;历史:按 courseId
    const targetAccountType = toAccountType(targetSchedule.class.accountType);
    if (!targetAccountType && !targetCourseId) throw new Error("目标排课所属班级未绑定课程");
    const targetRootCat = targetAccountType ? await resolveRootCategoryId(targetSchedule.class.categoryId, tx) : null;
    const targetAccountKey = targetAccountType ? { rootCategoryId: targetRootCat, accountType: targetAccountType } : undefined;

    // 入口守卫：考勤记录 withOrgScope 过滤——跨 org 考勤被排除后 count 不匹配直接抛错
    const attendances = await tx.attendance.findMany({
      where: withOrgScope({ id: { in: input.attendanceIds } }, orgScope),
      include: {
        schedule: { select: { campusId: true, deduct: true, classId: true } },
        remedials: { where: { status: { in: [0, 1] } }, select: { id: true, deduct: true } },
      },
    });
    if (attendances.length !== input.attendanceIds.length) {
      throw new Error("部分考勤记录不存在");
    }

    // 去重学生 + 校验状态 + 计算每条记录的 remedialDeduct
    const seenStudents = new Set<string>();
    const recordDeducts = new Map<string, number>(); // attendanceId -> remedialDeduct
    for (const a of attendances) {
      if (a.status !== 3 && a.status !== 4) {
        throw new Error("仅请假或缺课的考勤可安排补课");
      }
      if (seenStudents.has(a.studentId)) {
        throw new Error("同一学生不能在同一次批量中被多次安排");
      }
      seenStudents.add(a.studentId);

      if (a.schedule.classId && a.schedule.classId === targetSchedule.classId) {
        throw new Error(ERR_SAME_CLASS);
      }

      const origDeduct = a.schedule.deduct;
      const sumRemedied = a.remedials.reduce(
        (s, r) => s + effectiveDeduct(r.deduct, origDeduct), 0
      );
      const remaining = origDeduct - sumRemedied;
      if (remaining <= 0) {
        throw new Error("部分考勤已补完全部课时，请刷新后重试");
      }
      recordDeducts.set(a.id, Math.min(remaining, targetSchedule.deduct));
    }

    // 校验剩余课时 >= 每条记录的 remedialDeduct
    const insufficient: string[] = [];
    for (const a of attendances) {
      const remedialDeduct = recordDeducts.get(a.id)!;
      const b = await Balance.getBalance(tx, a.studentId, targetCourseId, orgScope, targetAccountKey);
      if (b.totalRemains < remedialDeduct) {
        const stu = await tx.student.findUnique({ where: { id: a.studentId }, select: { name: true } });
        insufficient.push(`${stu?.name ?? a.studentId}（剩 ${b.totalRemains} / 需 ${remedialDeduct}）`);
      }
    }
    if (insufficient.length > 0) {
      throw new Error(`以下学生剩余课时不足：${insufficient.join("，")}`);
    }

    // 批量创建
    const created = await Promise.all(
      attendances.map((a) =>
        tx.remedial.create({
          data: {
            attendanceId: a.id,
            studentId: a.studentId,
            campusId: a.schedule.campusId,
            remedialType: 1,
            scheduleId: targetSchedule.id,
            deduct: recordDeducts.get(a.id)!,
            remark: input.remark || null,
            status: 0,
          },
        }),
      ),
    );

    return { created: created.length, ids: created.map((c) => c.id) };
  });
}
