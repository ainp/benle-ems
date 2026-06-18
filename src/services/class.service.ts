import type { Prisma, PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { runScopedTx } from "@/lib/prisma-rls-context";
import type {
  CreateClassInput,
  UpdateClassInput,
  ClassQueryInput,
} from "@/schemas/class";
import { isCourseSeasonal } from "@/lib/course-mode";
import {
  isDualAccountByCourseId,
  isDualAccountByCategoryId,
  resolveRootCategoryId,
  toAccountType,
  ACCOUNT_TYPE_LABELS,
  type AccountType,
} from "@/lib/account-type";
import { ACTIVE_PAID_ORDER_STATUSES } from "@/lib/order-status";
import { withOrgScope, assertCampusOrgAccess, type OrgScopeInput } from "@/lib/org-scope";
import {
  upsertClassDoc,
  deleteClassDoc,
  upsertStudentDoc,
  upsertStudentDocs,
  fireSearchSync,
} from "./search.service";

/**
 * 解析班级 season/seasonYear：
 * - seasonal 课程 → 必填，否则抛错
 * - rolling 课程 → 强制 null（防御式：拒绝前端误传）
 * 与 `getCourseDeliveryMode` 共享 "无 SKU 视为 seasonal" 的保守口径
 */
type TxClient = Omit<PrismaClient, "$connect" | "$disconnect" | "$on" | "$transaction" | "$use" | "$extends">;
async function resolveCourseSeasonality(
  tx: TxClient | Prisma.TransactionClient,
  courseId: string,
  season: string | null | undefined,
  seasonYear: number | null | undefined,
): Promise<{ season: string | null; seasonYear: number | null }> {
  const skus = await tx.courseSku.findMany({
    where: { courseId },
    select: { seasonality: true },
  });
  if (isCourseSeasonal({ skus })) {
    if (!season || seasonYear == null) {
      throw new Error("旧课程体系必须选择季节和学年");
    }
    return { season, seasonYear };
  }
  return { season: null, seasonYear: null };
}

/** 推进到"开课"态时，按 maxStudent 区分有座 (1) / 无座 (2)。maxStudent=0 视为不限。 */
export function computeClassActiveStatus(maxStudent: number, enrolledCount: number): 1 | 2 {
  return maxStudent > 0 && enrolledCount >= maxStudent ? 2 : 1;
}

/** 生成班级编号 */
function generateClassNo(): string {
  const d = new Date();
  const date = [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, "0"),
    String(d.getDate()).padStart(2, "0"),
  ].join("");
  const seq = String(Math.floor(Math.random() * 9999)).padStart(4, "0");
  return `C${date}${seq}`;
}

/** 查询班级列表 */
export async function queryClasses(input: ClassQueryInput, orgScope: OrgScopeInput) {
  const { campusId, courseId, status, keyword, page, pageSize, teacherUserId } = input;
  const skip = (page - 1) * pageSize;

  const whereRaw: Record<string, unknown> = { deletedAt: null };
  if (campusId) whereRaw.campusId = campusId;
  if (courseId) whereRaw.courseId = courseId;
  if (status !== undefined) whereRaw.status = status;
  if (teacherUserId) whereRaw.teachers = { some: { userId: teacherUserId } };
  if (keyword) {
    whereRaw.OR = [
      { name: { contains: keyword, mode: "insensitive" } },
      { no: { contains: keyword, mode: "insensitive" } },
    ];
  }
  const where = withOrgScope(whereRaw, orgScope);

  const [data, total] = await Promise.all([
    prisma.class.findMany({
      where,
      skip,
      take: pageSize,
      orderBy: { createdAt: "desc" },
      include: {
        campus: { select: { id: true, name: true } },
        course: { select: { id: true, name: true, category: { select: { name: true } } } },
        category: { select: { id: true, name: true } },
        classroom: { select: { id: true, name: true } },
        teachers: {
          include: {
            user: { select: { id: true, nickname: true, status: true, deletedAt: true, successor: { select: { id: true, nickname: true } } } },
          },
        },
        _count: { select: { schedules: { where: { status: { not: 2 }, deletedAt: null } } } },
      },
    }),
    prisma.class.count({ where }),
  ]);

  return { data, total, page, pageSize };
}

