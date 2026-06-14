import { z } from "zod";
import { paginationSchema } from "./common";

// ========== 组合优惠 ==========

export const createCombinationSchema = z.object({
  name: z.string().min(1, "请输入名称").max(200),
  campusId: z.string().optional(),
  allowParallel: z.boolean().default(false),
  startTime: z.string().optional(),
  endTime: z.string().optional(),
  remark: z.string().optional(),
  skus: z.array(z.object({
    skuId: z.string().min(1),
    combinationPrice: z.number().int().min(0), // 分
  })).min(1, "至少添加一个 SKU"),
});

export const combinationQuerySchema = paginationSchema.extend({
  campusId: z.string().optional(),
  status: z.coerce.number().int().optional(),
});

// ========== 优惠券模板 ==========

export const createCouponTemplateSchema = z.object({
  name: z.string().min(1, "请输入名称").max(200),
  description: z.string().optional(),
  campusId: z.string().optional(),
  lifespanType: z.number().int().min(1).max(2),
  startDate: z.string().optional(),
  endDate: z.string().optional(),
  lifespanDays: z.number().int().optional(),
  concessionType: z.number().int().min(1).max(2),
  allowParallel: z.boolean().default(false),
  fullAmount: z.number().int().min(0).default(0),
  fullPeriod: z.number().int().min(0).default(0),
  deductAmount: z.number().int().min(0).default(0),
  discount: z.number().min(0).max(1).optional(),
  commonUse: z.boolean().default(false),
});

// ========== 优惠券发放 ==========

export const issueCouponSchema = z.object({
  templateId: z.string().min(1, "请选择模板"),
  studentIds: z.array(z.string()).min(1, "至少选择一个学生"),
  campusId: z.string().optional(),
});

export const couponQuerySchema = paginationSchema.extend({
  studentId: z.string().optional(),
  status: z.coerce.number().int().optional(),
  campusId: z.string().optional(),
});

// ========== 优惠码 ==========

export const batchCreateCodeSchema = z.object({
  count: z.number().int().min(1).max(1000),
  campusId: z.string().optional(),
  managerId: z.string().optional(),
  concessionType: z.number().int().default(1),
  fullAmount: z.number().int().min(0).default(0),
  deductAmount: z.number().int().min(0).default(0),
  discount: z.number().min(0).max(1).optional(),
  endDate: z.string().optional(),
  remark: z.string().optional(),
});

export const codeQuerySchema = paginationSchema.extend({
  batchId: z.string().optional(),
  status: z.coerce.number().int().optional(),
  campusId: z.string().optional(),
  managerId: z.string().optional(),
});

// ========== 合同 ==========

export const createAgreementSchema = z.object({
  orderId: z.string().min(1, "请选择订单"),
  studentName: z.string().optional(),
  parentName: z.string().optional(),
  parentIdNo: z.string().optional(),
  parentMobile: z.string().optional(),
  courseName: z.string().optional(),
  totalPeriod: z.number().int().optional(),
  totalAmount: z.number().int().optional(),
  formDataJson: z.record(z.unknown()).optional(),
});

export const agreementQuerySchema = paginationSchema.extend({
  orderId: z.string().optional(),
  status: z.coerce.number().int().optional(),
});

export type CreateCombinationInput = z.infer<typeof createCombinationSchema>;
export type CombinationQueryInput = z.infer<typeof combinationQuerySchema>;
export type CreateCouponTemplateInput = z.infer<typeof createCouponTemplateSchema>;
export type IssueCouponInput = z.infer<typeof issueCouponSchema>;
export type CouponQueryInput = z.infer<typeof couponQuerySchema>;
export type BatchCreateCodeInput = z.infer<typeof batchCreateCodeSchema>;
export type CodeQueryInput = z.infer<typeof codeQuerySchema>;
// ========== 合同公开签署 ==========

export const signAgreementPublicSchema = z.object({
  parentName: z.string().min(1, "请填写监护人姓名").max(100),
  parentIdNo: z.string().min(15, "请填写有效身份证号").max(50),
  parentMobile: z.string().min(11, "请填写手机号").max(20),
  parentAddress: z.string().max(500).optional(),
  parentRelation: z.string().min(1, "请选择与学员关系").max(50),
  studentGender: z.number().int().min(0, "性别取值无效").max(1, "性别取值无效").optional(),
  studentBirthday: z.string().optional(),
  studentGrade: z.string().max(50).optional(),
  studentSchool: z.string().max(200).optional(),
  signatureData: z.string().min(1, "请签名"), // base64 PNG
});

export type SignAgreementPublicInput = z.infer<typeof signAgreementPublicSchema>;

export type CreateAgreementInput = z.infer<typeof createAgreementSchema>;
export type AgreementQueryInput = z.infer<typeof agreementQuerySchema>;
