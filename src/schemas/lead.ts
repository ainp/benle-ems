import { z } from "zod";

/** 创建线索 */
export const createLeadSchema = z.object({
  campusId: z.string().min(1, "请选择校区"),

  // 学生基础信息
  studentName: z.string().min(1, "请输入学生姓名").max(100),
  studentMobile: z
    .string()
    .min(1, "请输入联系电话")
    .regex(/^1[3-9]\d{9}$/, "请输入正确的手机号"),
  studentGender: z.number().int().min(1).max(2).optional(),
  studentBirthday: z.string().optional(), // ISO date string

  // 渠道
  channel: z.string().optional(),
  channelDetail: z.string().optional(),

  // 负责人（必填）
  salesUserId: z.string().min(1, "请选择课程顾问"),
  telemarketingUserId: z.string().optional(),
  marketerUserId: z.string().optional(),

  remark: z.string().max(2000).optional(),
});

/** 更新线索 */
export const updateLeadSchema = createLeadSchema.partial().extend({
  // 编辑时联系电话仍为必填
  studentMobile: z
    .string()
    .min(1, "请输入联系电话")
    .regex(/^1[3-9]\d{9}$/, "请输入正确的手机号"),
  followUpProgress: z.number().int().optional(),
  intention: z.number().int().min(0).max(5).optional(),
  achievementStatus: z.string().optional(),
});

/** 线索列表查询 */
export const leadQuerySchema = z.object({
  campusId: z.string().min(1, "请选择校区"),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  keyword: z.string().optional(), // 搜索关键词（姓名/手机号）
  followUpProgress: z.coerce.number().int().optional(),
  salesUserId: z.string().optional(),
  channel: z.string().optional(),
});

export type CreateLeadInput = z.infer<typeof createLeadSchema>;
export type UpdateLeadInput = z.infer<typeof updateLeadSchema>;
export type LeadQueryInput = z.infer<typeof leadQuerySchema>;