/** 获取班级详情 */
export async function getClassById(id: string, orgScope: OrgScopeInput) {
  const [cls, activeStudentCount] = await Promise.all([
    prisma.class.findFirst({
      where: withOrgScope({ id, deletedAt: null }, orgScope),
      include: {
        campus: { select: { id: true, name: true } },
        course: { select: { id: true, name: true, category: { select: { name: true } } } },
        category: { select: { id: true, name: true } },
        classroom: { select: { id: true, name: true } },
        teachers: {
          include: {
            user: { select: { id: true, nickname: true, status: true, deletedAt: true, successor: { select: { id: true, nickname: true } } } },
          },
        },
        _count: {
          select: {
            schedules: { where: { status: { not: 2 }, deletedAt: null } },
            homeworks: { where: { deletedAt: null } },
          },
        },
      },
    }),
    // 仅统计在读学生（status=1），与 getClassStudents 保持一致
    prisma.classStudent.count({ where: { classId: id, status: 1 } }),
  ]);
  if (!cls) return null;
  return { ...cls, _count: { ...cls._count, classStudents: activeStudentCount } };
}

/** 创建班级（事务：班级 + 教师关联）— 入口加 campus org 守卫 */
export async function createClass(
  input: CreateClassInput,
  options: { createdBy?: string; orgScope: OrgScopeInput },
) {
  await assertCampusOrgAccess(options.orgScope, input.campusId);

  // classroom（可选）必须属于同一校区（隐含同 org，防跨 org 教室引用）
  if (input.classroomId) {
    const room = await prisma.classroom.findFirst({
      where: { id: input.classroomId, campusId: input.campusId, deletedAt: null },
      select: { id: true },
    });
    if (!room) throw new Error("教室不存在或不属于该校区");
  }

  const { teacherIds, startTime, endTime, season, seasonYear, accountType: rawAccountType, ...rest } = input;
  const no = generateClassNo();

  const cls = await runScopedTx(async (tx) => {
    // 双账户判定：现行体系=选品类(categoryId 命中白名单) → accountType 必填、courseId/season 留空；历史 → courseId + season
    const isDual = rest.categoryId ? await isDualAccountByCategoryId(rest.categoryId, tx) : false;
    let accountType: AccountType | null = null;
    let resolvedSeason: string | null = null;
    let resolvedSeasonYear: number | null = null;
    if (isDual) {
      const at = toAccountType(rawAccountType ?? null);
      if (!at) throw new Error("现行体系课程班级必须指定账户类型（正规课 / 假期课）");
      accountType = at;
    } else {
      const resolved = rest.courseId
        ? await resolveCourseSeasonality(tx, rest.courseId, season, seasonYear)
        : { season: season ?? null, seasonYear: seasonYear ?? null };
      resolvedSeason = resolved.season;
      resolvedSeasonYear = resolved.seasonYear;
    }

    const created = await tx.class.create({
      data: {
        ...rest,
        courseId: isDual ? null : rest.courseId, // 现行体系班级不绑具体子课程,只绑品类 categoryId
        accountType,
        season: resolvedSeason,
        seasonYear: resolvedSeasonYear,
        no,
        startTime: startTime ? new Date(startTime) : undefined,
        endTime: endTime ? new Date(endTime) : undefined,
        createdBy: options.createdBy,
      },
    });

    if (teacherIds && teacherIds.length > 0) {
      await tx.classTeacher.createMany({
        data: teacherIds.map((t) => ({
          classId: created.id,
          userId: t.userId,
          type: t.type,
        })),
      });
    }

    return created;
  });

  fireSearchSync(`upsertClassDoc(create)`, upsertClassDoc(cls.id));
  return cls;
}

