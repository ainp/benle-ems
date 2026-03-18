import { z } from "zod";

/** 收取定金 */
export const createDepositSchema = z.object({
  studentId: z.string().min(1, "请选择学生"),
  campusId: z.string().min(1, "请选择校区"),
  amount: z.number().int().min(1, "金额必须大于 0"), // 分
  remark: z.string().max(500).optional(),
});

/** 退还定金 */
export const refundDepositSchema = z.object({
  id: z.string().min(1),
});

export type CreateDepositInput = z.infer<typeof createDepositSchema>;
