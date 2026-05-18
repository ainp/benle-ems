import { z } from "zod";
import { paginationSchema } from "./common";

/** 优惠政策基础字段（不含 refine，便于派生 partial） */
const discountPolicyBaseSchema = z.object({
  name: z.string().min(1, "请输入政策名称").max(100),
  /** 1=固定减免 2=特殊定价 3=续费优惠（与 type=1 等价的单值减免，按 scope=2 过滤续费 SKU） */
  type: z.number().int().min(1).max(3),
  /** 标准档金额（type=1/3 减免金额 / type=2 单季价格） */
  value: z.number().int().min(0),
  /** 优惠档金额（null=该政策在优惠档校区不可用） */
  valueB: z.number().int().min(0).nullable().optional(),
  /** 1=仅招新优惠 SKU（按 sku.isAnnualPlan 判定）；2=仅续费优惠 SKU（按 sku.renewalDiscountPolicyId === policy.id 精确匹配）；type=2 不受 scope 限制 */
  scope: z.number().int().min(1).max(2).default(1),
  applyTo: z.enum(["tuition", "textbook", "all"]).default("tuition"),
  /** 业务类型：决定该政策只在 招新 / 续费 订单可见 */
  businessType: z.enum(["new", "renew"]).default("new"),
  needApproval: z.boolean().default(true),
  approverType: z.number().int().min(1).max(2).default(1), // 1=campus_admin 2=designated
  approverUserId: z.string().optional(),
  description: z.string().optional(),
  sort: z.number().int().default(0),
  status: z.number().int().min(0).max(1).default(1),
});

/** 创建优惠政策（含审批人校验） */
export const discountPolicySchema = discountPolicyBaseSchema.refine(
  (d) => !d.needApproval || d.approverType !== 2 || (d.approverUserId && d.approverUserId.length > 0),
  { message: "指定审批人时必须填写审批人", path: ["approverUserId"] },
);

/** 更新优惠政策（部分字段） */
export const updateDiscountPolicySchema = discountPolicyBaseSchema.partial();

/** 查询优惠政策 */
export const discountPolicyQuerySchema = paginationSchema.extend({
  status: z.coerce.number().int().optional(),
  businessType: z.enum(["new", "renew"]).optional(),
});

export type CreateDiscountPolicyInput = z.infer<typeof discountPolicySchema>;
export type UpdateDiscountPolicyInput = z.infer<typeof updateDiscountPolicySchema>;