/** 更新班级（入口加 org 守卫 + 原子化 updateMany） */
export async function updateClass(id: string, input: UpdateClassInput, orgScope: OrgScopeInput) {
  // accountType 不在 updateClass 改（已入班学生账户匹配会错乱；账户类型一经设定不可改，类比 season）
  const { teacherIds, startTime, endTime, season, seasonYear, accountType: _ignoredAccountType, ...rest } = input;
  void _ignoredAccountType;
  const seasonalFieldsTouched = rest.courseId !== undefined || season !== undefined || seasonYear !== undefined;

  const cls = await runScopedTx(async (tx) => {
    // 入口守卫：班级必须在可见 org
    const guard = await tx.class.findFirst({
      where: withOrgScope({ id, deletedAt: null }, orgScope),
      select: { id: true, campusId: true },
    });
    if (!guard) throw new Error("班级不存在");

    // classroom（可选改派）必须属于班级所在校区（隐含同 org，防跨 org 教室引用）
    if (rest.classroomId) {
      const room = await tx.classroom.findFirst({
        where: { id: rest.classroomId, campusId: guard.campusId, deletedAt: null },
        select: { id: true },
      });
      if (!room) throw new Error("教室不存在或不属于该校区");
    }

    let resolvedSeason: string | null | undefined;
    let resolvedSeasonYear: number | null | undefined;
    if (seasonalFieldsTouched) {
      const existing = rest.courseId === undefined
        ? await tx.class.findUnique({ where: { id }, select: { courseId: true, season: true, seasonYear: true } })
        : null;
      const effectiveCourseId = rest.courseId !== undefined ? rest.courseId : existing?.courseId;
      if (effectiveCourseId) {
        // 现行体系班级无季节归属（强制 null）；不走 resolveCourseSeasonality(否则现行 seasonal 课程会误抛"必须选季节")
        if (await isDualAccountByCourseId(effectiveCourseId, tx)) {
          resolvedSeason = null;
          resolvedSeasonYear = null;
        } else {
          const effectiveSeason = season !== undefined ? season : existing?.season;
          const effectiveYear = seasonYear !== undefined ? seasonYear : existing?.seasonYear;
          const resolved = await resolveCourseSeasonality(tx, effectiveCourseId, effectiveSeason, effectiveYear);
          resolvedSeason = resolved.season;
          resolvedSeasonYear = resolved.seasonYear;
        }
      }
    }

    if (rest.maxStudent !== undefined && rest.maxStudent > 0) {
      const currentCount = await tx.classStudent.count({
        where: { classId: id, status: 1 },
      });
      if (currentCount > rest.maxStudent) {
        throw new Error(`当前已有 ${currentCount} 名学生，不能将最大人数设为 ${rest.maxStudent}`);
      }
    }

    const updated = await tx.class.update({
      where: { id },
      data: {
        ...rest,
        ...(resolvedSeason !== undefined && { season: resolvedSeason }),
        ...(resolvedSeasonYear !== undefined && { seasonYear: resolvedSeasonYear }),
        ...(startTime !== undefined && { startTime: startTime ? new Date(startTime) : null }),
        ...(endTime !== undefined && { endTime: endTime ? new Date(endTime) : null }),
      },
    });

    // 重建教师关联
    if (teacherIds !== undefined) {
      await tx.classTeacher.deleteMany({ where: { classId: id } });
      if (teacherIds && teacherIds.length > 0) {
        await tx.classTeacher.createMany({
          data: teacherIds.map((t) => ({
            classId: id,
            userId: t.userId,
            type: t.type,
          })),
        });
      }
    }

    return updated;
  });

  // upsertClassDoc 内部已同步重算该班所有在读学生的 teacherUserIds
  fireSearchSync(`upsertClassDoc(update)`, upsertClassDoc(id));
  return cls;
}

