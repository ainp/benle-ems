import { z } from "zod";
import { paginationSchema } from "./common";
import { CANCEL_REASONS, type CancelReasonCode } from "@/lib/order-cancel-reasons";

/** 订单项-期 输入（Phase 3 + P5 双 SKU）*/
const seasonEnum = z.enum(["spring", "summer", "autumn", "winter"]);
export const orderItemPeriodInputSchema = z.object({
  seqNo: z.number().int().min(1),
  /** rolling SKU 时为 null */
  season: seasonEnum.nullable().optional(),
  /** rolling SKU 时为 null */
  seasonYear: z.number().int().min(2000).max(2100).nullable().optional(),
  classId: z.string().nullable().optional(),
});

/** 课程订单项 */
export const orderItemInputSchema = z.object({
  skuId: z.string().min(1, "请选择课时规格"),
  quantity: z.number().int().min(1).default(1),
  /** 期数组：下单时必须与 SKU.periodTemplates 数量一致（长度 = quantity × templates.length） */
  periods: z.array(orderItemPeriodInputSchema).default([]),
});

/** 商品订单项 */
export const goodsItemInputSchema = z.object({
  goodsId: z.string().min(1, "请选择商品"),
  quantity: z.number().int().min(1).default(1),
});

/** 创建订单 */
export const createOrderSchema = z.object({
  studentId: z.string().min(1, "请选择学生"),
  campusId: z.string().min(1, "请选择校区"),
  leadId: z.string().optional(),
  sellerId: z.string().optional(),
  items: z.array(orderItemInputSchema).default([]),
  goodsItems: z.array(goodsItemInputSchema).default([]),
  // 业务类型（招新/续费）。可省略——省略时 service 层调 isRenewEligible 自动判定
  businessType: z.enum(["new", "renew"]).optional(),
  /** 销售/运营手动覆盖业务类型时的原因（≥10 字）。仅当与自动判定结果不同 → 视为 override */
  businessTypeOverrideReason: z.string().min(10, "覆盖业务类型必须填写原因 ≥10 字").optional(),
  // 优惠（新版：优惠政策）
  discountPolicyIds: z.array(z.string()).default([]), // 选中的优惠政策 ID
  discountPolicyAmounts: z.record(z.string(), z.number().int().min(1)).default({}), // 自定义金额（分）：policyId → amount
  // 旧版优惠（兼容历史订单，新订单不再使用）
  combinationId: z.string().optional(),
  couponIds: z.array(z.string()).optional(),
  promotionCode: z.string().optional(),
  adjustPrice: z.number().int().default(0), // 调价（分，负数减价）
  depositIds: z.array(z.string()).default([]), // 要抵扣的定金 ID 列表
  /** Phase 6：若此订单为"升档补差订单"，关联 pending PeriodTransfer ID */
  transferIds: z.array(z.string()).default([]),
  remark: z.string().optional(),
}).refine(
  (d) => d.items.length > 0 || d.goodsItems.length > 0,
  { message: "至少添加一个课程或商品" }
);

/** 更新订单（仅允许部分字段） */
export const updateOrderSchema = z.object({
  status: z.number().int().optional(),
  remark: z.string().optional(),
  sellerId: z.string().optional(),
  achievementStatus: z.string().optional(),
});

/** 订单查询 */
export const orderQuerySchema = paginationSchema.extend({
  campusId: z.string().optional(),
  studentId: z.string().optional(),
  status: z.coerce.number().int().optional(),
  approvalStatus: z.coerce.number().int().optional(),
  keyword: z.string().optional(), // 订单号/学生名
  startDate: z.string().optional(),
  endDate: z.string().optional(),
  sellerId: z.string().optional(), // sales 角色行级过滤
});

/** 价格计算请求（预览，不创建订单） */
export const priceCalcSchema = z.object({
  items: z.array(orderItemInputSchema).default([]),
  goodsItems: z.array(goodsItemInputSchema).default([]),
  studentId: z.string().min(1),
  campusId: z.string().min(1),
  /** 业务类型：决定政策可见性范围（招新/续费政策互斥）。省略时默认按 'new' 算（前端通常 + GET renew-eligibility 决定后再传） */
  businessType: z.enum(["new", "renew"]).optional(),
  discountPolicyIds: z.array(z.string()).default([]),
  discountPolicyAmounts: z.record(z.string(), z.number().int().min(1)).default({}), // 自定义金额（分）
  combinationId: z.string().optional(),
  couponIds: z.array(z.string()).optional(),
  promotionCode: z.string().optional(),
  adjustPrice: z.number().int().default(0),
  depositIds: z.array(z.string()).default([]),
}).refine(
  (d) => d.items.length > 0 || d.goodsItems.length > 0,
  { message: "至少添加一个课程或商品" }
);

/** 审批拒绝后重新提交（仅允许修改优惠政策和备注） */
export const resubmitOrderSchema = z.object({
  discountPolicyIds: z.array(z.string()).default([]),
  discountPolicyAmounts: z.record(z.string(), z.number().int().min(1)).default({}),
  remark: z.string().optional(),
});

/** 取消订单（前端可写入的原因码，系统码 payment_timeout/approval_rejected 不在此列） */
const userFacingCancelReasonCodes = [
  "customer_request", "course_mismatch", "price_objection",
  "duplicate", "operational_void", "other",
] as const satisfies readonly CancelReasonCode[];

export const cancelOrderSchema = z.object({
  reasonCode: z.enum(userFacingCancelReasonCodes),
  reason: z.string().max(500),
  confirmText: z.literal("CANCEL", { message: '请输入"CANCEL"以确认' }),
}).superRefine((v, ctx) => {
  const min = CANCEL_REASONS[v.reasonCode].minReasonLength;
  if (v.reason.trim().length < min) {
    ctx.addIssue({
      code: "custom",
      path: ["reason"],
      message: `请填写取消原因（至少 ${min} 字）`,
    });
  }
});

export type CreateOrderInput = z.infer<typeof createOrderSchema>;
export type UpdateOrderInput = z.infer<typeof updateOrderSchema>;
export type OrderQueryInput = z.infer<typeof orderQuerySchema>;
export type PriceCalcInput = z.infer<typeof priceCalcSchema>;
export type ResubmitOrderInput = z.infer<typeof resubmitOrderSchema>;
export type CancelOrderInput = z.infer<typeof cancelOrderSchema>;
