import { prisma } from "@/lib/prisma";
import { withOrgScope, type OrgScopeInput } from "@/lib/org-scope";

/**
 * 排课与假期冲突项
 */
export type HolidayConflictItem = {
  scheduleId: string;
  scheduleNo: string;
  scheduleDate: string; // ISO YYYY-MM-DD
  startTime: string;
  endTime: string;
  classId: string;
  className: string;
  campusId: string;
  campusName: string;
  teacherId: string | null;
  teacherName: string | null;
  status: number;
  dismissed: boolean;
  holidayId: string;
  holidayName: string;
  holidayLevel: number;
};

/**
 * 扫描"未来强制停课假期 ↔ 未开始排课"的所有冲突。
 *
 * 触发场景：
 * - 假期数据新增/导入后（自动）
 * - 假期管理页"假期冲突"Tab 加载时（按需）
 *
 * 范围：
 * - schedule.status = 0（未开始）
 * - holiday.level = 1（强制停课）
 * - 全局假期 + schedule 所属校区的私有假期
 */
export async function scanHolidayConflicts(
  orgScope: OrgScopeInput,
  params?: {
    year?: number;
    includeDismissed?: boolean;
  },
): Promise<HolidayConflictItem[]> {
  const where: Record<string, unknown> = {
    deletedAt: null,
    status: 1,
    level: 1,
  };
  if (params?.year) where.year = params.year;

  const holidays = await prisma.holiday.findMany({
    where,
    select: {
      id: true,
      name: true,
      level: true,
      startDate: true,
      endDate: true,
      campusId: true,
    },
  });
  if (holidays.length === 0) return [];

  // 把所有"假期日期范围 + campusId"的过滤条件 OR 起来一次查 schedule
  const orFilters = holidays.map((h) => {
    const filter: Record<string, unknown> = {
      scheduleDate: { gte: h.startDate, lte: h.endDate },
    };
    if (h.campusId) filter.campusId = h.campusId; // 校区私有假期仅匹配该校区
    return filter;
  });

  // Schedule 有 organizationId 直列 → withOrgScope 过滤（只扫可见 org 的排课）
  const scheduleWhere: Record<string, unknown> = withOrgScope(
    {
      deletedAt: null,
      status: 0,
      OR: orFilters,
    },
    orgScope,
  );
  if (!params?.includeDismissed) scheduleWhere.holidayConflictDismissed = false;

  const schedules = await prisma.schedule.findMany({
    where: scheduleWhere,
    include: {
      class: { select: { id: true, name: true } },
      campus: { select: { id: true, name: true } },
      teacher: { select: { id: true, nickname: true } },
    },
    orderBy: { scheduleDate: "asc" },
  });

  // 关联具体命中的 holiday（一个排课可能命中多条假期，全局 + 校区都返）
  const result: HolidayConflictItem[] = [];
  for (const s of schedules) {
    for (const h of holidays) {
      // 校区私有假期：仅匹配 schedule.campusId === holiday.campusId
      if (h.campusId && h.campusId !== s.campusId) continue;
      // 日期是否落在假期范围内
      if (s.scheduleDate < h.startDate || s.scheduleDate > h.endDate) continue;
      result.push({
        scheduleId: s.id,
        scheduleNo: s.no,
        scheduleDate: s.scheduleDate.toISOString().slice(0, 10),
        startTime: s.startTime,
        endTime: s.endTime,
        classId: s.class.id,
        className: s.class.name,
        campusId: s.campus.id,
        campusName: s.campus.name,
        teacherId: s.teacher?.id ?? null,
        teacherName: s.teacher?.nickname ?? null,
        status: s.status,
        dismissed: s.holidayConflictDismissed,
        holidayId: h.id,
        holidayName: h.name,
        holidayLevel: h.level,
      });
    }
  }
  return result;
}

/** 取消排课（status=2）— 入口加 org 守卫 */
export async function cancelScheduleForHoliday(scheduleId: string, orgScope: OrgScopeInput) {
  const guard = await prisma.schedule.findFirst({
    where: withOrgScope({ id: scheduleId }, orgScope),
    select: { id: true },
  });
  if (!guard) throw new Error("排课不存在");
  return prisma.schedule.update({
    where: { id: scheduleId },
    data: { status: 2 },
  });
}

/** 标记忽略 / 取消忽略 — 入口加 org 守卫 */
export async function setScheduleConflictDismissed(scheduleId: string, dismissed: boolean, orgScope: OrgScopeInput) {
  const guard = await prisma.schedule.findFirst({
    where: withOrgScope({ id: scheduleId }, orgScope),
    select: { id: true },
  });
  if (!guard) throw new Error("排课不存在");
  return prisma.schedule.update({
    where: { id: scheduleId },
    data: { holidayConflictDismissed: dismissed },
  });
}
