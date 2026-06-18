import { prisma } from "@/lib/prisma";
import { runScopedTx } from "@/lib/prisma-rls-context";
import type {
  CreateStudentInput,
  UpdateStudentInput,
  UpdateStudentDetailInput,
  StudentQueryInput,
  StudentFormInput,
} from "@/schemas/student";
import { normalizeSchoolClass } from "@/lib/school-class-normalize";
import { ACTIVE_PAID_ORDER_STATUSES } from "@/lib/order-status";
import { withOrgScope, type OrgScopeInput } from "@/lib/org-scope";
import { resolveRootCategoryId, toAccountType } from "@/lib/account-type";
import {
  upsertStudentDoc,
  deleteStudentDoc,
  upsertLeadDoc,
  fireSearchSync,
} from "./search.service";

/**
 * 同校区重名校验：在指定校区内查找同名（不区分大小写、忽略首尾空格）的有效学生
 * @param excludeId 编辑场景下排除自身
 * @returns 命中的学生（含手机号、创建时间）；无则返回 null
 */
export async function findDuplicateStudentInCampus(
  campusId: string,
  rawName: string,
  excludeId?: string,
) {
  const name = rawName.trim();
  if (!name) return null;
  const dup = await prisma.student.findFirst({
    where: {
      campusId,
      deletedAt: null,
      name: { equals: name, mode: "insensitive" },
      ...(excludeId ? { id: { not: excludeId } } : {}),
    },
    select: { id: true, name: true, mobile: true, createdAt: true },
  });
  return dup;
}

/** 创建学生（始终创建 Lead，可指定课程顾问 salesUserId） */
export async function createStudent(
  input: CreateStudentInput | StudentFormInput,
  opts: { salesUserId?: string; createdById?: string } = {},
) {
  const { name, nickname, mobile, gender, birthday, campusId } = input;
  const trimmedName = name.trim();
  if (!trimmedName) throw new Error("学生姓名不能为空");

  // 同校区重名校验
  if (campusId) {
    const dup = await findDuplicateStudentInCampus(campusId, trimmedName);
    if (dup) {
      throw new Error(
        `该校区已存在同名学生「${dup.name}」${dup.mobile ? `（手机号 ${dup.mobile}）` : ""}，请核对后再操作`,
      );
    }
  }

  const detailFields: Record<string, unknown> = {};
  for (const key of ["campusSchoolId", "schoolClass", "grade", "detailAddress"] as const) {
    if (key in input && (input as Record<string, unknown>)[key]) detailFields[key] = (input as Record<string, unknown>)[key];
  }
  Object.assign(detailFields, normalizeSchoolClass({
    grade: detailFields.grade as string | undefined,
    schoolClass: detailFields.schoolClass as string | undefined,
  }));
  const result = await runScopedTx(async (tx) => {
    const s = await tx.student.create({
      data: {
        name: trimmedName,
        nickname,
        mobile: mobile || null,
        gender,
        birthday: birthday ? new Date(birthday) : null,
        campusId,
      },
    });

    await tx.studentDetail.create({
      data: { studentId: s.id, ...detailFields },
    });

    let leadId: string | null = null;
    if (campusId) {
      const lead = await tx.lead.create({
        data: {
          studentId: s.id,
          campusId,
          salesUserId: opts.salesUserId || null,
          createdById: opts.createdById || opts.salesUserId || null,
        },
      });
      leadId = lead.id;
    }

    return { student: s, leadId };
  });
  fireSearchSync("student:create", upsertStudentDoc(result.student.id));
  if (result.leadId) fireSearchSync("lead:from-student-create", upsertLeadDoc(result.leadId));
  return result.student;
}

