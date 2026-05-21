import { z } from "zod";

// 校区 API 入参白名单（Codex H2）
// .strict() 拒绝未知字段；尤其拦截 organizationId/id/createdAt 直接注入，
// 防止绕过 Prisma Extension 的"显式 organizationId 跳过派生"行为强行挂到任意主体。
// 加盟商分配归属未来走独立超管入口，不在通用 settings:write 路径内。

const trimmedString = (max: number) =>
  z.string().trim().max(max);

export const createCampusSchema = z
  .object({
    name: trimmedString(100).min(1, "请输入校区名称"),
    shortName: trimmedString(50).optional(),
    address: trimmedString(255).optional(),
    contactName: trimmedString(50).optional(),
    contactMobile: trimmedString(20).optional(),
    sort: z.number().int().optional(),
    priceTier: z.number().int().optional(),
    city: trimmedString(50).optional(),
    district: trimmedString(50).optional(),
    contractCompanyName: trimmedString(255).optional(),
    contractAddress: trimmedString(255).optional(),
    contractPhone: trimmedString(50).optional(),
    contractLegalRep: trimmedString(100).optional(),
    contractSealUrl: trimmedString(500).optional(),
  })
  .strict();

export const updateCampusSchema = z
  .object({
    id: z.string().min(1, "缺少校区 ID"),
    name: trimmedString(100).optional(),
    shortName: trimmedString(50).optional(),
    address: trimmedString(255).optional(),
    contactName: trimmedString(50).optional(),
    contactMobile: trimmedString(20).optional(),
    sort: z.number().int().optional(),
    status: z.number().int().optional(),
    priceTier: z.number().int().optional(),
    city: trimmedString(50).optional(),
    district: trimmedString(50).optional(),
    contractCompanyName: trimmedString(255).optional(),
    contractAddress: trimmedString(255).optional(),
    contractPhone: trimmedString(50).optional(),
    contractLegalRep: trimmedString(100).optional(),
    contractSealUrl: trimmedString(500).optional(),
  })
  .strict();

export type CreateCampusInput = z.infer<typeof createCampusSchema>;
export type UpdateCampusInput = z.infer<typeof updateCampusSchema>;
