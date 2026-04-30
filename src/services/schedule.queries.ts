import { prisma } from "@/lib/prisma";
import type { ScheduleQueryInput } from "@/schemas/class";
import { parseDateUTC } from "@/lib/date-utils";

// ========== 排课查询 ==========

/** 查询排课列表 */
export async function querySchedules(input: ScheduleQueryInput) {
  const { campusId, classId, teacherId, startDate, endDate, status, page, pageSize } = input;
  const skip = (page - 1) * pageSize;

  const where: Record<string, unknown> = { deletedAt: null };
  if (campusId) where.campusId = campusId;
  if (classId) where.classId = classId;
  if (teacherId) where.OR = [{ teacherId }, { assistantId: teacherId }];
  if (status !== undefined) where.status = status;
  if (startDate || endDate) {
    where.scheduleDate = {
      ...(startDate && { gte: parseDateUTC(startDate) }),
      ...(endDate && { lte: parseDateUTC(endDate) }),
    };
  }

  const [data, total] = await Promise.all([
    prisma.schedule.findMany({
      where,
      skip,
      take: pageSize,
      orderBy: [{ scheduleDate: "asc" }, { startTime: "asc" }],
      include: {
        class: { select: { id: true, name: true, no: true } },
        campus: { select: { id: true, name: true } },
        teacher: { select: { id: true, nickname: true, status: true, deletedAt: true, successor: { select: { id: true, nickname: true } } } },
        assistant: { select: { id: true, nickname: true, status: true, deletedAt: true, successor: { select: { id: true, nickname: true } } } },
        classroom: { select: { id: true, name: true } },
        _count: { select: { attendances: true } },
        homeworks: { select: { id: true, title: true, status: true }, take: 1 },
      },
    }),
    prisma.schedule.count({ where }),
  ]);

  return { data, total, page, pageSize };
}

/** 获取排课详情 */
export async function getScheduleById(id: string) {
  return prisma.schedule.findUnique({
    where: { id, deletedAt: null },
    include: {
      class: { select: { id: true, name: true, no: true, deduct: true } },
      campus: { select: { id: true, name: true } },
      teacher: { select: { id: true, nickname: true, status: true, deletedAt: true, successor: { select: { id: true, nickname: true } } } },
      assistant: { select: { id: true, nickname: true, status: true, deletedAt: true, successor: { select: { id: true, nickname: true } } } },
      classroom: { select: { id: true, name: true } },
      attendances: {
        include: {
          student: { select: { id: true, name: true } },
        },
        orderBy: { createdAt: "asc" },
      },
      homeworks: {
        orderBy: { createdAt: "desc" },
        include: {
          _count: { select: { students: true } },
        },
      },
    },
  });
}

/** 查询班级作业列表 */
export async function queryHomeworks(classId: string, page = 1, pageSize = 20) {
  const skip = (page - 1) * pageSize;

  const [data, total] = await Promise.all([
    prisma.homework.findMany({
      where: { classId },
      skip,
      take: pageSize,
      orderBy: { createdAt: "desc" },
      include: {
        schedule: { select: { id: true, scheduleDate: true, startTime: true } },
        _count: { select: { students: true } },
      },
    }),
    prisma.homework.count({ where: { classId } }),
  ]);

  return { data, total, page, pageSize };
}
