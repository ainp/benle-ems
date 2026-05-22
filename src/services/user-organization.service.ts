import { prisma } from "@/lib/prisma";
import type { CreateUserOrganizationInput } from "@/schemas/user-organization";

/**
 * UserOrganization service（M2.3c 用户授权）
 *
 * 行为约定：
 *  - listUserOrganizations: 全表 + JOIN user/organization 展示
 *  - createUserOrganization: scopeRole 与 organization 兼容性校验：
 *      hq_*       → 仅能挂到 code='HQ' 的主体（type=direct 仅是必要条件，不充分）
 *                   Why: auth.ts 中 orgScopeAll = scopeRoles.some(hq_*)，
 *                   若允许 hq_admin 挂到非 HQ 的 direct 主体（未来若新增分公司等），
 *                   该用户立即获得全局 scope 派生 → 越权。锁死 HQ 主体单一入口。
 *      franchisee_* → 仅能挂到 type=franchisee
 *      （同时校验 user / organization 存在 + 未软删）
 *  - deleteUserOrganization: 软删除概念不适用（关系表），直接 delete
 *      自我守卫：HQ.hq_admin 至少保留 1 条（避免清空导致 super_admin 失去全局 scope）
 */

export async function listUserOrganizations(filter?: { organizationId?: string }) {
  return prisma.userOrganization.findMany({
    where: filter?.organizationId ? { organizationId: filter.organizationId } : undefined,
    orderBy: [{ createdAt: "desc" }],
    include: {
      user: { select: { id: true, username: true, nickname: true, status: true, deletedAt: true } },
      organization: { select: { id: true, code: true, name: true, type: true, status: true } },
    },
  });
}

export async function createUserOrganization(input: CreateUserOrganizationInput) {
  const { userId, organizationId, scopeRole } = input;

  const [user, org] = await Promise.all([
    prisma.user.findFirst({
      where: { id: userId, deletedAt: null },
      select: { id: true, status: true },
    }),
    prisma.organization.findFirst({
      where: { id: organizationId, deletedAt: null },
      select: { id: true, type: true, code: true },
    }),
  ]);
  if (!user) throw new Error("用户不存在或已停用");
  if (!org) throw new Error("主体不存在");

  // scopeRole 与 org 兼容性
  const isHqRole = scopeRole.startsWith("hq_");
  const isFranchiseeRole = scopeRole.startsWith("franchisee_");
  if (isHqRole && org.code !== "HQ") {
    // 锁死 HQ 单一入口：见服务头注释「为何不能只校验 type=direct」
    throw new Error(`${scopeRole} 仅能挂到总部（HQ）主体`);
  }
  if (isFranchiseeRole && org.type !== "franchisee") {
    throw new Error(`${scopeRole} 仅能挂到加盟商主体`);
  }

  return prisma.userOrganization.create({
    data: { userId, organizationId, scopeRole },
    include: {
      user: { select: { id: true, username: true, nickname: true } },
      organization: { select: { id: true, code: true, name: true, type: true } },
    },
  });
}

export async function deleteUserOrganization(id: string) {
  // 自我守卫：HQ.hq_admin 至少 1 条
  // Why: 若清空所有 hq_admin 关系，所有 super_admin 都失去 orgScopeAll=true 派生路径
  // （仍可通过 roles.includes("super_admin") 兜底，但相比 backfill 维护成本是负的）
  const target = await prisma.userOrganization.findUnique({
    where: { id },
    include: { organization: { select: { code: true } } },
  });
  if (!target) throw new Error("授权记录不存在");
  if (target.organization?.code === "HQ" && target.scopeRole === "hq_admin") {
    const count = await prisma.userOrganization.count({
      where: { scopeRole: "hq_admin", organization: { code: "HQ" } },
    });
    if (count <= 1) {
      throw new Error("至少保留 1 条 HQ.hq_admin 授权（清空会让所有 super_admin 失去全局 scope）");
    }
  }
  return prisma.userOrganization.delete({ where: { id } });
}
