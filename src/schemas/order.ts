import { z } from "zod";
import { paginationSchema } from "./common";

/** 订单项输入 */
export const orderItemInputSchema = z.object({
  skuId: z.string().min(1, "请选择课时规格"),
  quantity: z.number().int().min(1).default(1),
});

/** 创建订单 */
export const createOrderSchema = z.object({
  studentId: z.string().min(1, "请选择学生"),
  campusId: z.string().min(1, "请选择校区"),
  leadId: z.string().optional(),
  sellerId: z.string().optional(),
  items: z.array(orderItemInputSchema).min(1, "至少添加一个课程"),
  // 优惠
  combinationId: z.string().optional(),
  couponIds: z.array(z.string()).optional(),
  promotionCode: z.string().optional(),
  adjustPrice: z.number().int().default(0), // 调价（分，负数减价）
  walletDeduct: z.number().int().min(0).default(0), // 钱包抵扣（分）
  remark: z.string().optional(),
});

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
  keyword: z.string().optional(), // 订单号/学生名
  startDate: z.string().optional(),
  endDate: z.string().optional(),
  sellerId: z.string().optional(), // sales 角色行级过滤
});

/** 价格计算请求（预览，不创建订单） */
export const priceCalcSchema = z.object({
  items: z.array(orderItemInputSchema).min(1),
  studentId: z.string().min(1),
  campusId: z.string().min(1),
  combinationId: z.string().optional(),
  couponIds: z.array(z.string()).optional(),
  promotionCode: z.string().optional(),
  adjustPrice: z.number().int().default(0),
  walletDeduct: z.number().int().min(0).default(0),
});

export type CreateOrderInput = z.infer<typeof createOrderSchema>;
export type UpdateOrderInput = z.infer<typeof updateOrderSchema>;
export type OrderQueryInput = z.infer<typeof orderQuerySchema>;
export type PriceCalcInput = z.infer<typeof priceCalcSchema>;
