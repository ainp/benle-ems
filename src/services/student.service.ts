import { prisma } from "@/lib/prisma";
import type {
  CreateStudentInput,
  UpdateStudentInput,
  UpdateStudentDetailInput,
  StudentQueryInput,
  StudentFormInput,
} from "@/schemas/student";

/** 创建学生（始终创建 Lead，可指定课程顾问 salesUserId） */
export async function createStudent(
  input: CreateStudentInput | StudentFormInput,
  opts: { salesUserId?: string; createdById?: string } = {},
) {
  const { name, nickname, mobile, gender, birthday, campusId } = input;
  const detailFields: Record<string, unknown> = {};
  for (const key of ["campusSchoolId", "schoolClass", "grade", "detailAddress"] as const) {
    if (key in input && (input as Record<string, unknown>)[key]) detailFields[key] = (input as Record<string, unknown>)[key];
  }
  return prisma.$transaction(async (tx) => {
    const student = await tx.student.create({
      data: {
        name,
        nickname,
        mobile: mobile || null,
        gender,
        birthday: birthday ? new Date(birthday) : null,
        campusId,
      },
    });

    // 同步创建详情表
    await tx.studentDetail.create({
      data: { studentId: student.id, ...detailFields },
    });

    // 始终创建线索（课程顾问可为空，后续可由管理员指定）
    if (campusId) {
      await tx.lead.create({
        data: {
          studentId: student.id,
          campusId,
          salesUserId: opts.salesUserId || null,
          createdById: opts.createdById || opts.salesUserId || null,
        },
      });
    }

    return student;
  });
}

/** 查询学生列表 */
export async function queryStudents(input: StudentQueryInput) {
  const { campusId, page, pageSize, keyword, salesUserId, teacherUserId } = input;
  const skip = (page - 1) * pageSize;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const where: Record<string, any> = {
    campusId,
    deletedAt: null,
  };
  // sales 角色：只看自己名下学生（通过 lead.salesUserId）
  if (salesUserId) {
    where.lead = { salesUserId };
  }
  // teacher 角色：只看自己任教班级中有考勤记录的学生
  if (teacherUserId) {
    where.attendances = {
      some: {
        schedule: {
          class: {
            teachers: { some: { userId: teacherUserId } },
          },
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
export async function getStudentById(id: string) {
  return prisma.student.findFirst({
    where: { id, deletedAt: null },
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
export async function updateStudent(id: string, input: UpdateStudentInput) {
  return prisma.student.update({
    where: { id },
    data: {
      ...(input.name && { name: input.name }),
      ...(input.nickname !== undefined && { nickname: input.nickname }),
      ...(input.mobile !== undefined && { mobile: input.mobile || null }),
      ...(input.gender && { gender: input.gender }),
      ...(input.birthday && { birthday: new Date(input.birthday) }),
    },
  });
}

/** 更新学生详细信息 */
export async function updateStudentDetail(studentId: string, input: UpdateStudentDetailInput) {
  return prisma.studentDetail.upsert({
    where: { studentId },
    update: input,
    create: { studentId, ...input },
  });
}

/** 删除学生（软删除） */
export async function deleteStudent(id: string) {
  return prisma.$transaction(async (tx) => {
    const student = await tx.student.update({
      where: { id },
      data: { deletedAt: new Date() },
    });
    // 同步作废该学生所有未作废的课时记录，避免孤立数据
    await tx.classHour.updateMany({
      where: { studentId: id, deprecated: false },
      data: { deprecated: true, periodRemains: 0, tuitionRemains: 0 },
    });
    return student;
  });
}

/** 简单查询学生列表（仅 id/name/mobile，用于搜索选择） */
export async function queryStudentsSimple(campusId?: string, keyword?: string, courseId?: string) {
  const where: Record<string, unknown> = { deletedAt: null };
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

  // 如果传了 courseId，聚合每个学生该课程的剩余课时
  if (courseId && students.length > 0) {
    const studentIds = students.map((s) => s.id);
    const classHours = await prisma.classHour.groupBy({
      by: ["studentId"],
      where: { studentId: { in: studentIds }, courseId, deprecated: false },
      _sum: { periodRemains: true },
    });
    const remainMap = new Map(classHours.map((ch) => [ch.studentId, ch._sum.periodRemains ?? 0]));
    return students.map((s) => ({ ...s, remainHours: remainMap.get(s.id) ?? 0 }));
  }

  return students.map((s) => ({ ...s, remainHours: 0 }));
}
