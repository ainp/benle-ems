import { z } from "zod";
import { paginationSchema } from "./common";

/** 续费阶梯子项（仅 type=3 续费阶梯使用） */
export const discountPolicyTierSchema = z.object({
  priceTier: z.number().int().min(1).max(2),
  minHours: z.number().int().min(0),
  maxHours: z.number().int().min(1).nullable().optional(),
  value: z.number().int().min(1, "阶梯减免金额必须 ≥ 1 分"),
});

/** 优惠政策基础字段（不含 refine，便于派生 partial） */
const discountPolicyBaseSchema = z.object({
  name: z.string().min(1, "请输入政策名称").max(100),
  /** 1=固定减免 2=特殊定价 3=续费阶梯（按本单课时数分档） */
  type: z.number().int().min(1).max(3),
  /** 标准档金额（type=1 减免金额 / type=2 单季价格 / type=3 不使用此字段，实际值在 tiers 子表） */
  value: z.number().int().min(0),
  /** 优惠档金额（null=该政策在优惠档校区不可用；type=3 时不使用此字段） */
  valueB: z.number().int().min(0).nullable().optional(),
  scope: z.number().int().default(1), // 1=仅年报（type=1 时按 sku.isAnnualPlan 判断；type=2/3 不受 scope 限制）
  applyTo: z.enum(["tuition", "textbook", "all"]).default("tuition"),
  /** 业务类型：决定该政策只在 招新 / 续费 订单可见 */
  businessType: z.enum(["new", "renew"]).default("new"),
  needApproval: z.boolean().default(true),
  approverType: z.number().int().min(1).max(2).default(1), // 1=campus_admin 2=designated
  approverUserId: z.string().optional(),
  description: z.string().optional(),
  sort: z.number().int().default(0),
  status: z.number().int().min(0).max(1).default(1),
  /** 续费阶梯（仅 type=3 时需要至少 1 行；其它 type 忽略） */
  tiers: z.array(discountPolicyTierSchema).default([]),
});

/** 创建优惠政策（含审批人 + tiers 完整性校验） */
export const discountPolicySchema = discountPolicyBaseSchema
  .refine(
    (d) => !d.needApproval || d.approverType !== 2 || (d.approverUserId && d.approverUserId.length > 0),
    { message: "指定审批人时必须填写审批人", path: ["approverUserId"] },
  )
  .refine(
    (d) => d.type !== 3 || d.tiers.length >= 1,
    { message: "续费阶梯政策必须至少配置 1 行阶梯", path: ["tiers"] },
  )
  .refine(
    (d) => {
      if (d.type !== 3) return true;
      const map = new Map<string, true>();
      for (const t of d.tiers) {
        const key = `${t.priceTier}-${t.minHours}`;
        if (map.has(key)) return false;
        map.set(key, true);
        if (t.maxHours != null && t.maxHours < t.minHours) return false;
      }
      return true;
    },
    { message: "阶梯配置异常：同档同下限重复或 maxHours < minHours", path: ["tiers"] },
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
export type DiscountPolicyTierInput = z.infer<typeof discountPolicyTierSchema>;
