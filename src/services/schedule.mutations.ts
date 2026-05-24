import { prisma } from "@/lib/prisma";
import { withOrgScope, assertCampusOrgAccess, type OrgScopeInput } from "@/lib/org-scope";
import type { CreateScheduleInput } from "@/schemas/class";
import { generateScheduleNo, detectConflicts } from "./schedule.helpers";
import { checkDateHolidays, getHolidayKnownUntil } from "./holiday.service";
import { HOLIDAY_LEVEL_MAP } from "@/lib/holiday-presets";
import { formatDateUTC, parseDateUTC } from "@/lib/date-utils";

/** 当排课日期超出已加载假期范围时的统一提示文案 */
const UNKNOWN_HOLIDAY_HINT =
  "此日期超出已公布假期范围（国务院通常于次年 11 月发布下一年假期）。请核对：元旦/春节/清明/劳动节/端午/中秋/国庆。假期发布并导入后请到「系统设置→假期管理→假期冲突」复查";

export { batchAttendance } from "./schedule-attendance";
export { createHomework, submitHomework } from "./schedule-homework";

/** 创建单次排课（含假期检查 + 冲突检测）— 入口加 campus + class + classroom org 守卫 */
export async function createSchedule(input: CreateScheduleInput, orgScope: OrgScopeInput) {
  await assertCampusOrgAccess(orgScope, input.campusId);

  // org 守卫：classId 必须在可见 org（与 batchCreateSchedules 对齐）
  // 防止攻击者用自己 org 的合法 campusId 通过校验，却塞入他人 org 的 classId —
  // Extension 按 class 链派生 organizationId，会把排课注入受害者 org 的班级
  const guardCls = await prisma.class.findFirst({
    where: withOrgScope({ id: input.classId }, orgScope),
    select: { id: true, campusId: true },
  });
  if (!guardCls) throw new Error("班级不存在");
  if (guardCls.campusId !== input.campusId) throw new Error("排课校区与班级不一致");

  // classroom（可选）必须属于同一校区（隐含同 org，campus 已校验在 scope）
  if (input.classroomId) {
    const room = await prisma.classroom.findFirst({
      where: { id: input.classroomId, campusId: input.campusId, deletedAt: null },
      select: { id: true },
    });
    if (!room) throw new Error("教室不存在或不属于该校区");
  }

  // 假期检查
  const holidays = await checkDateHolidays(input.scheduleDate, input.campusId);
  const holidayWarnings: string[] = [];
  if (holidays.length > 0) {
    const topLevel = holidays[0].level;
    if (topLevel === 1) {
      throw new Error(`排课失败：${input.scheduleDate} 为「${holidays[0].name}」（强制停课日），不可排课`);
    }
    holidayWarnings.push(
      ...holidays.map((h) => `${input.scheduleDate} 为「${h.name}」（${HOLIDAY_LEVEL_MAP[h.level]?.label || "假期"}）`)
    );
  } else {
    // 若日期超出已加载假期范围 → 软提示
    const knownUntil = await getHolidayKnownUntil(input.campusId);
    const target = parseDateUTC(input.scheduleDate);
    if (!knownUntil || target > knownUntil) {
      holidayWarnings.push(`${input.scheduleDate}：${UNKNOWN_HOLIDAY_HINT}`);
    }
  }

  const conflicts = await detectConflicts({
    scheduleDate: input.scheduleDate,
    startTime: input.startTime,
    endTime: input.endTime,
    teacherId: input.teacherId,
    assistantId: input.assistantId,
    classroomId: input.classroomId,
    classId: input.classId,
  });
  // 教师/教室/班级冲突阻塞创建，学生冲突仅警告
  const blockingConflicts = conflicts.filter((c) => c.type !== "student");
  const studentWarnings = conflicts.filter((c) => c.type === "student");
  if (blockingConflicts.length > 0) {
    throw new Error(`排课冲突：${blockingConflicts.map((c) => c.message).join("；")}`);
  }
  const schedule = await prisma.schedule.create({
    data: {
      no: generateScheduleNo(),
      classId: input.classId,
      campusId: input.campusId,
      scheduleDate: parseDateUTC(input.scheduleDate),
      startTime: input.startTime,
      endTime: input.endTime,
      teacherId: input.teacherId,
      assistantId: input.assistantId,
      classroomId: input.classroomId,
      deduct: input.deduct,
      remark: input.remark,
    },
  });
  return { schedule, studentWarnings, holidayWarnings };
}

