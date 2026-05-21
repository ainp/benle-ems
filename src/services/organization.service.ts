import { prisma } from "@/lib/prisma";
import type { CreateOrganizationInput, UpdateOrganizationInput } from "@/schemas/organization";

/**
 * Organization service（M2.3 加盟商管理）
 *
 * 行为约定：
 *  - listOrganizations: 仅返回非软删除 + 按 type/createdAt 排序
 *  - createOrganization: code 唯一约束由 DB 兜底；HQ code 保留位
 *  - updateOrganization: code/type 不可改（牵涉 RLS + 数据归属）
 *  - softDeleteOrganization: HQ 不可删；含活跃 Campus 不可删（避免孤儿）
 */

export async function listOrganizations() {
  return prisma.organization.findMany({
    where: { deletedAt: null },
    orderBy: [{ type: "asc" }, { createdAt: "asc" }],
    include: {
      bdManager: { select: { id: true, nickname: true } },
      _count: { select: { campuses: true, users: true } },
    },
  });
}

export async function getOrganizationById(id: string) {
  return prisma.organization.findFirst({
    where: { id, deletedAt: null },
    include: {
      bdManager: { select: { id: true, nickname: true } },
      _count: { select: { campuses: true, users: true } },
    },
  });
}

export async function createOrganization(input: CreateOrganizationInput) {
  if (input.code === "HQ") {
    throw new Error("HQ 编号保留给总部，不可手动创建");
  }
  return prisma.organization.create({
    data: {
      code: input.code,
      name: input.name,
      shortName: input.shortName,
      type: input.type,
      status: input.status ?? 1,
      legalEntityName: input.legalEntityName,
      legalRepName: input.legalRepName,
      taxId: input.taxId,
      contactName: input.contactName,
      contactMobile: input.contactMobile,
      contactEmail: input.contactEmail,
      address: input.address,
      joinedAt: input.joinedAt ? new Date(input.joinedAt) : undefined,
      expiresAt: input.expiresAt ? new Date(input.expiresAt) : undefined,
      brandName: input.brandName,
      bdManagerUserId: input.bdManagerUserId,
    },
  });
}

export async function updateOrganization(input: UpdateOrganizationInput) {
  const { id, ...rest } = input;
  return prisma.organization.update({
    where: { id },
    data: {
      ...rest,
      joinedAt: rest.joinedAt === undefined ? undefined : rest.joinedAt ? new Date(rest.joinedAt) : null,
      expiresAt: rest.expiresAt === undefined ? undefined : rest.expiresAt ? new Date(rest.expiresAt) : null,
    },
  });
}

/**
 * 软删除：HQ 与有活跃 Campus 的 Organization 不可删
 * Why: 删除会导致 Campus.organizationId 悬挂引用与 RLS 不可访问；改 status=0 是离场流程，软删是误操作兜底
 */
export async function softDeleteOrganization(id: string) {
  const org = await prisma.organization.findFirst({
    where: { id, deletedAt: null },
    select: { code: true, _count: { select: { campuses: true } } },
  });
  if (!org) throw new Error("Organization 不存在");
  if (org.code === "HQ") throw new Error("HQ 总部不可删除");
  if (org._count.campuses > 0) throw new Error("该加盟商下仍有校区，请先移除校区或转移");

  return prisma.organization.update({
    where: { id },
    data: { deletedAt: new Date(), status: 0 },
  });
}