/** 查询学生列表 */
export async function queryStudents(input: StudentQueryInput, orgScope: OrgScopeInput) {
  const { campusId, page, pageSize, keyword, salesUserId, teacherUserId } = input;
  const skip = (page - 1) * pageSize;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const where: Record<string, any> = withOrgScope({
    campusId,
    deletedAt: null,
  }, orgScope);
  // sales 角色：只看自己名下学生（通过 lead.salesUserId）
  if (salesUserId) {
    where.lead = { salesUserId };
  }
  // teacher 角色：只看自己任教班级里的在读学生（不依赖考勤记录是否产生）
  if (teacherUserId) {
    where.classStudents = {
      some: {
        status: 1,
        class: {
          teachers: { some: { userId: teacherUserId } },
        },
      },
    };
  }
  if (keyword) {
    where.OR = [
      { name: { contains: keyword, mode: "insensitive" as const } },
      { mobile: { contains: keyword } },
    ];
  }

  const [students, total] = await Promise.all([
    prisma.student.findMany({
      where,
      skip,
      take: pageSize,
      orderBy: { createdAt: "desc" },
      include: {
        campus: { select: { id: true, name: true } },
        lead: { select: { id: true, followUpProgress: true, salesUser: { select: { id: true, nickname: true } } } },
        _count: { select: { classHours: true, orders: true, attendances: true } },
      },
    }),
    prisma.student.count({ where }),
  ]);

  // 聚合每个学生的剩余课时总和
  const studentIds = students.map((s) => s.id);
  const hourAgg = studentIds.length > 0
    ? await prisma.classHour.groupBy({
        by: ["studentId"],
        where: { studentId: { in: studentIds }, deprecated: false },
        _sum: { periodRemains: true },
      })
    : [];
  const remainMap = new Map(hourAgg.map((h) => [h.studentId, h._sum.periodRemains ?? 0]));

  const data = students.map((s) => ({
    ...s,
    periodRemains: remainMap.get(s.id) ?? 0,
  }));

  return { data, total, page, pageSize };
}

/** 获取学生详情（含所有关联数据） */
export async function getStudentById(id: string, orgScope: OrgScopeInput) {
  return prisma.student.findFirst({
    where: withOrgScope({ id, deletedAt: null }, orgScope),
    include: {
      detail: {
        include: {
          campusSchool: {
            include: {
              schoolDict: { select: { id: true, name: true, level: true, district: true } },
            },
          },
        },
      },
      tags: true,
      campus: { select: { id: true, name: true } },
      lead: {
        include: {
          salesUser: { select: { id: true, nickname: true } },
          followUps: { orderBy: { createdAt: "desc" }, take: 5 },
          visits: { orderBy: { createdAt: "desc" }, take: 5 },
        },
      },
      classHours: {
        where: { deprecated: false },
        orderBy: { createdAt: "desc" },
        include: {
          course: { select: { id: true, name: true } },
          rootCategory: { select: { id: true, name: true } },
        },
      },
      orders: {
        orderBy: { createdAt: "desc" },
        take: 20,
        select: {
          id: true,
          no: true,
          status: true,
          payPrice: true,
          createdAt: true,
          items: {
            select: { id: true, courseName: true, period: true, payPrice: true },
          },
        },
      },
      attendances: {
        orderBy: { createdAt: "desc" },
        take: 20,
        include: {
          schedule: {
            select: {
              id: true,
              no: true,
              scheduleDate: true,
              startTime: true,
              endTime: true,
              class: { select: { id: true, name: true } },
            },
          },
        },
      },
      badgeRecords: {
        orderBy: { createdAt: "desc" },
        take: 20,
      },
    },
  });
}

