import { describe, it, expect } from "vitest";

/**
 * 排课冲突检测核心逻辑的纯函数测试
 * 提取自 schedule.service.ts 的 detectConflicts 函数
 *
 * 冲突规则:
 * - 时间段重叠: startA < endB AND endA > startB
 * - 3 维检测: 教师/教室/班级
 */

// 提取的纯函数：判断两个时间段是否重叠
function isTimeOverlap(
  startA: string,
  endA: string,
  startB: string,
  endB: string
): boolean {
  return startA < endB && endA > startB;
}

// 模拟的排课记录
interface MockSchedule {
  id: string;
  scheduleDate: string;
  startTime: string;
  endTime: string;
  teacherId: string | null;
  assistantId: string | null;
  classroomId: string | null;
  classId: string;
  status: number; // 0=未开始 1=已完成 2=已取消
}

// 提取的纯函数：检测冲突
function detectConflictsPure(
  input: {
    scheduleDate: string;
    startTime: string;
    endTime: string;
    teacherId?: string | null;
    assistantId?: string | null;
    classroomId?: string | null;
    classId: string;
    excludeId?: string;
  },
  existingSchedules: MockSchedule[]
): Array<{ type: string; message: string }> {
  const conflicts: Array<{ type: string; message: string }> = [];

  // 过滤同日、未取消、排除自身的排课
  const candidates = existingSchedules.filter(
    (s) =>
      s.scheduleDate === input.scheduleDate &&
      s.status !== 2 &&
      s.id !== input.excludeId
  );

  for (const s of candidates) {
    if (!isTimeOverlap(input.startTime, input.endTime, s.startTime, s.endTime)) {
      continue;
    }

    // 教师冲突
    if (input.teacherId && (s.teacherId === input.teacherId || s.assistantId === input.teacherId)) {
      conflicts.push({ type: "teacher", message: `教师冲突: ${input.teacherId}` });
    }
    if (input.assistantId && (s.teacherId === input.assistantId || s.assistantId === input.assistantId)) {
      conflicts.push({ type: "teacher", message: `助教冲突: ${input.assistantId}` });
    }

    // 教室冲突
    if (input.classroomId && s.classroomId === input.classroomId) {
      conflicts.push({ type: "classroom", message: `教室冲突: ${input.classroomId}` });
    }

    // 班级冲突
    if (s.classId === input.classId) {
      conflicts.push({ type: "class", message: `班级冲突: ${input.classId}` });
    }
  }

  return conflicts;
}

// ========== 测试 ==========

