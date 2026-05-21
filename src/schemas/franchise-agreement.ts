import { z } from "zod";

/**
 * FranchiseAgreement API 入参白名单（M2.4）
 *
 * .strict() 拒绝未知字段（参 lessons #185：API 直传 body 是经典缺陷面）
 *
 * 编辑策略：只有 status=2 待签 才能改字段；status=1 生效 仅能 terminate；
 *   status=0 终止 任何修改都拒绝（在 service 层强校验）。
 */

export const ROYALTY_BASES = ["gross_revenue", "net_revenue", "tuition_only"] as const;
export type RoyaltyBase = (typeof ROYALTY_BASES)[number];

export const AGREEMENT_STATUSES = [0, 1, 2] as const; // 0=终止 1=生效 2=待签

const trimmed = (max: number) => z.string().trim().max(max);

const baseFields = {
  contractNo: trimmed(50).min(2, "合同编号至少 2 字符"),
  effectiveFrom: z.string().datetime("生效日期格式不正确"),
  effectiveTo: z.string().datetime("终止日期格式不正确"),
  status: z.number().int().refine((v) => (AGREEMENT_STATUSES as readonly number[]).includes(v), "状态非法").default(2),
  royaltyRate: z.number().min(0, "分润率不能为负").max(1, "分润率应在 0-1 之间"),
  royaltyBase: z.enum(ROYALTY_BASES, { errorMap: () => ({ message: "分润基准 3 选 1" }) }),
  monthlyManagementFee: z.number().min(0, "月管理费不能为负").default(0),
  minMonthlyRevenue: z.number().min(0, "保底月营收不能为负").nullable().optional(),
  settlementDay: z.number().int().min(1, "结算日 1-31").max(31, "结算日 1-31").default(10),
  contractPdfUrl: trimmed(500).nullable().optional(),
  signedAt: z.string().datetime().nullable().optional(),
};

export const createFranchiseAgreementSchema = z
  .object({
    organizationId: z.string().min(1, "请选择加盟商"),
    ...baseFields,
  })
  .strict()
  .refine((d) => new Date(d.effectiveFrom) < new Date(d.effectiveTo), {
    message: "生效日期必须早于终止日期",
    path: ["effectiveTo"],
  });

export const updateFranchiseAgreementSchema = z
  .object({
    id: z.string().min(1, "缺少协议 ID"),
    // 同 create 但全部 optional；organizationId / contractNo 不允许改（业务唯一性 + 数据归属）
    effectiveFrom: baseFields.effectiveFrom.optional(),
    effectiveTo: baseFields.effectiveTo.optional(),
    status: baseFields.status.optional(),
    royaltyRate: baseFields.royaltyRate.optional(),
    royaltyBase: baseFields.royaltyBase.optional(),
    monthlyManagementFee: baseFields.monthlyManagementFee.optional(),
    minMonthlyRevenue: baseFields.minMonthlyRevenue,
    settlementDay: baseFields.settlementDay.optional(),
    contractPdfUrl: baseFields.contractPdfUrl,
    signedAt: baseFields.signedAt,
  })
  .strict()
  .refine(
    (d) => !(d.effectiveFrom && d.effectiveTo) || new Date(d.effectiveFrom) < new Date(d.effectiveTo),
    { message: "生效日期必须早于终止日期", path: ["effectiveTo"] },
  );

export const terminateFranchiseAgreementSchema = z
  .object({
    id: z.string().min(1, "缺少协议 ID"),
    reason: trimmed(500).min(10, "终止原因至少 10 字"),
  })
  .strict();

export type CreateFranchiseAgreementInput = z.infer<typeof createFranchiseAgreementSchema>;
export type UpdateFranchiseAgreementInput = z.infer<typeof updateFranchiseAgreementSchema>;
export type TerminateFranchiseAgreementInput = z.infer<typeof terminateFranchiseAgreementSchema>;
