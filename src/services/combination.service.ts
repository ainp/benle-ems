import { prisma } from "@/lib/prisma";
import { runScopedTx } from "@/lib/prisma-rls-context";
import { assertCampusOrgAccess, type OrgScopeInput } from "@/lib/org-scope";
import type {
  CreateCombinationInput,
  CombinationQueryInput,
} from "@/schemas/promotion";

/**
 * Combination 无 organizationId 直列（campusId nullable）→ campus.organizationId 嵌套过滤。
 * fail-closed：受限用户看不到 null-campus 的全局组合（与 4A classroom 同款保守口径）。
 */
function combinationOrgWhere(orgScope: OrgScopeInput): Record<string, unknown> {
  if (orgScope.orgScopeAll) return {};
  const orgIds = orgScope.orgIds.length > 0 ? orgScope.orgIds : ["__NO_ORG__"];
  return { campus: { organizationId: { in: orgIds } } };
}

// ========== 组合优惠 ==========

/** 查询组合优惠 */
export async function queryCombinations(input: CombinationQueryInput, orgScope: OrgScopeInput) {
  const { campusId, status, page, pageSize } = input;
  const skip = (page - 1) * pageSize;

  const where: Record<string, unknown> = { deletedAt: null, ...combinationOrgWhere(orgScope) };
  if (campusId) where.campusId = campusId;
  if (status !== undefined) where.status = status;

  const [data, total] = await Promise.all([
    prisma.combination.findMany({
      where,
      skip,
      take: pageSize,
      orderBy: { createdAt: "desc" },
      include: {
        campus: { select: { id: true, name: true } },
        skus: {
          include: {
            sku: {
              select: { id: true, name: true, price: true, period: true, course: { select: { name: true } } },
            },
          },
        },
      },
    }),
    prisma.combination.count({ where }),
  ]);

  return { data, total, page, pageSize };
}

/** 创建组合优惠（指定校区时校验 org 归属） */
export async function createCombination(input: CreateCombinationInput, orgScope: OrgScopeInput) {
  const { skus, startTime, endTime, ...data } = input;
  // campusId 存在时入口守卫；null（全局组合）仅 orgScopeAll 可建
  if (data.campusId) {
    await assertCampusOrgAccess(orgScope, data.campusId);
  } else if (!orgScope.orgScopeAll) {
    throw new Error("无权创建全局组合优惠");
  }

  return runScopedTx(async (tx) => {
    const combo = await tx.combination.create({
      data: {
        ...data,
        startTime: startTime ? new Date(startTime) : undefined,
        endTime: endTime ? new Date(endTime) : undefined,
      },
    });

    await tx.combinationSku.createMany({
      data: skus.map((s) => ({
        combinationId: combo.id,
        skuId: s.skuId,
        combinationPrice: s.combinationPrice,
      })),
    });

    return combo;
  });
}

/** 删除组合优惠（软删除）— 入口加 org 守卫 */
export async function deleteCombination(id: string, orgScope: OrgScopeInput) {
  const guard = await prisma.combination.findFirst({
    where: { id, ...combinationOrgWhere(orgScope) },
    select: { id: true },
  });
  if (!guard) throw new Error("组合优惠不存在");

  return prisma.combination.update({
    where: { id },
    data: { deletedAt: new Date() },
  });
}