/** 更新学生基础信息 */
export async function updateStudent(id: string, input: UpdateStudentInput, orgScope: OrgScopeInput) {
  // P0/P1 原子化：事务内 findFirst(withOrgScope) → 重名校验 → updateMany(withOrgScope) 兜底
  const updated = await runScopedTx(async (tx) => {
    const current = await tx.student.findFirst({
      where: withOrgScope({ id, deletedAt: null }, orgScope),
      select: { campusId: true, name: true },
    });
    if (!current) throw new Error("学生不存在");
    if (input.name) {
      const trimmedName = input.name.trim();
      if (!trimmedName) throw new Error("学生姓名不能为空");
      if (current.campusId && trimmedName.toLowerCase() !== current.name.toLowerCase()) {
        // 重名查找用 tx 保持一致性
        const dup = await tx.student.findFirst({
          where: {
            campusId: current.campusId,
            deletedAt: null,
            name: { equals: trimmedName, mode: "insensitive" },
            id: { not: id },
          },
          select: { id: true, name: true, mobile: true },
        });
        if (dup) {
          throw new Error(
            `该校区已存在同名学生「${dup.name}」${dup.mobile ? `（手机号 ${dup.mobile}）` : ""}，请核对后再操作`,
          );
        }
      }
      input = { ...input, name: trimmedName };
    }
    const upd = await tx.student.updateMany({
      where: withOrgScope({ id, deletedAt: null }, orgScope),
      data: {
        ...(input.name && { name: input.name }),
        ...(input.nickname !== undefined && { nickname: input.nickname }),
        ...(input.mobile !== undefined && { mobile: input.mobile || null }),
        ...(input.gender && { gender: input.gender }),
        ...(input.birthday && { birthday: new Date(input.birthday) }),
      },
    });
    if (upd.count === 0) throw new Error("学生不存在");
    return tx.student.findUnique({ where: { id } });
  });
  fireSearchSync("student:update", upsertStudentDoc(id));
  // lead 索引内嵌 student.name/mobile，事务外 fire-and-forget 异步刷新，不阻塞主路径返回
  fireSearchSync(
    "lead:from-student-update",
    (async () => {
      const lead = await prisma.lead.findFirst({ where: { studentId: id }, select: { id: true } });
      if (lead) await upsertLeadDoc(lead.id);
    })(),
  );
  return updated;
}

/** 更新学生详细信息 */
export async function updateStudentDetail(studentId: string, input: UpdateStudentDetailInput, orgScope: OrgScopeInput) {
  // P0/P1 原子化：事务内 findFirst(withOrgScope) → 重算 → upsert
  return runScopedTx(async (tx) => {
    const student = await tx.student.findFirst({
      where: withOrgScope({ id: studentId, deletedAt: null }, orgScope),
      select: { id: true },
    });
    if (!student) throw new Error("学生不存在");

    const hasGrade = Object.prototype.hasOwnProperty.call(input, "grade");
    const hasClass = Object.prototype.hasOwnProperty.call(input, "schoolClass");
    const data: Record<string, unknown> = { ...input };
    if (hasGrade || hasClass) {
      // 仅部分字段被传入时才需查 DB 拼出完整 (grade, schoolClass) 重算
      const existing = hasGrade && hasClass
        ? null
        : await tx.studentDetail.findUnique({
            where: { studentId },
            select: { grade: true, schoolClass: true },
          });
      Object.assign(data, normalizeSchoolClass({
        grade: hasGrade ? input.grade : existing?.grade ?? null,
        schoolClass: hasClass ? input.schoolClass : existing?.schoolClass ?? null,
      }));
    }
    return tx.studentDetail.upsert({
      where: { studentId },
      update: data,
      create: { studentId, ...data },
    });
  });
}

/** 删除学生（软删除） */
export async function deleteStudent(id: string, orgScope: OrgScopeInput) {
  // P0/P1 原子化：事务内 updateMany(withOrgScope) → 同步作废课时
  const student = await runScopedTx(async (tx) => {
    const upd = await tx.student.updateMany({
      where: withOrgScope({ id, deletedAt: null }, orgScope),
      data: { deletedAt: new Date() },
    });
    if (upd.count === 0) throw new Error("学生不存在");
    // 同步作废该学生所有未作废的课时记录，避免孤立数据（也走 withOrgScope 兜底，防数据漂移）
    await tx.classHour.updateMany({
      where: withOrgScope({ studentId: id, deprecated: false }, orgScope),
      data: { deprecated: true, periodRemains: 0, tuitionRemains: 0 },
    });
    return tx.student.findUnique({ where: { id } });
  });
  fireSearchSync("student:delete", deleteStudentDoc(id));
  return student;
}

