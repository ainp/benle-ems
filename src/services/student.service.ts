import { prisma } from "@/lib/prisma";
import type {
  CreateStudentInput,
  UpdateStudentInput,
  UpdateStudentDetailInput,
  StudentQueryInput,
} from "@/schemas/student";

/** 创建学生 */
export async function createStudent(input: CreateStudentInput) {
  return prisma.$transaction(async (tx) => {
    const student = await tx.student.create({
      data: {
        name: input.name,
        nickname: input.nickname,
        mobile: input.mobile || null,
        gender: input.gender,
        birthday: input.birthday ? new Date(input.birthday) : null,
        campusId: input.campusId,
      },
    });

    // 同步创建详情表
    await tx.studentDetail.create({
      data: { studentId: student.id },
    });

    return student;
  });
}

/** 查询学生列表 */
export async function queryStudents(input: StudentQueryInput) {
  const { campusId, page, pageSize, keyword, salesUserId } = input;
  const skip = (page - 1) * pageSize;

  const where = {
    campusId,
    deletedAt: null,
    ...(salesUserId && { lead: { salesUserId } }),
    ...(keyword && {
      OR: [
        { name: { contains: keyword, mode: "insensitive" as const } },
        { mobile: { contains: keyword } },
      ],
    }),
  };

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
      detail: true,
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
      wallet: true,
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
