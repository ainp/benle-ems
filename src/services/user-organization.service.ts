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

/**
 * 「用户归属某主体」判定 — 前后端单一来源（候选过滤 + 授权守卫共用）
 *
 * 归属口径（用户拍板）：UserCampus → Campus.organizationId
 *   ① 属于该 org：名下任一校区挂在该 org 下
 *   ② 游离用户：不属于任何 org（名下无任何「已归属某 org」的校区，含完全没挂校区的新建账号）
 *      —— 解决「新加盟商首个 owner 账号尚未挂校区，否则候选为空无法授权」的鸡生蛋
 *
 * 返回可直接塞进 prisma User where 的 OR 数组。注意 `organizationId: { not: null }`
 * 走 PG `IS NOT NULL`（明确二值），`none` 对空集为 true，无 lessons #155 三值逻辑陷阱。
 */
export function orgMembershipWhere(organizationId: string) {
  return [
    { userCampuses: { some: { campus: { organizationId } } } },
    { userCampuses: { none: { campus: { organizationId: { not: null } } } } },
  ];
}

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

  // 归属硬校验（安全边界）：仅可授权「该主体名下校区员工」或「尚未归属任何主体的游离用户」。
  // 否则绕过前端下拉直接 POST 仍能跨租户授权（把加盟商 B 的人设成加盟商 A 所有者）。
  const eligible = await prisma.user.findFirst({
    where: { id: userId, OR: orgMembershipWhere(organizationId) },
    select: { id: true },
  });
  if (!eligible) {
    throw new Error("该用户不属于此主体，仅可授权本主体名下校区员工或尚未归属任何主体的用户");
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