/**
 * 简单查询学生列表（用于班级添加学生 Dialog）
 * - 现行体系班级（双账户）：传 categoryId + accountType → 按 (studentId, rootCategoryId, accountType) 聚合
 *   ClassHour.periodRemains，过滤余额 ≥ deduct 的学生；不返回 period 明细（账户聚合，不绑期）。
 * - rolling 班级（历史）：只传 courseId → 按 courseId 聚合 ClassHour.periodRemains
 * - seasonal 班级（历史）：传 courseId + season + seasonYear → 严格过滤（必须存在 OrderItemPeriod 同 course+season+seasonYear、refundedAt=null、classId=null）
 * - 返回 periods 列表（学生在该 course 下所有 OrderItemPeriod 期级明细），UI 用于折叠展示
 */
export async function queryStudentsSimple(opts: {
  campusId?: string;
  keyword?: string;
  courseId?: string;
  season?: string;
  seasonYear?: number;
  deduct?: number;
  categoryId?: string;
  accountType?: string;
}, orgScope: OrgScopeInput) {
  const { campusId, keyword, courseId, season, seasonYear, deduct, categoryId } = opts;
  const accountType = toAccountType(opts.accountType);
  const isAccountQuery = !!accountType && !!categoryId; // 现行体系：账户聚合分支
  const isSeasonalQuery = !isAccountQuery && !!season && seasonYear != null;
  const minRemainPerPeriod = (deduct ?? 0) > 0 ? (deduct as number) : 0;

  const where: Record<string, unknown> = withOrgScope({ deletedAt: null }, orgScope);
  if (campusId) where.campusId = campusId;
  if (keyword) {
    where.OR = [
      { name: { contains: keyword, mode: "insensitive" } },
      { mobile: { contains: keyword } },
    ];
  }
  const students = await prisma.student.findMany({
    where,
    select: { id: true, name: true, mobile: true },
    orderBy: { name: "asc" },
  });
  if (students.length === 0) return [];

  const studentIds = students.map((s) => s.id);

  // ---- 现行体系：双账户聚合分支（账户键 = rootCategoryId + accountType，与扣课时/选班路径一致）----
  if (isAccountQuery) {
    const rootCategoryId = await resolveRootCategoryId(categoryId);
    const agg = rootCategoryId
      ? await prisma.classHour.groupBy({
          by: ["studentId"],
          where: { studentId: { in: studentIds }, rootCategoryId, accountType, deprecated: false },
          _sum: { periodRemains: true },
        })
      : [];
    const remainByStudent = new Map<string, number>(agg.map((a) => [a.studentId, a._sum.periodRemains ?? 0]));
    return students
      .map((s) => {
        const remainHours = remainByStudent.get(s.id) ?? 0;
        // 现行体系不按期绑班，无 period 明细；hasMatch = 账户余额足够扣课时
        return { ...s, remainHours, periods: [] as never[], hasMatch: remainHours >= minRemainPerPeriod };
      })
      .filter((s) => s.hasMatch);
  }

  // ---- 历史课程：按 courseId / season 路径（原逻辑，一行不改）----
  // 课时账户聚合 + 订单期级查询互不依赖，并行减一次串行 round-trip
  const [classHourAgg, periods] = await Promise.all([
    courseId
      ? prisma.classHour.groupBy({
          by: ["studentId"],
          where: { studentId: { in: studentIds }, courseId, deprecated: false },
          _sum: { periodRemains: true },
        })
      : null,
    courseId
      ? prisma.orderItemPeriod.findMany({
          where: {
            orderItem: { courseId, order: { studentId: { in: studentIds }, deletedAt: null, status: { in: [...ACTIVE_PAID_ORDER_STATUSES] } } },
          },
          select: {
            id: true,
            season: true,
            seasonYear: true,
            periodHours: true,
            consumedHours: true,
            refundedAt: true,
            classId: true,
            orderItem: {
              select: {
                order: { select: { studentId: true } },
                course: { select: { name: true } },
              },
            },
          },
          orderBy: [{ seasonYear: "asc" }, { season: "asc" }, { seqNo: "asc" }],
        })
      : null,
  ]);

  const remainMap = new Map<string, number>(
    classHourAgg?.map((ch) => [ch.studentId, ch._sum.periodRemains ?? 0]) ?? [],
  );

  type PeriodInfo = {
    id: string;
    courseName: string | null;
    season: string | null;
    seasonYear: number | null;
    periodHours: number;
    consumedHours: number;
    refundedAt: string | null;
    classId: string | null;
    isMatch: boolean;
  };
  const periodsMap = new Map<string, PeriodInfo[]>();

  for (const p of periods ?? []) {
    const sid = p.orderItem.order.studentId;
    const periodRemain = p.periodHours - p.consumedHours;
    const baseAvail = p.refundedAt == null && p.classId == null && periodRemain >= minRemainPerPeriod;
    const isMatch = isSeasonalQuery
      ? baseAvail && p.season === season && p.seasonYear === seasonYear
      : !!courseId && baseAvail;
    if (!periodsMap.has(sid)) periodsMap.set(sid, []);
    periodsMap.get(sid)!.push({
      id: p.id,
      courseName: p.orderItem.course?.name ?? null,
      season: p.season,
      seasonYear: p.seasonYear,
      periodHours: p.periodHours,
      consumedHours: p.consumedHours,
      refundedAt: p.refundedAt ? p.refundedAt.toISOString() : null,
      classId: p.classId,
      isMatch,
    });
  }

  return students.map((s) => {
    const sPeriods = periodsMap.get(s.id) ?? [];
    const hasMatch = sPeriods.some((p) => p.isMatch);
    return { ...s, remainHours: remainMap.get(s.id) ?? 0, periods: sPeriods, hasMatch };
  }).filter((s) => courseId ? s.hasMatch : true);
}

