import { prisma } from "@/lib/prisma";
import { invalidateCampusOrgCache } from "@/lib/prisma-org-extension";

// ========== 校区管理 ==========

export async function queryCampuses() {
  return prisma.campus.findMany({
    where: { deletedAt: null },
    orderBy: [{ sort: "asc" }, { createdAt: "asc" }],
  });
}

/**
 * 列出指定 Organization 名下的所有 Campus（M2.3 阶段 5 — 详情页校区分配 tab）
 */
export async function listCampusesByOrganization(organizationId: string) {
  return prisma.campus.findMany({
    where: { deletedAt: null, organizationId },
    orderBy: [{ sort: "asc" }, { createdAt: "asc" }],
    select: {
      id: true,
      name: true,
      shortName: true,
      city: true,
      district: true,
      status: true,
      contactName: true,
      contactMobile: true,
      createdAt: true,
    },
  });
}

/**
 * 重派 Campus 到目标 Organization（M2.3 阶段 5）
 *
 * 业务规则（HQ↔franchisee 单向，决策 D1）：
 *   - HQ → franchisee：HQ 把直营校区划给加盟商（招商场景）
 *   - franchisee → HQ：加盟商把校区交回 HQ（解约/收回场景）
 *   - HQ → HQ / franchisee → franchisee / franchisee A → franchisee B：拒绝
 *
 * 历史数据保护：仅修改 Campus.organizationId；历史 lead/order/student/payment/refund
 * 的 organizationId 不会自动迁移（避免破坏数据所有权链）。Extension cache 立即失效。
 */
export async function reassignCampusOrganization(
  campusId: string,
  targetOrgId: string,
): Promise<{ campus: { id: string; name: string }; fromOrg: { id: string; code: string }; toOrg: { id: string; code: string } }> {
  const campus = await prisma.campus.findFirst({
    where: { id: campusId, deletedAt: null },
    select: {
      id: true,
      name: true,
      organizationId: true,
      organization: { select: { id: true, code: true, type: true } },
    },
  });
  if (!campus) throw new Error("校区不存在");
  if (!campus.organization) throw new Error("校区当前 organization 状态异常");

  if (campus.organizationId === targetOrgId) {
    throw new Error("目标主体与当前主体相同，无需重派");
  }

  const targetOrg = await prisma.organization.findFirst({
    where: { id: targetOrgId, deletedAt: null },
    select: { id: true, code: true, type: true, status: true },
  });
  if (!targetOrg) throw new Error("目标主体不存在");
  if (targetOrg.status !== 1) throw new Error("目标主体已停用，不可接收校区");

  const fromIsHQ = campus.organization.code === "HQ";
  const toIsHQ = targetOrg.code === "HQ";

  // 决策 D1：仅 HQ↔franchisee 单向；拒绝代理互划
  if (!fromIsHQ && !toIsHQ) {
    throw new Error("仅支持 HQ↔加盟商 互划；加盟商之间互划属于商业重大变更，需走 SQL 应急");
  }
  if (fromIsHQ && targetOrg.type !== "franchisee") {
    throw new Error("从 HQ 划出仅可划给加盟商主体");
  }

  await prisma.campus.update({
    where: { id: campusId },
    data: { organizationId: targetOrgId },
  });

  // 立即作废 Extension cache，避免 60s 窗口新建数据仍按旧 orgId 落库
  invalidateCampusOrgCache(campusId);

  return {
    campus: { id: campus.id, name: campus.name },
    fromOrg: { id: campus.organization.id, code: campus.organization.code },
    toOrg: { id: targetOrg.id, code: targetOrg.code },
  };
}

export async function createCampus(data: {
  name: string;
  shortName?: string;
  address?: string;
  contactName?: string;
  contactMobile?: string;
  sort?: number;
  priceTier?: number;
  city?: string;
  district?: string;
  contractCompanyName?: string;
  contractAddress?: string;
  contractPhone?: string;
  contractLegalRep?: string;
  contractSealUrl?: string;
}) {
  return prisma.campus.create({
    data: { ...data, status: 1 },
  });
}

export async function updateCampus(id: string, data: {
  name?: string;
  shortName?: string;
  address?: string;
  contactName?: string;
  contactMobile?: string;
  sort?: number;
  status?: number;
  priceTier?: number;
  city?: string;
  district?: string;
  contractCompanyName?: string;
  contractAddress?: string;
  contractPhone?: string;
  contractLegalRep?: string;
  contractSealUrl?: string;
}) {
  return prisma.campus.update({ where: { id }, data });
}

/** 软删除校区 */
export async function deleteCampus(id: string) {
  return prisma.campus.update({
    where: { id },
    data: { deletedAt: new Date(), status: 0 },
  });
}
