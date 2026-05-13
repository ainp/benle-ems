import { z } from "zod";
import { paginationSchema } from "./common";

/** 优惠政策基础字段（不含 refine，便于派生 partial） */
const discountPolicyBaseSchema = z.object({
  name: z.string().min(1, "请输入政策名称").max(100),
  type: z.number().int().min(1).max(2), // 1=固定减免 2=特殊定价
  value: z.number().int().min(0), // 金额（分）
  scope: z.number().int().default(1), // 1=仅年报
  applyTo: z.enum(["tuition", "textbook", "all"]).default("tuition"), // 作用对象：tuition=学费 textbook=教材 all=学费+教材都减
  needApproval: z.boolean().default(true), // 是否需要审批
  approverType: z.number().int().min(1).max(2).default(1), // 1=campus_admin 2=designated
  approverUserId: z.string().optional(), // approverType=2 时必填
  description: z.string().optional(),
  sort: z.number().int().default(0),
  status: z.number().int().min(0).max(1).default(1),
});

/** 创建优惠政策（含审批人校验：需审批 + 指定审批人时必须填写） */
export const discountPolicySchema = discountPolicyBaseSchema.refine(
  (d) => !d.needApproval || d.approverType !== 2 || (d.approverUserId && d.approverUserId.length > 0),
  { message: "指定审批人时必须填写审批人", path: ["approverUserId"] }
);

/** 更新优惠政策（部分字段） */
export const updateDiscountPolicySchema = discountPolicyBaseSchema.partial();

/** 查询优惠政策 */
export const discountPolicyQuerySchema = paginationSchema.extend({
  status: z.coerce.number().int().optional(),
});

export type CreateDiscountPolicyInput = z.infer<typeof discountPolicySchema>;
export type UpdateDiscountPolicyInput = z.infer<typeof updateDiscountPolicySchema>;
