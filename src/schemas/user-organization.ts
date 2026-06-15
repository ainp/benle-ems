import { z } from "zod";

/**
 * UserOrganization API 入参白名单（M2.3c）
 *
 * scopeRole 严格白名单（plan §4.1）：
 *   - HQ Layer: hq_admin / hq_finance / hq_bd
 *   - ORG Layer: franchisee_owner / franchisee_admin
 *
 * 写时校验：
 *   - hq_* 仅能挂到 Organization.type=direct（HQ）
 *   - franchisee_* 仅能挂到 Organization.type=franchisee
 *   （在 service 层做，因为需要 DB lookup）
 */

export const SCOPE_ROLES = [
  "hq_admin",
  "hq_finance",
  "hq_bd",
  "franchisee_owner",
  "franchisee_admin",
] as const;
export type ScopeRole = (typeof SCOPE_ROLES)[number];

export const createUserOrganizationSchema = z
  .object({
    userId: z.string().min(1, "请选择用户"),
    organizationId: z.string().min(1, "请选择主体"),
    scopeRole: z.enum(SCOPE_ROLES),
  })
  .strict();

export type CreateUserOrganizationInput = z.infer<typeof createUserOrganizationSchema>;

/** 编辑成员角色：仅改 scopeRole（user/org 不变） */
export const updateUserOrganizationSchema = z
  .object({
    id: z.string().min(1, "缺少授权 ID"),
    scopeRole: z.enum(SCOPE_ROLES),
  })
  .strict();

export type UpdateUserOrganizationInput = z.infer<typeof updateUserOrganizationSchema>;
