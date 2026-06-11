import { z } from "zod";
import { paginationSchema } from "./common";

// ========== 支付 ==========

export const paymentQuerySchema = paginationSchema.extend({
  orderId: z.string().optional(),
  bizType: z.enum(["order", "deposit"]).optional(),
  status: z.coerce.number().int().optional(),
  payMethod: z.string().optional(),
  subChannel: z.string().optional(),
  reviewStatus: z.coerce.number().int().optional(),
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

// 按课时退款：根据学生+课程+课时数 FIFO 计算退款金额
export const classHourRefundCalcSchema = z.object({
  studentId: z.string().min(1, "请选择学生"),
  courseId: z.string().min(1, "请选择课程"),
  refundPeriods: z.number().int().min(1, "退课课时至少1节"),
});

export const classHourRefundExecuteSchema = z.object({
  studentId: z.string().min(1),
  courseId: z.string().min(1),
  refundPeriods: z.number().int().min(1),
  paymentId: z.string().optional(),  // 可选：关联具体支付单
  reason: z.string().max(500).optional(),
});

// 谈判金额公共字段（按期退 + 整单退共用）
//   actual ≠ theoretical 时 differenceReason 必填 ≥10 字（后端校验）
//   actual > theoretical 时 confirmText 必须 = "OVER" + 仅 super_admin/campus_admin 可提交
const negotiableRefundFields = {
  actualAmount: z.number().int().min(0, "退款金额必须 ≥ 0"),
  differenceReason: z.string().max(500).optional(),
  comment: z.string().max(500).optional(),
  confirmText: z.string().optional(),
};

// 按期退费（Phase 4 批次 3 + Phase 7 拆期支持谈判金额）
export const periodRefundRequestSchema = z.object({
  orderItemId: z.string().min(1),
  seqNos: z.array(z.number().int().min(1)).min(1, "至少选择 1 期"),
  ...negotiableRefundFields,
  reason: z.string().max(500).optional(), // 旧字段向下兼容（迁移期保留）
});

// 整单退费（Phase 4 — 多期 SKU 一键退）
export const createOrderRefundSchema = z.object({
  orderId: z.string().min(1, "请选择订单"),
  ...negotiableRefundFields,
});

export type CreateOrderRefundInput = z.infer<typeof createOrderRefundSchema>;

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

// ========== 线下支付 ==========

export const offlinePaymentSchema = z.object({
  orderId: z.string().min(1, "请选择订单"),
  subChannel: z.enum(["emergency_qr", "pos", "yue_prepay", "national_supervise"]),
  proofImages: z.array(z.string().min(1)).min(1, "请上传至少1张凭证").max(10, "最多上传10张凭证"),
  proofRemark: z.string().max(500).optional(),
  channelOrderNo: z.string().max(100).optional(),
});

export const offlineDepositPaymentSchema = z.object({
  depositId: z.string().min(1, "请选择定金"),
  subChannel: z.enum(["emergency_qr", "pos", "yue_prepay", "national_supervise"]),
  proofImages: z.array(z.string().min(1)).min(1, "请上传至少1张凭证").max(10, "最多上传10张凭证"),
  proofRemark: z.string().max(500).optional(),
  channelOrderNo: z.string().max(100).optional(),
});

export const reviewPaymentSchema = z.object({
  reviewStatus: z.number().int().min(2).max(3), // 2=通过 3=拒绝
  reviewComment: z.string().max(500).optional(),
});

// ========== 校区应急码 ==========

export const campusQrCodeSchema = z.object({
  campusId: z.string().min(1, "请选择校区"),
  name: z.string().min(1, "请输入名称").max(100),
  imageUrl: z.string().min(1, "请上传二维码图片"),
  sortOrder: z.number().int().default(0),
  isActive: z.boolean().default(true),
});

export type PaymentQueryInput = z.infer<typeof paymentQuerySchema>;
export type OfflinePaymentInput = z.infer<typeof offlinePaymentSchema>;
export type OfflineDepositPaymentInput = z.infer<typeof offlineDepositPaymentSchema>;
export type ReviewPaymentInput = z.infer<typeof reviewPaymentSchema>;
export type CampusQrCodeInput = z.infer<typeof campusQrCodeSchema>;

// ========== 收款账户（多商户 P1） ==========
export const createMerchantAccountSchema = z.object({
  campusId: z.string().min(1, "请选择校区"),
  channel: z.enum(["wechat", "alipay"]),
  name: z.string().min(1, "请输入名称").max(200),
  credentialRef: z.string().max(100).optional(), // 校区拼音 ref（sops env 前缀），不录私钥明文
  status: z.coerce.number().int().min(0).max(1).default(1),
  weight: z.coerce.number().int().min(0).optional(),
  dailyLimitCents: z.coerce.number().int().min(0).optional(),
  monthlyLimitCents: z.coerce.number().int().min(0).optional(),
});

export const updateMerchantAccountSchema = z.object({
  name: z.string().min(1).max(200).optional(),
  credentialRef: z.string().max(100).optional(),
  status: z.coerce.number().int().min(0).max(1).optional(),
  weight: z.coerce.number().int().min(0).optional(),
  dailyLimitCents: z.coerce.number().int().min(0).optional(),
  monthlyLimitCents: z.coerce.number().int().min(0).optional(),
});

export type CreateMerchantAccountInput = z.infer<typeof createMerchantAccountSchema>;
export type UpdateMerchantAccountInput = z.infer<typeof updateMerchantAccountSchema>;
export type CreateRefundInput = z.infer<typeof createRefundSchema>;
export type RefundQueryInput = z.infer<typeof refundQuerySchema>;
export type ClassHourRefundCalcInput = z.infer<typeof classHourRefundCalcSchema>;
export type ClassHourRefundExecuteInput = z.infer<typeof classHourRefundExecuteSchema>;
export type CreatePaymentAppInput = z.infer<typeof createPaymentAppSchema>;
export type SupervisePayQueryInput = z.infer<typeof supervisePayQuerySchema>;
export type ReviewSuperviseInput = z.infer<typeof reviewSuperviseSchema>;
export type ReconciliationQueryInput = z.infer<typeof reconciliationQuerySchema>;
