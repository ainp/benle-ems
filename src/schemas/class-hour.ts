import { z } from "zod";
import { paginationSchema } from "./common";

/** 课时查询 */
export const classHourQuerySchema = paginationSchema.extend({
  campusId: z.string().optional(),
  studentId: z.string().optional(),
  courseId: z.string().optional(),
  deprecated: z.coerce.boolean().optional(),
  /** 数据权限：sales 只看自己名下学生的课时 */
  salesUserId: z.string().optional(),
  /** 数据权限：teacher 只看自己任教班级学生的课时 */
  teacherUserId: z.string().optional(),
});

/** 课时调整申请 */
export const createAdjustSchema = z.object({
  studentId: z.string().min(1, "请选择学生"),
  classHourId: z.string().min(1, "请选择课时记录"),
  campusId: z.string().min(1, "请选择校区"),
  adjustType: z.enum(["ADD", "DEDUCT", "TRANSFER_OUT", "TRANSFER_IN"]),
  operatePeriod: z.number().int().min(1, "操作课时数至少为1"),
  operateTuition: z.number().int().min(0).default(0), // 分
  remark: z.string().optional(),
  // 转课用
  targetClassHourId: z.string().optional(), // 转入目标
});

/** 审核调整 */
export const reviewAdjustSchema = z.object({
  status: z.number().int().min(2).max(3), // 2=通过 3=拒绝
  checkComment: z.string().optional(),
});

/** Ledger 查询 */
export const ledgerQuerySchema = paginationSchema.extend({
  classHourId: z.string().min(1, "请选择课时记录"),
});

export type ClassHourQueryInput = z.infer<typeof classHourQuerySchema>;
export type CreateAdjustInput = z.infer<typeof createAdjustSchema>;
export type ReviewAdjustInput = z.infer<typeof reviewAdjustSchema>;
export type LedgerQueryInput = z.infer<typeof ledgerQuerySchema>;
