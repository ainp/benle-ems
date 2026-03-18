import { z } from "zod";

/** 通用分页参数 */
export const paginationSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

/** 通用 ID 参数 */
export const idSchema = z.object({
  id: z.string().min(1, "ID 不能为空"),
});

/** 校区过滤（必填） */
export const campusScopeSchema = z.object({
  campusId: z.string().min(1, "请选择校区"),
});

/** 金额字段（分，非负整数） */
export const moneySchema = z.number().int().min(0, "金额不能为负数");

/** 手机号校验 */
export const mobileSchema = z
  .string()
  .regex(/^1[3-9]\d{9}$/, "请输入正确的手机号")
  .optional()
  .or(z.literal(""));
