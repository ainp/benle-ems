import { prisma } from "@/lib/prisma";
import { parseDateUTC } from "@/lib/date-utils";

// ========== 排课编号生成 ==========

export function generateScheduleNo(): string {
  const d = new Date();
  const date = [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, "0"),
    String(d.getDate()).padStart(2, "0"),
  ].join("");
  const seq = String(Math.floor(Math.random() * 999999)).padStart(6, "0");
  return `S${date}${seq}`;
}

export function generateAttendanceNo(): string {
  const d = new Date();
  const ts = d.getTime().toString(36);
  const seq = String(Math.floor(Math.random() * 9999)).padStart(4, "0");
  return `AT${ts}${seq}`;
}

// ========== 冲突检测 ==========

export interface ConflictCheck {
  scheduleDate: string; // YYYY-MM-DD
  startTime: string;
  endTime: string;
  teacherId?: string | null;
  assistantId?: string | null;
  classroomId?: string | null;
  classId: string;
  excludeId?: string; // 编辑时排除自身
}

export interface Conflict {
  type: "teacher" | "classroom" | "class" | "student";
  message: string;
  scheduleId: string;
}

/** 4维冲突检测：教师/教室/班级/学生 同日同时段 */
export async function detectConflicts(input: ConflictCheck): Promise<Conflict[]> {
  const conflicts: Conflict[] = [];
  const date = parseDateUTC(input.scheduleDate);

  // 查询同日同时段的排课（时间段有重叠）
  const overlapping = await prisma.schedule.findMany({
    where: {
      scheduleDate: date,
      deletedAt: null,
      status: { not: 2 }, // 非已取消
      ...(input.excludeId && { id: { not: input.excludeId } }),
      // 时间段重叠条件：开始时间 < 对方结束时间 AND 结束时间 > 对方开始时间
      startTime: { lt: input.endTime },
      endTime: { gt: input.startTime },
    },
    select: {
      id: true,
      classId: true,
      teacherId: true,
      assistantId: true,
      classroomId: true,
      startTime: true,
      endTime: true,
      class: { select: { name: true } },
    },
  });

  for (const s of overlapping) {
    // 1. 教师冲突
    if (input.teacherId && (s.teacherId === input.teacherId || s.assistantId === input.teacherId)) {
      conflicts.push({
        type: "teacher",
        message: `主讲教师在 ${s.startTime}-${s.endTime} 已有排课（${s.class.name}）`,
        scheduleId: s.id,
      });
    }
    if (input.assistantId && (s.teacherId === input.assistantId || s.assistantId === input.assistantId)) {
      conflicts.push({
        type: "teacher",
        message: `助教在 ${s.startTime}-${s.endTime} 已有排课（${s.class.name}）`,
        scheduleId: s.id,
      });
    }

    // 2. 教室冲突
    if (input.classroomId && s.classroomId === input.classroomId) {
      conflicts.push({
        type: "classroom",
        message: `教室在 ${s.startTime}-${s.endTime} 已被占用（${s.class.name}）`,
        scheduleId: s.id,
      });
    }

    // 3. 班级冲突
    if (s.classId === input.classId) {
      conflicts.push({
        type: "class",
        message: `该班级在 ${s.startTime}-${s.endTime} 已有排课`,
        scheduleId: s.id,
      });
    }
  }

  // 4. 学生冲突：检查本班已报名学生是否在其他重叠排课的班级中也有报名
  if (overlapping.length > 0) {
    const otherClassIds = [...new Set(overlapping.filter((s) => s.classId !== input.classId).map((s) => s.classId))];
    if (otherClassIds.length > 0) {
      // 查询本班在读学生
      const myStudents = await prisma.classStudent.findMany({
        where: { classId: input.classId, status: 1 },
        select: { studentId: true, student: { select: { name: true } } },
      });
      if (myStudents.length > 0) {
        // 查询这些学生在冲突班级中的报名记录
        const myStudentIds = myStudents.map((s) => s.studentId);
        const conflictEnrollments = await prisma.classStudent.findMany({
          where: { classId: { in: otherClassIds }, studentId: { in: myStudentIds }, status: 1 },
          select: { studentId: true, classId: true, class: { select: { name: true } } },
        });
        // 按学生聚合
        const studentNameMap = new Map(myStudents.map((s) => [s.studentId, s.student.name]));
        for (const ce of conflictEnrollments) {
          const relatedSchedule = overlapping.find((s) => s.classId === ce.classId);
          conflicts.push({
            type: "student",
            message: `学生「${studentNameMap.get(ce.studentId)}」同时报名了「${ce.class.name}」，时间冲突`,
            scheduleId: relatedSchedule?.id || "",
          });
        }
      }
    }
  }

  return conflicts;
}
