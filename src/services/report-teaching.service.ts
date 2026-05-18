/**
 * 教务报表层（W3.5 + W3.6）。
 *
 * 行级过滤（teacher 角色）：通过 Schedule.teacherId / Homework.creatorId 过滤；
 * 不走 Class.teachers join（lessons #138 教训：行级过滤别用 attendance 这类事件型代理键）。
 *
 * 班级出勤口径：attendance.status 1=到课 2=迟到 3=请假 4=缺课
 *   attendanceRate = (presentCount + lateCount) / total × 100
 */

import { prisma } from "@/lib/prisma";
import { startOfTodayShanghai } from "@/lib/date-utils";
import type { DateRange } from "@/lib/date-range";

export interface TeachingFilters {
  /** teacher 角色必传 ctx.userId；其他角色可空 */
  teacherUserId?: string;
  campusId?: string;
}

// ============== W3.5 教师工作台 ==============

export interface TeachingDashboardResult {
  todaySchedulesTotal: number;
  todaySchedulesDone: number;
  weekSchedulesTotal: number;
  pendingHomeworkCount: number;
}

export async function getTeachingDashboard(filters: TeachingFilters): Promise<TeachingDashboardResult> {
  const { teacherUserId, campusId } = filters;
  const today = startOfTodayShanghai();
  const tomorrow = new Date(today.getTime() + 24 * 3600 * 1000);
  const weekStart = new Date(today);
  const dow = weekStart.getDay();
  weekStart.setDate(weekStart.getDate() - (dow === 0 ? 6 : dow - 1));
  const weekEnd = new Date(weekStart.getTime() + 7 * 24 * 3600 * 1000);

  const scheduleBase: Record<string, unknown> = {
    deletedAt: null,
    status: { not: 2 },
  };
  if (teacherUserId) scheduleBase.teacherId = teacherUserId;
  if (campusId) scheduleBase.campusId = campusId;

  const [todaySchedules, weekCount, pendingHw] = await Promise.all([
    prisma.schedule.findMany({
      where: { ...scheduleBase, scheduleDate: { gte: today, lt: tomorrow } },
      select: { id: true, _count: { select: { attendances: true } } },
    }),
    prisma.schedule.count({
      where: { ...scheduleBase, scheduleDate: { gte: weekStart, lt: weekEnd } },
    }),
    prisma.homeworkStudent.count({
      where: {
        status: 1,
        homework: {
          ...(teacherUserId ? { creatorId: teacherUserId } : {}),
          ...(campusId ? { class: { campusId } } : {}),
          deletedAt: null,
        },
      },
    }),
  ]);

  const todaySchedulesDone = todaySchedules.filter((s) => s._count.attendances > 0).length;

  return {
    todaySchedulesTotal: todaySchedules.length,
    todaySchedulesDone,
    weekSchedulesTotal: weekCount,
    pendingHomeworkCount: pendingHw,
  };
}

// ============== W3.6 出勤热力图 ==============

export interface AttendanceHeatmapCell {
  date: string;
  presentCount: number;
  lateCount: number;
  leaveCount: number;
  absentCount: number;
  total: number;
  attendanceRate: number;
}

export async function getAttendanceHeatmap(
  filters: TeachingFilters,
  range: DateRange,
): Promise<AttendanceHeatmapCell[]> {
  const { teacherUserId, campusId } = filters;
  const scheduleWhere: Record<string, unknown> = {
    scheduleDate: { gte: range.from, lte: range.to },
  };
  if (teacherUserId) scheduleWhere.teacherId = teacherUserId;
  if (campusId) scheduleWhere.campusId = campusId;

  const attendances = await prisma.attendance.findMany({
    where: { schedule: scheduleWhere },
    select: { status: true, schedule: { select: { scheduleDate: true } } },
  });

  const map = new Map<string, AttendanceHeatmapCell>();
  for (const a of attendances) {
    const date = a.schedule.scheduleDate.toISOString().slice(0, 10);
    let cell = map.get(date);
    if (!cell) {
      cell = { date, presentCount: 0, lateCount: 0, leaveCount: 0, absentCount: 0, total: 0, attendanceRate: 0 };
      map.set(date, cell);
    }
    if (a.status === 1) cell.presentCount++;
    else if (a.status === 2) cell.lateCount++;
    else if (a.status === 3) cell.leaveCount++;
    else if (a.status === 4) cell.absentCount++;
    cell.total++;
  }

  const cells = Array.from(map.values()).sort((a, b) => a.date.localeCompare(b.date));
  for (const c of cells) {
    c.attendanceRate = c.total > 0 ? ((c.presentCount + c.lateCount) / c.total) * 100 : 0;
  }
  return cells;
}