/**
 * 转校区预检：返回原校区/目标校区信息、目标校区是否同名、未完订单数、剩余课时
 *
 * P0：student 必须在 ctx 可见 org，toCampusId 也必须在 ctx 可见 org（防跨 org 转移）
 */
export async function previewTransferCampus(studentId: string, toCampusId: string, orgScope: OrgScopeInput) {
  const student = await prisma.student.findFirst({
    where: withOrgScope({ id: studentId, deletedAt: null }, orgScope),
    select: {
      id: true,
      name: true,
      mobile: true,
      campusId: true,
      campus: { select: { id: true, name: true } },
    },
  });
  if (!student) throw new Error("学生不存在");
  if (!student.campusId) throw new Error("学生未关联校区，无法转校区");
  if (student.campusId === toCampusId) throw new Error("目标校区与原校区相同");

  const toCampus = await prisma.campus.findFirst({
    where: withOrgScope({ id: toCampusId, deletedAt: null }, orgScope),
    select: { id: true, name: true },
  });
  if (!toCampus) throw new Error("目标校区不存在或不在可见范围");

  // 同名学生检测（在目标校区）
  const duplicate = await findDuplicateStudentInCampus(toCampusId, student.name, studentId);

  // 未完成订单数（status = 0 待支付 或 10 已支付未完成）
  const pendingOrders = await prisma.order.count({
    where: { studentId, deletedAt: null, status: { in: [0, 10] } },
  });

  // 剩余课时总数
  const periodAgg = await prisma.classHour.aggregate({
    where: { studentId, deprecated: false },
    _sum: { periodRemains: true },
  });
  const remainPeriods = periodAgg._sum.periodRemains ?? 0;

  return {
    student: { id: student.id, name: student.name, mobile: student.mobile },
    fromCampus: student.campus,
    toCampus,
    duplicate, // null 或 { id, name, mobile, createdAt }
    pendingOrders,
    remainPeriods,
  };
}

interface TransferCampusInput {
  studentId: string;
  toCampusId: string;
  /** 必填：新校区的课程顾问（sales）用户 ID */
  newSalesUserId: string;
  /** 目标校区命中同名时由用户填写的新姓名 */
  newName?: string;
  reason?: string;
  /** 用户已确认知悉未完成订单/剩余课时仍归原校区 */
  acknowledgePending?: boolean;
}

/**
 * 执行学生转校区
 * - 同步 Lead.campusId 和 Lead.salesUserId（强制指定新校区课程顾问）
 * - 清空 StudentDetail.campusSchoolId（旧校区学校不属于新校区，需要重选）
 * - 写审计记录 StudentCampusTransfer
 * - 历史 Order/ClassHour/Attendance 等保持不动（归属原校区销售/教师）
 */
