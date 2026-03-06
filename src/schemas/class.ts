import { z } from "zod";
import { paginationSchema } from "./common";

// ========== 教室 ==========

export const createClassroomSchema = z.object({
  name: z.string().min(1, "请输入教室名称").max(100),
  campusId: z.string().min(1, "请选择校区"),
  maxStudent: z.number().int().min(0).default(0),
  maxStudentChild: z.number().int().min(0).default(0),
  maxOccupancy: z.number().int().min(0).default(0),
  type: z.number().int().optional(),
  alias: z.string().max(100).optional(),
  sort: z.number().int().default(0),
});

export const updateClassroomSchema = createClassroomSchema.partial().omit({ campusId: true });

export const classroomQuerySchema = paginationSchema.extend({
  campusId: z.string().optional(),
});

// ========== 班级 ==========

export const createClassSchema = z.object({
  name: z.string().min(1, "请输入班级名称").max(200),
  campusId: z.string().min(1, "请选择校区"),
  courseId: z.string().optional(),
  categoryId: z.string().optional(),
  classroomId: z.string().optional(),
  seasonTag: z.string().max(50).optional(),
  level: z.string().max(50).optional(),
  subCategory: z.string().max(50).optional(),
  deduct: z.number().int().min(0).default(1),
  benefit: z.number().optional(),
  maxStudent: z.number().int().min(0).default(0),
  // 教师
  teacherIds: z.array(z.object({
    userId: z.string().min(1),
    type: z.number().int().min(1).max(2).default(1), // 1=主讲 2=助教
  })).optional(),
});

export const updateClassSchema = createClassSchema.partial().omit({ campusId: true });

export const classQuerySchema = paginationSchema.extend({
  campusId: z.string().optional(),
  courseId: z.string().optional(),
  status: z.coerce.number().int().optional(),
  keyword: z.string().optional(),
  teacherUserId: z.string().optional(), // teacher 角色行级过滤
});

// ========== 排课模板 ==========

export const createTemplateSchema = z.object({
  classId: z.string().min(1, "请选择班级"),
  dayOfWeek: z.number().int().min(1).max(7),
  startTime: z.string().regex(/^\d{2}:\d{2}$/, "格式 HH:mm"),
  endTime: z.string().regex(/^\d{2}:\d{2}$/, "格式 HH:mm"),
  intervalTimes: z.number().int().min(1).default(1),
  teacherId: z.string().optional(),
  assistantId: z.string().optional(),
  classroomId: z.string().optional(),
  courseId: z.string().optional(),
  remark: z.string().optional(),
});

// ========== 排课 ==========

export const createScheduleSchema = z.object({
  classId: z.string().min(1, "请选择班级"),
  campusId: z.string().min(1, "请选择校区"),
  scheduleDate: z.string().min(1, "请选择日期"), // YYYY-MM-DD
  startTime: z.string().regex(/^\d{2}:\d{2}$/, "格式 HH:mm"),
  endTime: z.string().regex(/^\d{2}:\d{2}$/, "格式 HH:mm"),
  teacherId: z.string().optional(),
  assistantId: z.string().optional(),
  classroomId: z.string().optional(),
  deduct: z.number().int().min(0).default(1),
  remark: z.string().optional(),
});

export const batchScheduleSchema = z.object({
  classId: z.string().min(1),
  campusId: z.string().min(1),
  templateId: z.string().min(1),
  startDate: z.string().min(1), // YYYY-MM-DD
  endDate: z.string().min(1),
});

export const scheduleQuerySchema = paginationSchema.extend({
  campusId: z.string().optional(),
  classId: z.string().optional(),
  teacherId: z.string().optional(),
  startDate: z.string().optional(),
  endDate: z.string().optional(),
  status: z.coerce.number().int().optional(),
});

// ========== 考勤 ==========

export const createAttendanceSchema = z.object({
  scheduleId: z.string().min(1),
  studentId: z.string().min(1),
  status: z.number().int().min(1).max(4), // 1=到课 2=迟到 3=请假 4=缺课
  deduct: z.number().int().min(0).default(0),
  remark: z.string().optional(),
});

export const batchAttendanceSchema = z.object({
  scheduleId: z.string().min(1),
  records: z.array(z.object({
    studentId: z.string().min(1),
    status: z.number().int().min(1).max(4),
    deduct: z.number().int().min(0).default(0),
    remark: z.string().optional(),
  })).min(1),
});

// ========== 作业 ==========

export const createHomeworkSchema = z.object({
  classId: z.string().min(1, "请选择班级"),
  scheduleId: z.string().optional(),
  title: z.string().min(1, "请输入作业标题").max(200),
  content: z.string().optional(),
  expiryDate: z.string().optional(),
  studentIds: z.array(z.string()).optional(), // 指定学生
});

export type CreateClassroomInput = z.infer<typeof createClassroomSchema>;
export type UpdateClassroomInput = z.infer<typeof updateClassroomSchema>;
export type CreateClassInput = z.infer<typeof createClassSchema>;
export type UpdateClassInput = z.infer<typeof updateClassSchema>;
export type ClassQueryInput = z.infer<typeof classQuerySchema>;
export type CreateScheduleInput = z.infer<typeof createScheduleSchema>;
export type ScheduleQueryInput = z.infer<typeof scheduleQuerySchema>;
export type CreateAttendanceInput = z.infer<typeof createAttendanceSchema>;
export type BatchAttendanceInput = z.infer<typeof batchAttendanceSchema>;
export type CreateHomeworkInput = z.infer<typeof createHomeworkSchema>;
