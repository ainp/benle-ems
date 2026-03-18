import { prisma } from "@/lib/prisma";
import type {
  CreateStudentInput,
  UpdateStudentInput,
  UpdateStudentDetailInput,
  StudentQueryInput,
  StudentFormInput,
} from "@/schemas/student";

/** 创建学生（支持同时携带 detail 字段，salesUserId 非空时自动创建线索） */
export async function createStudent(input: CreateStudentInput | StudentFormInput, salesUserId?: string) {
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

    // sales 角色创建学生时自动创建线索
    if (salesUserId && campusId) {
      await tx.lead.create({
        data: {
          studentId: student.id,
          campusId,
          salesUserId,
          createdById: salesUserId,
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

  const [data, total] = await Promise.all([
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
  return prisma.student.update({
    where: { id },
    data: { deletedAt: new Date() },
  });
}
