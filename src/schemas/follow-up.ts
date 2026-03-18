import { z } from "zod";

/** 创建沟通记录 */
export const createFollowUpSchema = z.object({
  studentId: z.string().min(1, "请选择学生"),
  leadId: z.string().optional(),
  campusId: z.string().min(1, "请选择校区"),
  contactType: z.number().int().min(1).max(4).default(1), // 1=电话 2=微信 3=到访 4=面谈
  intention: z.number().int().min(1).max(5).optional(),
  followUpProgress: z.number().int().optional(),
  detail: z.string().max(5000).optional(),
  result: z.string().max(500).optional(),
  followTime: z.string().optional(), // ISO datetime
  booked: z.boolean().default(false),
  noticeTime: z.string().optional(),
  remark: z.string().max(2000).optional(),
});

export type CreateFollowUpInput = z.infer<typeof createFollowUpSchema>;
