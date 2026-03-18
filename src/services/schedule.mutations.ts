import { prisma } from "@/lib/prisma";
import type { CreateScheduleInput } from "@/schemas/class";
import { generateScheduleNo, detectConflicts } from "./schedule.helpers";

export { batchAttendance } from "./schedule-attendance";
export { createHomework, submitHomework } from "./schedule-homework";

/** 创建单次排课（含冲突检测） */
export async function createSchedule(input: CreateScheduleInput) {
  const conflicts = await detectConflicts({
    scheduleDate: input.scheduleDate,
    startTime: input.startTime,
    endTime: input.endTime,
    teacherId: input.teacherId,
    assistantId: input.assistantId,
    classroomId: input.classroomId,
    classId: input.classId,
  });
  if (conflicts.length > 0) {
    throw new Error(`排课冲突：${conflicts.map((c) => c.message).join("；")}`);
  }
  return prisma.schedule.create({
    data: {
      no: generateScheduleNo(),
      classId: input.classId,
      campusId: input.campusId,
      scheduleDate: new Date(input.scheduleDate),
      startTime: input.startTime,
      endTime: input.endTime,
      teacherId: input.teacherId,
      assistantId: input.assistantId,
      classroomId: input.classroomId,
      deduct: input.deduct,
      remark: input.remark,
    },
  });
}

/** 批量生成排课（从模板） */
export async function batchCreateSchedules(
  templateId: string,
  classId: string,
  campusId: string,
  startDate: string,
  endDate: string
) {
  const template = await prisma.scheduleTemplate.findUnique({ where: { id: templateId } });
  if (!template) throw new Error("排课模板不存在");

  const start = new Date(startDate);
  const end = new Date(endDate);
  const created: string[] = [];
  const skipped: { date: string; reason: string }[] = [];
  const current = new Date(start);
  let weekCount = 0;

  while (current <= end) {
    const dow = current.getDay() === 0 ? 7 : current.getDay();
    if (dow === template.dayOfWeek) {
      weekCount++;
      if ((weekCount - 1) % template.intervalTimes === 0) {
        const dateStr = current.toISOString().split("T")[0];
        const conflicts = await detectConflicts({
          scheduleDate: dateStr,
          startTime: template.startTime,
          endTime: template.endTime,
          teacherId: template.teacherId,
          assistantId: template.assistantId,
          classroomId: template.classroomId,
          classId,
        });
        if (conflicts.length > 0) {
          skipped.push({ date: dateStr, reason: conflicts.map((c) => c.message).join("；") });
        } else {
          await prisma.schedule.create({
            data: {
              no: generateScheduleNo(), classId, campusId,
              scheduleDate: new Date(dateStr),
              startTime: template.startTime, endTime: template.endTime,
              teacherId: template.teacherId, assistantId: template.assistantId,
              classroomId: template.classroomId, deduct: 1,
            },
          });
          created.push(dateStr);
        }
      }
    }
    current.setDate(current.getDate() + 1);
  }
  return { created: created.length, skipped, total: created.length + skipped.length };
}

/** 取消排课 */
export async function cancelSchedule(id: string) {
  const schedule = await prisma.schedule.findUnique({ where: { id } });
  if (!schedule) throw new Error("排课不存在");
  if (schedule.status === 1) throw new Error("已完成的排课不能取消");
  return prisma.schedule.update({ where: { id }, data: { status: 2 } });
}
