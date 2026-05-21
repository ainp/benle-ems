import { z } from "zod";

/**
 * Organization API 入参白名单（M2.3）
 *
 * .strict() 拒绝未知字段：拦截 id/createdAt/dataOwnership 等敏感字段直接注入。
 * 加盟商 code 严格小写英文+下划线（参考 HQ / FRANCHISE_001 实际命名约定，但允许大写英文）。
 */

const trimmedString = (max: number) => z.string().trim().max(max);

const codePattern = /^[A-Za-z0-9_]+$/;

export const createOrganizationSchema = z
  .object({
    code: trimmedString(50).min(2, "编号至少 2 个字符").regex(codePattern, "编号仅支持英文/数字/下划线"),
    name: trimmedString(200).min(2, "请输入名称"),
    shortName: trimmedString(50).optional(),
    type: z.enum(["direct", "franchisee"], { errorMap: () => ({ message: "类型仅 direct / franchisee" }) }),
    status: z.number().int().min(0).max(1).optional(),
    legalEntityName: trimmedString(200).optional(),
    legalRepName: trimmedString(100).optional(),
    taxId: trimmedString(50).optional(),
    contactName: trimmedString(50).optional(),
    contactMobile: trimmedString(20).optional(),
    contactEmail: trimmedString(200).optional(),
    address: trimmedString(500).optional(),
    joinedAt: z.string().datetime().optional().nullable(),
    expiresAt: z.string().datetime().optional().nullable(),
    brandName: trimmedString(100).optional(),
    bdManagerUserId: z.string().optional().nullable(),
  })
  .strict();

export const updateOrganizationSchema = z
  .object({
    id: z.string().min(1, "缺少 organization ID"),
    name: trimmedString(200).optional(),
    shortName: trimmedString(50).optional().nullable(),
    status: z.number().int().min(0).max(1).optional(),
    legalEntityName: trimmedString(200).optional().nullable(),
    legalRepName: trimmedString(100).optional().nullable(),
    taxId: trimmedString(50).optional().nullable(),
    contactName: trimmedString(50).optional().nullable(),
    contactMobile: trimmedString(20).optional().nullable(),
    contactEmail: trimmedString(200).optional().nullable(),
    address: trimmedString(500).optional().nullable(),
    joinedAt: z.string().datetime().optional().nullable(),
    expiresAt: z.string().datetime().optional().nullable(),
    brandName: trimmedString(100).optional().nullable(),
    bdManagerUserId: z.string().optional().nullable(),
    // code/type 一旦创建不可改（牵涉 RLS policy + 数据归属，必须走数据迁移流程）
  })
  .strict();

export type CreateOrganizationInput = z.infer<typeof createOrganizationSchema>;
export type UpdateOrganizationInput = z.infer<typeof updateOrganizationSchema>;
