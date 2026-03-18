import { prisma } from "@/lib/prisma";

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
  type: "teacher" | "classroom" | "class";
  message: string;
  scheduleId: string;
}

/** 3维冲突检测：教师/教室/班级同日同时段 */
export async function detectConflicts(input: ConflictCheck): Promise<Conflict[]> {
  const conflicts: Conflict[] = [];
  const date = new Date(input.scheduleDate);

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

  return conflicts;
}
