import { z } from "zod";
import { paginationSchema } from "./common";

// ========== 支付 ==========

export const paymentQuerySchema = paginationSchema.extend({
  orderId: z.string().optional(),
  status: z.coerce.number().int().optional(),
  startDate: z.string().optional(),
  endDate: z.string().optional(),
  campusId: z.string().optional(),
});

// ========== 退款 ==========

export const createRefundSchema = z.object({
  paymentId: z.string().min(1, "请选择支付单"),
  refundPrice: z.number().int().min(1, "退款金额至少1分"),
  reason: z.string().max(500).optional(),
});

export const refundQuerySchema = paginationSchema.extend({
  paymentId: z.string().optional(),
  status: z.coerce.number().int().optional(),
  campusId: z.string().optional(),
});

// ========== 支付应用 ==========

export const createPaymentAppSchema = z.object({
  name: z.string().min(1, "请输入应用名称").max(200),
  status: z.number().int().default(0),
  orderNotifyUrl: z.string().optional(),
  refundNotifyUrl: z.string().optional(),
  channelCodes: z.array(z.string()).optional(),
  remark: z.string().optional(),
});

export const campusPaymentAppSchema = z.object({
  campusId: z.string().min(1),
  appId: z.string().min(1),
  config: z.record(z.unknown()).optional(),
});

// ========== 监管核对 ==========

export const supervisePayQuerySchema = paginationSchema.extend({
  campusId: z.string().optional(),
  checkStatus: z.coerce.number().int().optional(),
  startDate: z.string().optional(),
  endDate: z.string().optional(),
});

export const reviewSuperviseSchema = z.object({
  checkStatus: z.number().int().min(2).max(3), // 2=通过 3=异常
  checkComments: z.string().optional(),
  checker: z.string().optional(),
});

// ========== 对账 ==========

export const reconciliationQuerySchema = paginationSchema.extend({
  channel: z.string().optional(),
  startDate: z.string().optional(),
  endDate: z.string().optional(),
});

export type PaymentQueryInput = z.infer<typeof paymentQuerySchema>;
export type CreateRefundInput = z.infer<typeof createRefundSchema>;
export type RefundQueryInput = z.infer<typeof refundQuerySchema>;
export type CreatePaymentAppInput = z.infer<typeof createPaymentAppSchema>;
export type SupervisePayQueryInput = z.infer<typeof supervisePayQuerySchema>;
export type ReviewSuperviseInput = z.infer<typeof reviewSuperviseSchema>;
export type ReconciliationQueryInput = z.infer<typeof reconciliationQuerySchema>;
