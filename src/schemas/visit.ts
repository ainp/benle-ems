import { z } from "zod";

/** 创建到访记录 */
export const createVisitSchema = z.object({
  studentId: z.string().min(1, "请选择学生"),
  leadId: z.string().optional(),
  campusId: z.string().min(1, "请选择校区"),
  visitedTime: z.string().min(1, "请选择到访时间"),
  startTime: z.string().optional(), // 体验课开始
  endTime: z.string().optional(),   // 体验课结束
  validTurn: z.boolean().default(false),

  // 问卷
  questionnaire: z
    .object({
      source: z.string().optional(),
      phonics: z.string().optional(),
      purpose: z.array(z.string()).optional(),
      freeTime: z.array(z.string()).optional(),
      experience: z.boolean().optional(),
    })
    .optional(),

  parentName: z.string().max(100).optional(),
  parentRelation: z.string().max(50).optional(),
  parentProfession: z.string().max(100).optional(),
  remark: z.string().max(2000).optional(),
});

export type CreateVisitInput = z.infer<typeof createVisitSchema>;