/** 硬删除班级（含关联作业和 R2 文件清理）— 入口加 org 守卫 */
export async function deleteClass(
  id: string,
  options: { isTeacherOnly?: boolean; userId?: string; orgScope: OrgScopeInput },
) {
  // 入口守卫：班级必须在可见 org
  const cls = await prisma.class.findFirst({
    where: withOrgScope({ id }, options.orgScope),
    select: { createdBy: true },
  });
  if (!cls) throw new Error("班级不存在");

  // 教师角色（非管理层兼任）只能删除自己创建的班级
  if (options.isTeacherOnly) {
    if (!cls.createdBy || cls.createdBy !== options.userId) {
      throw new Error("只能删除自己创建的班级");
    }
  }

  const count = await prisma.schedule.count({
    where: { classId: id, status: 0, deletedAt: null },
  });
  if (count > 0) throw new Error("该班级有未完成的排课，不能删除");

  const { deleteFile } = await import("./upload.service");

  // 查出该班级所有作业的附件（含学生提交的附件）
  const attachments = await prisma.homeworkAttachment.findMany({
    where: {
      OR: [
        { homework: { classId: id } },
        { hwStudent: { homework: { classId: id } } },
      ],
    },
    select: { fileKey: true },
  });

  // 事务内硬删除所有关联数据
  await runScopedTx(async (tx) => {
    // 1. 删除作业相关附件
    await tx.homeworkAttachment.deleteMany({
      where: {
        OR: [
          { homework: { classId: id } },
          { hwStudent: { homework: { classId: id } } },
        ],
      },
    });
    // 2. 删除作业学生记录
    await tx.homeworkStudent.deleteMany({
      where: { homework: { classId: id } },
    });
    // 3. 删除作业
    await tx.homework.deleteMany({
      where: { classId: id },
    });
    // 4. 删除考勤相关补课记录
    await tx.remedial.deleteMany({
      where: { attendance: { schedule: { classId: id } } },
    });
    // 5. 删除考勤记录
    await tx.attendance.deleteMany({
      where: { schedule: { classId: id } },
    });
    // 6. 删除排课
    await tx.schedule.deleteMany({
      where: { classId: id },
    });
    // 7. 删除班级教师关联
    await tx.classTeacher.deleteMany({
      where: { classId: id },
    });
    // 8. 删除班级学生关联
    await tx.classStudent.deleteMany({
      where: { classId: id },
    });
    // 9. 删除班级本身
    await tx.class.delete({
      where: { id },
    });
  });

  // 异步删除 R2 文件
  for (const att of attachments) {
    if (att.fileKey) {
      deleteFile(att.fileKey).catch((e) => {
        console.error(`[class] 删除 R2 文件失败: ${att.fileKey}`, e);
      });
    }
  }

  // 同步索引：删除班级 doc + 触发受影响学生 teacherUserIds 重算
  fireSearchSync(`deleteClassDoc(${id})`, deleteClassDoc(id));
}

/** 查询班级学生列表（通过 ClassStudent 报名表）— 入口加 org 守卫 */
export async function getClassStudents(classId: string, orgScope: OrgScopeInput) {
  const cls = await prisma.class.findFirst({
    where: withOrgScope({ id: classId }, orgScope),
    select: { courseId: true },
  });
  if (!cls) return [];

  // 查询已报名的学生（status=1 在读）
  const enrollments = await prisma.classStudent.findMany({
    where: { classId, status: 1 },
    include: { student: { select: { id: true, name: true, mobile: true } } },
    orderBy: { createdAt: "asc" },
  });
  if (enrollments.length === 0) return [];

  const studentIds = enrollments.map((e) => e.studentId);

  // 聚合课时数据
  const classHours = cls.courseId
    ? await prisma.classHour.groupBy({
        by: ["studentId"],
        where: {
          studentId: { in: studentIds },
          courseId: cls.courseId,
          deprecated: false,
        },
        _sum: { period: true, periodRemains: true },
      })
    : [];

  const hourMap = new Map(
    classHours.map((ch) => [
      ch.studentId,
      { total: ch._sum.period ?? 0, remain: ch._sum.periodRemains ?? 0 },
    ]),
  );

  return enrollments.map((e) => ({
    id: e.student.id,
    name: e.student.name,
    mobile: e.student.mobile,
    totalPeriod: hourMap.get(e.studentId)?.total ?? 0,
    remainPeriod: hourMap.get(e.studentId)?.remain ?? 0,
    enrolledAt: e.createdAt.toISOString(),
  }));
}

/** 批量报名学生到班级（事务保护，防并发超限）
 *
 * 入班守卫（服务端硬校验，对应需求 1）：
 *   - 学生必须有匹配的 OrderItemPeriod（同 courseId + 同季节 + 订单 status∈{5,10} + 未排班/未退费/未消耗）
 *   - 该匹配期的剩余课时（periodHours - consumedHours）≥ 班级.deduct
 *   - 不达标者跳过并记录原因，不影响达标者入班
 *
 * 副作用（双向联动）：达标学生的匹配 OrderItemPeriod.classId 自动写为当前班级。
 */