describe("排课冲突检测", () => {
  describe("isTimeOverlap - 时间段重叠判断", () => {
    it("完全重叠", () => {
      expect(isTimeOverlap("09:00", "10:00", "09:00", "10:00")).toBe(true);
    });

    it("部分重叠（A先开始）", () => {
      expect(isTimeOverlap("09:00", "10:30", "10:00", "11:00")).toBe(true);
    });

    it("部分重叠（B先开始）", () => {
      expect(isTimeOverlap("10:00", "11:00", "09:00", "10:30")).toBe(true);
    });

    it("A包含B", () => {
      expect(isTimeOverlap("09:00", "12:00", "10:00", "11:00")).toBe(true);
    });

    it("B包含A", () => {
      expect(isTimeOverlap("10:00", "11:00", "09:00", "12:00")).toBe(true);
    });

    it("相邻不重叠（A在B前）", () => {
      // A: 09:00-10:00, B: 10:00-11:00 → 不重叠（边界不算冲突）
      expect(isTimeOverlap("09:00", "10:00", "10:00", "11:00")).toBe(false);
    });

    it("相邻不重叠（B在A前）", () => {
      expect(isTimeOverlap("10:00", "11:00", "09:00", "10:00")).toBe(false);
    });

    it("完全不重叠", () => {
      expect(isTimeOverlap("09:00", "10:00", "14:00", "15:00")).toBe(false);
    });
  });

  describe("detectConflictsPure - 3 维冲突检测", () => {
    const existingSchedules: MockSchedule[] = [
      {
        id: "s1", scheduleDate: "2026-03-15",
        startTime: "09:00", endTime: "10:30",
        teacherId: "t1", assistantId: "t2",
        classroomId: "r1", classId: "c1", status: 0,
      },
      {
        id: "s2", scheduleDate: "2026-03-15",
        startTime: "14:00", endTime: "15:30",
        teacherId: "t3", assistantId: null,
        classroomId: "r2", classId: "c2", status: 0,
      },
      {
        id: "s3", scheduleDate: "2026-03-15",
        startTime: "09:00", endTime: "10:30",
        teacherId: "t4", assistantId: null,
        classroomId: "r3", classId: "c3", status: 2, // 已取消
      },
    ];

    it("无冲突（不同时间段）", () => {
      const conflicts = detectConflictsPure({
        scheduleDate: "2026-03-15",
        startTime: "11:00", endTime: "12:00",
        teacherId: "t1", classroomId: "r1", classId: "c1",
      }, existingSchedules);
      expect(conflicts).toHaveLength(0);
    });

    it("无冲突（不同日期）", () => {
      const conflicts = detectConflictsPure({
        scheduleDate: "2026-03-16",
        startTime: "09:00", endTime: "10:30",
        teacherId: "t1", classroomId: "r1", classId: "c1",
      }, existingSchedules);
      expect(conflicts).toHaveLength(0);
    });

    it("教师冲突", () => {
      const conflicts = detectConflictsPure({
        scheduleDate: "2026-03-15",
        startTime: "09:30", endTime: "11:00",
        teacherId: "t1", classroomId: "r_new", classId: "c_new",
      }, existingSchedules);
      const teacherConflicts = conflicts.filter((c) => c.type === "teacher");
      expect(teacherConflicts.length).toBeGreaterThan(0);
    });

    it("助教作为主讲的冲突", () => {
      // t2 是 s1 的助教，现在作为新排课的主讲
      const conflicts = detectConflictsPure({
        scheduleDate: "2026-03-15",
        startTime: "09:30", endTime: "11:00",
        teacherId: "t2", classroomId: "r_new", classId: "c_new",
      }, existingSchedules);
      const teacherConflicts = conflicts.filter((c) => c.type === "teacher");
      expect(teacherConflicts.length).toBeGreaterThan(0);
    });

    it("教室冲突", () => {
      const conflicts = detectConflictsPure({
        scheduleDate: "2026-03-15",
        startTime: "09:30", endTime: "11:00",
        teacherId: "t_new", classroomId: "r1", classId: "c_new",
      }, existingSchedules);
      const roomConflicts = conflicts.filter((c) => c.type === "classroom");
      expect(roomConflicts.length).toBeGreaterThan(0);
    });

    it("班级冲突", () => {
      const conflicts = detectConflictsPure({
        scheduleDate: "2026-03-15",
        startTime: "09:30", endTime: "11:00",
        teacherId: "t_new", classroomId: "r_new", classId: "c1",
      }, existingSchedules);
      const classConflicts = conflicts.filter((c) => c.type === "class");
      expect(classConflicts.length).toBeGreaterThan(0);
    });

    it("三维同时冲突", () => {
      const conflicts = detectConflictsPure({
        scheduleDate: "2026-03-15",
        startTime: "09:00", endTime: "10:30",
        teacherId: "t1", classroomId: "r1", classId: "c1",
      }, existingSchedules);
      // 应该有教师+教室+班级三种冲突
      const types = new Set(conflicts.map((c) => c.type));
      expect(types.has("teacher")).toBe(true);
      expect(types.has("classroom")).toBe(true);
      expect(types.has("class")).toBe(true);
    });

    it("已取消的排课不算冲突", () => {
      // s3 是已取消的，使用相同的教师 t4 和教室 r3
      const conflicts = detectConflictsPure({
        scheduleDate: "2026-03-15",
        startTime: "09:00", endTime: "10:30",
        teacherId: "t4", classroomId: "r3", classId: "c3",
      }, existingSchedules);
      expect(conflicts).toHaveLength(0);
    });

    it("编辑时排除自身", () => {
      const conflicts = detectConflictsPure({
        scheduleDate: "2026-03-15",
        startTime: "09:00", endTime: "10:30",
        teacherId: "t1", classroomId: "r1", classId: "c1",
        excludeId: "s1",
      }, existingSchedules);
      expect(conflicts).toHaveLength(0);
    });

    it("无教师/教室时不检测对应维度", () => {
      const conflicts = detectConflictsPure({
        scheduleDate: "2026-03-15",
        startTime: "09:00", endTime: "10:30",
        classId: "c_new", // 新班级，无教师无教室
      }, existingSchedules);
      expect(conflicts).toHaveLength(0);
    });
  });
});
