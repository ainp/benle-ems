import { prisma } from "@/lib/prisma";
import type {
  ClassHourQueryInput,
  LedgerQueryInput,
} from "@/schemas/class-hour";

// ========== 课时余额查询 ==========

/** 查询课时余额列表 */
export async function queryClassHours(input: ClassHourQueryInput) {
  const { campusId, studentId, courseId, deprecated, salesUserId, teacherUserId, page, pageSize } = input;
  const skip = (page - 1) * pageSize;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const where: Record<string, any> = {};
  if (campusId) where.campusId = campusId;
  if (studentId) where.studentId = studentId;
  if (courseId) where.courseId = courseId;
  if (deprecated !== undefined) where.deprecated = deprecated;
  // sales 角色：只看自己名下学生的课时（通过 lead.salesUserId）
  if (salesUserId) {
    where.student = { lead: { salesUserId } };
  }
  // teacher 角色：只看自己任教班级中有考勤记录的学生的课时
  if (teacherUserId) {
    where.student = {
      attendances: {
        some: {
          schedule: {
            class: {
              teachers: { some: { userId: teacherUserId } },
            },
          },
        },
      },
    };
  }

  const [data, total] = await Promise.all([
    prisma.classHour.findMany({
      where,
      skip,
      take: pageSize,
      orderBy: { createdAt: "desc" },
      include: {
        student: { select: { id: true, name: true } },
        campus: { select: { id: true, name: true } },
        course: { select: { id: true, name: true } },
        rootCategory: { select: { id: true, name: true } },
        order: { select: { id: true, no: true } },
      },
    }),
    prisma.classHour.count({ where }),
  ]);

  return { data, total, page, pageSize };
}

/** 获取课时详情（含 Ledger） */
export async function getClassHourById(id: string) {
  return prisma.classHour.findUnique({
    where: { id },
    include: {
      student: { select: { id: true, name: true } },
      campus: { select: { id: true, name: true } },
      course: { select: { id: true, name: true } },
      order: { select: { id: true, no: true } },
      ledger: { orderBy: { createdAt: "desc" }, take: 50 },
      adjusts: {
        orderBy: { createdAt: "desc" },
        take: 20,
        include: {
          checker: { select: { id: true, nickname: true } },
        },
      },
    },
  });
}

/** 查询学生课时汇总 */
export async function getStudentClassHourSummary(studentId: string, campusId?: string) {
  const where: Record<string, unknown> = { studentId, deprecated: false };
  if (campusId) where.campusId = campusId;

  const classHours = await prisma.classHour.findMany({
    where,
    include: {
      course: { select: { id: true, name: true } },
      rootCategory: { select: { id: true, name: true } },
    },
  });

  const totalPeriod = classHours.reduce((s, ch) => s + ch.period, 0);
  const totalRemains = classHours.reduce((s, ch) => s + ch.periodRemains, 0);
  const totalTuition = classHours.reduce((s, ch) => s + ch.tuition, 0);
  const totalTuitionRemains = classHours.reduce((s, ch) => s + ch.tuitionRemains, 0);

  return {
    classHours,
    summary: { totalPeriod, totalRemains, totalTuition, totalTuitionRemains },
  };
}

// ========== Ledger 查询 ==========

/** 查询课时变更日志 */
export async function queryLedger(input: LedgerQueryInput) {
  const { classHourId, page, pageSize } = input;
  const skip = (page - 1) * pageSize;

  const [data, total] = await Promise.all([
    prisma.classHourLedger.findMany({
      where: { classHourId },
      skip,
      take: pageSize,
      orderBy: { createdAt: "desc" },
    }),
    prisma.classHourLedger.count({ where: { classHourId } }),
  ]);

  return { data, total, page, pageSize };
}

// ========== 待审核调整查询 ==========

/** 查询待审核调整列表 */
export async function queryPendingAdjusts(campusId?: string) {
  const where: Record<string, unknown> = { status: 1 };
  if (campusId) where.campusId = campusId;

  return prisma.classHourAdjust.findMany({
    where,
    orderBy: { createdAt: "desc" },
    include: {
      student: { select: { id: true, name: true } },
      classHour: {
        select: {
          id: true,
          periodRemains: true,
          course: { select: { name: true } },
        },
      },
    },
  });
}