export async function transferStudentCampus(
  input: TransferCampusInput,
  operatorId: string,
  orgScope: OrgScopeInput,
) {
  const { studentId, toCampusId, newSalesUserId, newName, reason, acknowledgePending } = input;

  if (!newSalesUserId?.trim()) {
    throw new Error("请选择新校区的课程顾问");
  }

  // P0：preview 内部已校验 student/toCampus 都在 ctx 可见 org 范围
  const preview = await previewTransferCampus(studentId, toCampusId, orgScope);

  // 校验新课程顾问必须属于目标校区，且为 sales 角色（防止跨校区分配）
  const salesUser = await prisma.user.findFirst({
    where: {
      id: newSalesUserId,
      deletedAt: null,
      status: 1,
      userCampuses: { some: { campusId: toCampusId } },
      userRoles: { some: { role: { code: "sales" } } },
    },
    select: { id: true, nickname: true },
  });
  if (!salesUser) {
    throw new Error("所选课程顾问不属于目标校区或不是有效的课程顾问");
  }

  // 命中同名时必须传 newName 才能继续
  let finalName = preview.student.name;
  if (preview.duplicate) {
    const trimmed = (newName ?? "").trim();
    if (!trimmed) {
      throw new Error(
        `目标校区已存在同名学生「${preview.duplicate.name}」，请填写新姓名后再提交`,
      );
    }
    if (trimmed.toLowerCase() === preview.duplicate.name.toLowerCase()) {
      throw new Error(`新姓名不能与目标校区现有学生「${preview.duplicate.name}」重复`);
    }
    // 二次校验（防并发期间又有同名插入）
    const dupCheck = await findDuplicateStudentInCampus(toCampusId, trimmed, studentId);
    if (dupCheck) {
      throw new Error(`目标校区已存在同名学生「${dupCheck.name}」，请使用其他姓名`);
    }
    finalName = trimmed;
  }

  // 未完成订单/课时强提示
  if ((preview.pendingOrders > 0 || preview.remainPeriods > 0) && !acknowledgePending) {
    throw new Error(
      `该学生在原校区还有 ${preview.pendingOrders} 个未完成订单 / ${preview.remainPeriods} 节剩余课时，请确认知悉后再提交`,
    );
  }

  return runScopedTx(async (tx) => {
    // 1. 更新 Student
    await tx.student.update({
      where: { id: studentId },
      data: {
        campusId: toCampusId,
        ...(finalName !== preview.student.name && { name: finalName }),
      },
    });

    // 2. 同步 Lead.campusId + 强制指定新校区课程顾问；若没有 Lead 则补建
    const lead = await tx.lead.findUnique({
      where: { studentId },
      select: { id: true },
    });
    if (lead) {
      await tx.lead.update({
        where: { id: lead.id },
        data: {
          campusId: toCampusId,
          salesUserId: newSalesUserId,
        },
      });
    } else {
      await tx.lead.create({
        data: {
          studentId,
          campusId: toCampusId,
          salesUserId: newSalesUserId,
          createdById: operatorId,
        },
      });
    }

    // 3. 清空 StudentDetail.campusSchoolId（旧校区学校不属于新校区）
    await tx.studentDetail.updateMany({
      where: { studentId },
      data: { campusSchoolId: null },
    });

    // 4. 写审计记录
    await tx.studentCampusTransfer.create({
      data: {
        studentId,
        fromCampusId: preview.fromCampus!.id,
        toCampusId,
        operatorId,
        oldName: preview.student.name,
        newName: finalName !== preview.student.name ? finalName : null,
        pendingOrders: preview.pendingOrders,
        remainPeriods: preview.remainPeriods,
        reason: reason || null,
      },
    });

    return {
      studentId,
      fromCampusId: preview.fromCampus!.id,
      toCampusId,
      finalName,
      pendingOrders: preview.pendingOrders,
      remainPeriods: preview.remainPeriods,
    };
  });
}
