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
  // 双账户模型(现行体系)班级：regular=正规课 holiday=假期课
  // 命中现行品类的课程必填；历史课程为 null（service 层强制校验）
  accountType: z.enum(["regular", "holiday"]).nullable().optional(),
  // 旧课程体系（seasonal）班级专用：归属季节 + 学年
  // rolling 课程必须为 null；seasonal 课程必填（service 层 + UI 层双重校验）
  season: z.enum(["spring", "summer", "autumn", "winter"]).nullable().optional(),
  seasonYear: z.number().int().min(2000).max(2100).nullable().optional(),
  level: z.string().max(50).optional(),
  subCategory: z.string().max(50).optional(),
  deduct: z.number().int().min(0).default(2),
  teacherDeduct: z.number().int().min(1).max(2).default(1),
  totalPeriod: z.number().int().min(0).default(0),
  benefit: z.number().optional(),
  maxStudent: z.number().int().min(0).default(0),
  startTime: z.string().optional(), // ISO 日期字符串
  endTime: z.string().optional(),
  // 教师
  teacherIds: z.array(z.object({
    userId: z.string().min(1),
    type: z.number().int().min(1).max(2).default(1), // 1=主讲 2=助教
  })).optional(),
});

export const updateClassSchema = createClassSchema.partial().omit({ campusId: true });

export const enrollStudentsSchema = z.object({
  studentIds: z.array(z.string().min(1)).min(1, "请至少选择一名学生"),
});

export const classQuerySchema = paginationSchema.extend({
  campusId: z.string().optional(),
  courseId: z.string().optional(),
  status: z.coerce.number().int().optional(),
  keyword: z.string().optional(),
  teacherUserId: z.string().optional(), // teacher 角色行级过滤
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
  schedule: z.array(z.object({
    weekday: z.number().int().min(1).max(7),
    startTime: z.string().regex(/^\d{2}:\d{2}$/, "格式 HH:mm"),
    endTime: z.string().regex(/^\d{2}:\d{2}$/, "格式 HH:mm"),
  })).min(1, "请至少选择一个上课日"),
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

// ========== 补课 ==========

export const createRemedialSchema = z.object({
  attendanceId: z.string().min(1, "请关联考勤记录"),
  studentId: z.string().min(1),
  remedialType: z.number().int().min(1).max(2), // 1=插班补课 2=单独补课
  scheduleId: z.string().optional(), // 插班时必填
  remedialDate: z.string().optional(), // 单独时必填 YYYY-MM-DD
  startTime: z.string().regex(/^\d{2}:\d{2}$/, "格式 HH:mm").optional(),
  endTime: z.string().regex(/^\d{2}:\d{2}$/, "格式 HH:mm").optional(),
  classroomId: z.string().optional(),
  remark: z.string().optional(),
});

export const updateRemedialSchema = z.object({
  remedialType: z.number().int().min(1).max(2).optional(),
  scheduleId: z.string().optional(),
  remedialDate: z.string().optional(),
  startTime: z.string().regex(/^\d{2}:\d{2}$/, "格式 HH:mm").optional(),
  endTime: z.string().regex(/^\d{2}:\d{2}$/, "格式 HH:mm").optional(),
  classroomId: z.string().optional(),
  remark: z.string().optional(),
});

export const remedialQuerySchema = paginationSchema.extend({
  campusId: z.string().optional(),
  classId: z.string().optional(),
  scheduleId: z.string().optional(),
  studentId: z.string().optional(),
  status: z.coerce.number().int().optional(),
  keyword: z.string().optional(),
  remedialType: z.coerce.number().int().optional(),
});

/** 待安排补课查询（请假/缺课 且未安排活跃补课） */
/**
 * 「待安排补课」默认时间窗（天）— 列表默认筛选与各处 count 徽标统一口径。
 * 消费端：pending-tab 列表默认值 / sidebar 徽标 / 补课管理 tab 徽标 / 首页 TodoCard。
 * 迁移数据存量考勤 30 万+，不带时间窗的全量计数对用户无意义（永远 99+）。
 */
export const PENDING_REMEDIAL_DEFAULT_RECENT_DAYS = 30;

export const pendingRemedialQuerySchema = paginationSchema.extend({
  campusId: z.string().optional(),
  classId: z.string().optional(),
  keyword: z.string().optional(),
  /** 最近 N 天，不传=全部 */
  recentDays: z.coerce.number().int().positive().optional(),
  /** countOnly=1 → 只返回总数（用于侧边栏徽标） */
  countOnly: z.coerce.boolean().optional(),
});

export const batchCreateRemedialSchema = z.object({
  /** 被安排补课的考勤 ID 列表 */
  attendanceIds: z.array(z.string().min(1)).min(1, "请至少选择一条考勤"),
  /** 目标插班排课 ID */
  scheduleId: z.string().min(1, "请选择目标插班排课"),
  remark: z.string().optional(),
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
export type BatchScheduleInput = z.infer<typeof batchScheduleSchema>;
export type CreateRemedialInput = z.infer<typeof createRemedialSchema>;
export type UpdateRemedialInput = z.infer<typeof updateRemedialSchema>;
export type RemedialQueryInput = z.infer<typeof remedialQuerySchema>;
export type PendingRemedialQueryInput = z.infer<typeof pendingRemedialQuerySchema>;
export type BatchCreateRemedialInput = z.infer<typeof batchCreateRemedialSchema>;
