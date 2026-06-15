import { prisma } from "@/lib/prisma";
import type { CreateUserOrganizationInput } from "@/schemas/user-organization";
import { HQ_SCOPE_ROLE_REQUIRED_ROLES, SCOPE_ROLE_LABELS } from "@/lib/hq-scope-roles";

/**
 * 主角色匹配守卫（防错位提权）：受治理的 HQ scopeRole（hq_admin/hq_finance）必须配匹配主角色，
 * 否则 sales/teacher 等低权用户经 getEffectiveRoles 投影即获 super_admin/finance 全局权限 + 看全公司。
 * hq_bd / franchisee_* 与主角色正交（HQ_SCOPE_ROLE_REQUIRED_ROLES 无 key）→ 放行。
 * 与系统设置「新增用户·隶属总部」共用同一常量（lessons #304，三条写入路径对称防线）。
 */
async function assertScopeRoleMatchesPrimaryRole(userId: string, scopeRole: string) {
  const required = HQ_SCOPE_ROLE_REQUIRED_ROLES[scopeRole];
  if (!required) return;
  const roleCodes = (
    await prisma.userRole.findMany({ where: { userId }, select: { role: { select: { code: true } } } })
  ).map((ur) => ur.role.code);
  if (!required.some((rc) => roleCodes.includes(rc))) {
    const label = SCOPE_ROLE_LABELS[scopeRole] ?? scopeRole;
    throw new Error(`「${label}」仅可授予拥有「${required.join(" / ")}」主角色的用户`);
  }
}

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
 *   ② 游离用户：真·尚未归属任何主体的新账号，须同时满足两条 ——
 *      a. 名下无任何「已归属某 org」的校区，且
 *      b. 名下无任何 UserOrganization 绑定（不挂 HQ、不挂任何加盟商）
 *      —— 解决「新加盟商首个 owner 账号尚未挂校区，否则候选为空无法授权」的鸡生蛋。
 *
 * 为何 ② 必须叠加条件 b（防泄漏 + 防跨租户授权）：
 *   仅判校区会把「已绑 HQ（hq_admin/hq_finance 等）但恰好没分配校区」的总部成员
 *   误判成游离新账号 → 泄漏进每个加盟商候选名单（实例：总部运营总监吕金鉴零校区）。
 *   同理「加盟商 A 的 owner（无校区）」也会被误判后泄漏进加盟商 B → 跨租户授权口子。
 *   叠加「无任何 UserOrganization 绑定」后，只有真正谁都没绑的空账号才算游离。
 *
 * 返回可直接塞进 prisma User where 的 OR 数组。注意 `organizationId: { not: null }`
 * 走 PG `IS NOT NULL`（明确二值），`none` 对空集为 true，无 lessons #155 三值逻辑陷阱。
 */
export function orgMembershipWhere(organizationId: string) {
  return [
    { userCampuses: { some: { campus: { organizationId } } } },
    {
      AND: [
        { userCampuses: { none: { campus: { organizationId: { not: null } } } } },
        { userOrganizations: { none: {} } },
      ],
    },
  ];
}

export async function listUserOrganizations(filter?: { organizationId?: string }) {
  return prisma.userOrganization.findMany({
    where: {
      ...(filter?.organizationId ? { organizationId: filter.organizationId } : {}),
      // 不展示已离职用户的机构成员（根因在 offboard 清理；此处兜底历史残留 + 防御）
      user: { deletedAt: null },
    },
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

  // 主角色匹配（防错位提权；与系统设置「隶属总部」共用约束；hq_bd/franchisee_* 正交不约束）
  await assertScopeRoleMatchesPrimaryRole(userId, scopeRole);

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

/**
 * 编辑成员角色（仅改 scopeRole；user/org 不变）。
 * 守卫与 create 对称：scopeRole×org 兼容性 + 主角色匹配（防错位提权）+ HQ.hq_admin 最后一条保护。
 */
export async function updateUserOrganization(id: string, scopeRole: string) {
  const target = await prisma.userOrganization.findUnique({
    where: { id },
    include: { organization: { select: { code: true, type: true } } },
  });
  if (!target) throw new Error("授权记录不存在");
  if (!target.organization) throw new Error("主体不存在");

  // scopeRole × org 兼容性（同 create：hq_* 仅 HQ / franchisee_* 仅加盟商）
  if (scopeRole.startsWith("hq_") && target.organization.code !== "HQ") {
    throw new Error(`${scopeRole} 仅能挂到总部（HQ）主体`);
  }
  if (scopeRole.startsWith("franchisee_") && target.organization.type !== "franchisee") {
    throw new Error(`${scopeRole} 仅能挂到加盟商主体`);
  }

  // 主角色匹配（防错位提权，与 create / 系统设置「隶属总部」共用约束）
  await assertScopeRoleMatchesPrimaryRole(target.userId, scopeRole);

  // 自我守卫：从 HQ.hq_admin 改走且是最后一条 → 拒（同 delete，避免清空 super_admin 全局 scope 派生）
  if (target.organization.code === "HQ" && target.scopeRole === "hq_admin" && scopeRole !== "hq_admin") {
    const count = await prisma.userOrganization.count({
      where: { scopeRole: "hq_admin", organization: { code: "HQ" } },
    });
    if (count <= 1) {
      throw new Error("至少保留 1 条 HQ.hq_admin 授权（清空会让所有 super_admin 失去全局 scope）");
    }
  }

  return prisma.userOrganization.update({
    where: { id },
    data: { scopeRole },
    include: {
      user: { select: { id: true, username: true, nickname: true } },
      organization: { select: { id: true, code: true, name: true, type: true } },
    },
  });
}