/** 批量生成排课（基于班级属性 + 每天独立配时间）— 入口加 class org 守卫 */
export async function batchCreateSchedules(
  input: {
    classId: string;
    campusId: string;
    schedule: Array<{ weekday: number; startTime: string; endTime: string }>;
  },
  orgScope: OrgScopeInput,
) {
  const { classId, campusId, schedule } = input;
  await assertCampusOrgAccess(orgScope, campusId);

  // 构建每天专属时间表
  const scheduleMap = new Map(
    schedule.map((s) => [s.weekday, { startTime: s.startTime, endTime: s.endTime }])
  );

  // 读取班级信息（org 守卫：class 必须在可见 org）
  const cls = await prisma.class.findFirst({
    where: withOrgScope({ id: classId }, orgScope),
    include: {
      teachers: { where: { type: 1 }, select: { userId: true } },
    },
  });
  if (!cls) throw new Error("班级不存在");
  if (!cls.startTime) throw new Error("班级未设置开课日期，无法排课");
  if (cls.totalPeriod <= 0) throw new Error("班级未设置总课时数");
  if (cls.deduct <= 0) throw new Error("班级扣课时数必须大于0");

  const totalSessions = Math.ceil(cls.totalPeriod / cls.deduct);
  const teacherId = cls.teachers[0]?.userId || undefined;
  const classroomId = cls.classroomId || undefined;

  const created: string[] = [];
  const skipped: { date: string; reason: string }[] = [];
  const studentWarnings: string[] = [];
  const holidayWarnings: string[] = [];

  const current = new Date(cls.startTime);
  const maxDays = 730; // 安全阀：最多遍历两年
  let dayCount = 0;

  while (created.length < totalSessions && dayCount < maxDays) {
    const dow = current.getDay() === 0 ? 7 : current.getDay();
    const daySchedule = scheduleMap.get(dow);
    if (daySchedule) {
      const { startTime, endTime } = daySchedule;
      const dateStr = formatDateUTC(current);

      // 假期检查
      const holidays = await checkDateHolidays(dateStr, campusId);
      if (holidays.length > 0) {
        const topLevel = holidays[0].level;
        if (topLevel === 1) {
          skipped.push({ date: dateStr, reason: `假期停课：${holidays[0].name}` });
          current.setDate(current.getDate() + 1);
          dayCount++;
          continue;
        }
        holidayWarnings.push(
          `${dateStr}: ${holidays.map((h) => h.name).join("、")}（${HOLIDAY_LEVEL_MAP[holidays[0].level]?.label || "假期"}）`
        );
      } else {
        // 批量排课遍历日期；超出已加载假期范围时仅提示一次（避免每天都提示）
        const knownUntil = await getHolidayKnownUntil(campusId);
        if ((!knownUntil || current > knownUntil) && !holidayWarnings.some(w => w.includes(UNKNOWN_HOLIDAY_HINT))) {
          holidayWarnings.push(`${dateStr} 起：${UNKNOWN_HOLIDAY_HINT}`);
        }
      }

      // 冲突检测
      const conflicts = await detectConflicts({
        scheduleDate: dateStr,
        startTime,
        endTime,
        teacherId,
        classroomId,
        classId,
      });
      const blockingConflicts = conflicts.filter((c) => c.type !== "student");
      const swarn = conflicts.filter((c) => c.type === "student");
      if (swarn.length > 0) {
        studentWarnings.push(...swarn.map((c) => `${dateStr}: ${c.message}`));
      }
      if (blockingConflicts.length > 0) {
        skipped.push({ date: dateStr, reason: blockingConflicts.map((c) => c.message).join("；") });
      } else {
        await prisma.schedule.create({
          data: {
            no: generateScheduleNo(),
            classId,
            campusId,
            scheduleDate: parseDateUTC(dateStr),
            startTime,
            endTime,
            teacherId,
            classroomId,
            deduct: cls.deduct,
          },
        });
        created.push(dateStr);
      }
    }
    current.setDate(current.getDate() + 1);
    dayCount++;
  }

  // 自动回填班级结课日期为最后一次排课日期
  const lastDate = created.length > 0 ? created[created.length - 1] : null;
  if (lastDate) {
    await prisma.class.update({
      where: { id: classId },
      data: { endTime: parseDateUTC(lastDate) },
    });
  }

  return {
    created: created.length,
    skipped,
    studentWarnings,
    holidayWarnings,
    endDate: lastDate,
    total: created.length + skipped.length,
  };
}

/** 编辑排课（修改日期/时间，含冲突+假期检测）— 入口加 org 守卫 */
export async function updateSchedule(
  id: string,
  input: { scheduleDate?: string; startTime?: string; endTime?: string },
  orgScope: OrgScopeInput,
) {
  const schedule = await prisma.schedule.findFirst({
    where: withOrgScope({ id }, orgScope),
  });
  if (!schedule) throw new Error("排课不存在");
  if (schedule.status !== 0) throw new Error("只能编辑未开始的排课");

  const scheduleDate = input.scheduleDate || formatDateUTC(schedule.scheduleDate);
  const startTime = input.startTime || schedule.startTime;
  const endTime = input.endTime || schedule.endTime;

  // 假期检查
  const holidays = await checkDateHolidays(scheduleDate, schedule.campusId);
  const holidayWarnings: string[] = [];
  if (holidays.length > 0) {
    if (holidays[0].level === 1) {
      throw new Error(`排课失败：${scheduleDate} 为「${holidays[0].name}」（强制停课日），不可排课`);
    }
    holidayWarnings.push(
      ...holidays.map((h) => `${scheduleDate} 为「${h.name}」（${HOLIDAY_LEVEL_MAP[h.level]?.label || "假期"}）`)
    );
  }

  // 冲突检测（排除自身）
  const conflicts = await detectConflicts({
    scheduleDate,
    startTime,
    endTime,
    teacherId: schedule.teacherId,
    classroomId: schedule.classroomId,
    classId: schedule.classId,
    excludeId: id,
  });
  const blockingConflicts = conflicts.filter((c) => c.type !== "student");
  const studentWarnings = conflicts.filter((c) => c.type === "student");
  if (blockingConflicts.length > 0) {
    throw new Error(`排课冲突：${blockingConflicts.map((c) => c.message).join("；")}`);
  }

  const updated = await prisma.schedule.update({
    where: { id },
    data: {
      scheduleDate: parseDateUTC(scheduleDate),
      startTime,
      endTime,
    },
  });
  return { schedule: updated, studentWarnings, holidayWarnings };
}

/** 取消排课（入口加 org 守卫） */
export async function cancelSchedule(id: string, orgScope: OrgScopeInput) {
  const schedule = await prisma.schedule.findFirst({
    where: withOrgScope({ id }, orgScope),
  });
  if (!schedule) throw new Error("排课不存在");
  if (schedule.status === 1) throw new Error("已完成的排课不能取消");
  return prisma.schedule.update({ where: { id }, data: { status: 2 } });
}