export async function enrollStudents(
  classId: string,
  studentIds: string[],
  orgScope: OrgScopeInput,
) {
  const result = await runScopedTx(async (tx) => {
    const cls = await tx.class.findFirst({
      where: withOrgScope({ id: classId }, orgScope),
      select: { id: true, maxStudent: true, courseId: true, categoryId: true, accountType: true, season: true, seasonYear: true, deduct: true, name: true },
    });
    if (!cls) throw new Error("班级不存在");

    const skippedDetail: { studentId: string; reason: string }[] = [];

    // 已在读的学生直接跳过
    const activeExisting = await tx.classStudent.findMany({
      where: { classId, studentId: { in: studentIds }, status: 1 },
      select: { studentId: true },
    });
    const activeSet = new Set(activeExisting.map((e) => e.studentId));
    const candidateIds = studentIds.filter((id) => !activeSet.has(id));
    if (candidateIds.length === 0) {
      return { enrolled: 0, skipped: studentIds.length, skippedDetail, periodsLinked: 0, qualifiedIds: [] as string[] };
    }

    const accountType = toAccountType(cls.accountType);
    const qualifiedIds: string[] = [];
    // 仅历史体系入班绑定期 classId；现行体系账户池化，不绑期（入班真相源=ClassStudent）
    const periodIdByStudent = new Map<string, string>();

    if (accountType) {
      // ===== 现行体系：按账户余额(ClassHour 池)判定，跨 courseId/季节 =====
      const rootCategoryId = await resolveRootCategoryId(cls.categoryId, tx);
      if (!rootCategoryId) throw new Error(`班级 ${cls.name} 标记为现行体系但无法解析课程品类`);
      const balances = await tx.classHour.groupBy({
        by: ["studentId"],
        where: withOrgScope({
          studentId: { in: candidateIds },
          rootCategoryId,
          accountType,
          deprecated: false,
        }, orgScope),
        _sum: { periodRemains: true },
      });
      const balMap = new Map(balances.map((b) => [b.studentId, b._sum.periodRemains ?? 0]));
      for (const sid of candidateIds) {
        const bal = balMap.get(sid) ?? 0;
        if (cls.deduct > 0 && bal < cls.deduct) {
          skippedDetail.push({ studentId: sid, reason: `${ACCOUNT_TYPE_LABELS[accountType]}账户余额 ${bal} 节，不足扣课时 ${cls.deduct} 节` });
          continue;
        }
        qualifiedIds.push(sid);
      }
    } else {
      // ===== 历史体系：原 OrderItemPeriod 匹配逻辑（行为不变）=====
      const pickedByStudent = new Map<string, { periodId: string; createdAt: Date; seqNo: number; remain: number }>();
      if (cls.courseId) {
        const isSeasonal = !!cls.season && cls.seasonYear != null;
        const candidates = await tx.orderItemPeriod.findMany({
          where: {
            classId: null,
            refundedAt: null,
            consumedHours: 0,
            season: isSeasonal ? cls.season : null,
            seasonYear: isSeasonal ? cls.seasonYear : null,
            orderItem: {
              courseId: cls.courseId,
              // org 守卫：仅链接攻击者可见 org 内订单的期，防止把他人 org 学生的 OrderItemPeriod
              // 链接到本班（跨组织写入 + 把外部学生纳入己方班级名册）
              order: withOrgScope(
                {
                  studentId: { in: candidateIds },
                  deletedAt: null,
                  status: { in: [...ACTIVE_PAID_ORDER_STATUSES] },
                },
                orgScope,
              ),
            },
          },
          select: {
            id: true,
            seqNo: true,
            periodHours: true,
            consumedHours: true,
            orderItem: { select: { order: { select: { studentId: true, createdAt: true } } } },
          },
        });

        for (const p of candidates) {
          const studentId = p.orderItem.order.studentId;
          const createdAt = p.orderItem.order.createdAt;
          const remain = p.periodHours - p.consumedHours;
          const prev = pickedByStudent.get(studentId);
          if (!prev || createdAt < prev.createdAt || (createdAt.getTime() === prev.createdAt.getTime() && p.seqNo < prev.seqNo)) {
            pickedByStudent.set(studentId, { periodId: p.id, createdAt, seqNo: p.seqNo, remain });
          }
        }
      }

      for (const sid of candidateIds) {
        const picked = pickedByStudent.get(sid);
        if (!picked) {
          skippedDetail.push({ studentId: sid, reason: "该学生在本课程下无可用未排班期（订单未支付/已退费/已排班）" });
          continue;
        }
        if (cls.deduct > 0 && picked.remain < cls.deduct) {
          skippedDetail.push({ studentId: sid, reason: `匹配期剩余课时 ${picked.remain} 节，不足扣课时 ${cls.deduct} 节` });
          continue;
        }
        periodIdByStudent.set(sid, picked.periodId);
        qualifiedIds.push(sid);
      }
    }

    if (qualifiedIds.length === 0) {
      return { enrolled: 0, skipped: studentIds.length - activeSet.size, skippedDetail, periodsLinked: 0, qualifiedIds };
    }

    // 容量校验（按达标者数算，避免不达标者无意义占用名额）
    const currentCount = await tx.classStudent.count({
      where: { classId, status: 1 },
    });
    if (cls.maxStudent > 0 && currentCount + qualifiedIds.length > cls.maxStudent) {
      throw new Error(`超出班级最大人数限制（${cls.maxStudent}），当前 ${currentCount} 人，待添加 ${qualifiedIds.length} 人`);
    }

    // 历史非在读记录（如被自动退课 status=2）→ 复活为 status=1
    const inactive = await tx.classStudent.findMany({
      where: { classId, studentId: { in: qualifiedIds } },
      select: { studentId: true },
    });
    const inactiveSet = new Set(inactive.map((e) => e.studentId));
    let revived = 0;
    if (inactiveSet.size > 0) {
      const r = await tx.classStudent.updateMany({
        where: { classId, studentId: { in: Array.from(inactiveSet) } },
        data: { status: 1 },
      });
      revived = r.count;
    }

    // 全新的插入
    const trulyNewIds = qualifiedIds.filter((id) => !inactiveSet.has(id));
    const created = trulyNewIds.length > 0
      ? await tx.classStudent.createMany({
          data: trulyNewIds.map((studentId) => ({ classId, studentId })),
          skipDuplicates: true,
        })
      : { count: 0 };

    // 现行体系账户池化不绑期（periodIdByStudent 为空）；历史体系绑定匹配到的期
    const periodIds = qualifiedIds
      .map((sid) => periodIdByStudent.get(sid))
      .filter((x): x is string => !!x);
    const linkRes = periodIds.length > 0
      ? await tx.orderItemPeriod.updateMany({
          where: { id: { in: periodIds } },
          data: { classId },
        })
      : { count: 0 };

    return {
      enrolled: revived + created.count,
      skipped: studentIds.length - qualifiedIds.length,
      skippedDetail,
      periodsLinked: linkRes.count,
      qualifiedIds,
    };
  });

  if (result.qualifiedIds.length > 0) {
    fireSearchSync(
      `upsertStudentDocs(enroll:${classId})`,
      upsertStudentDocs(result.qualifiedIds),
    );
  }
  return result;
}

