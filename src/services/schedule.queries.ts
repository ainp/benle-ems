import { prisma } from "@/lib/prisma";
import { withOrgScope, type OrgScopeInput } from "@/lib/org-scope";
import type { ScheduleQueryInput } from "@/schemas/class";
import { parseDateUTC } from "@/lib/date-utils";

// ========== 排课查询 ==========

/** 查询排课列表 */
export async function querySchedules(input: ScheduleQueryInput, orgScope: OrgScopeInput) {
  const { campusId, classId, teacherId, startDate, endDate, status, page, pageSize } = input;
  const skip = (page - 1) * pageSize;

  const whereRaw: Record<string, unknown> = { deletedAt: null };
  if (campusId) whereRaw.campusId = campusId;
  if (classId) whereRaw.classId = classId;
  if (teacherId) whereRaw.OR = [{ teacherId }, { assistantId: teacherId }];
  if (status !== undefined) whereRaw.status = status;
  if (startDate || endDate) {
    whereRaw.scheduleDate = {
      ...(startDate && { gte: parseDateUTC(startDate) }),
      ...(endDate && { lte: parseDateUTC(endDate) }),
    };
  }
  const where = withOrgScope(whereRaw, orgScope);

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
export async function getScheduleById(id: string, orgScope: OrgScopeInput) {
  return prisma.schedule.findFirst({
    where: withOrgScope({ id, deletedAt: null }, orgScope),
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

/** 查询班级作业列表（入口加 class org 守卫） */
export async function queryHomeworks(
  classId: string,
  orgScope: OrgScopeInput,
  page = 1,
  pageSize = 20,
) {
  // 入口守卫：班级必须在可见 org
  const cls = await prisma.class.findFirst({
    where: withOrgScope({ id: classId }, orgScope),
    select: { id: true },
  });
  if (!cls) return { data: [], total: 0, page, pageSize };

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