/** 移除班级学生（入口加 org 守卫） */
export async function unenrollStudent(
  classId: string,
  studentId: string,
  orgScope: OrgScopeInput,
) {
  // 入口守卫：班级必须在可见 org
  const cls = await prisma.class.findFirst({
    where: withOrgScope({ id: classId }, orgScope),
    select: { id: true },
  });
  if (!cls) throw new Error("班级不存在");

  const res = await prisma.classStudent.delete({
    where: { classId_studentId: { classId, studentId } },
  });
  fireSearchSync(`upsertStudentDoc(unenroll:${classId})`, upsertStudentDoc(studentId));
  return res;
}

/** 获取所有班级（下拉简要） */
export async function getAllClassesSimple(
  opts: {
    campusId?: string;
    courseId?: string;
    season?: string;
    seasonYear?: number;
  },
  orgScope: OrgScopeInput,
) {
  const whereRaw: Record<string, unknown> = { deletedAt: null, status: { in: [0, 1, 2] } };
  if (opts.campusId) whereRaw.campusId = opts.campusId;
  if (opts.courseId) whereRaw.courseId = opts.courseId;
  if (opts.season) whereRaw.season = opts.season;
  if (typeof opts.seasonYear === "number") whereRaw.seasonYear = opts.seasonYear;

  return prisma.class.findMany({
    where: withOrgScope(whereRaw, orgScope),
    select: {
      id: true, no: true, name: true, courseId: true, campusId: true,
      season: true, seasonYear: true,
    },
    orderBy: { createdAt: "desc" },
  });
}
