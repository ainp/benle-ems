import { prisma } from "@/lib/prisma";
import type {
  CreateFranchiseAgreementInput,
  UpdateFranchiseAgreementInput,
  TerminateFranchiseAgreementInput,
} from "@/schemas/franchise-agreement";

/**
 * FranchiseAgreement service（M2.4 加盟协议 CRUD）
 *
 * 行为约定：
 *  - listFranchiseAgreements: JOIN organization 展示
 *  - createFranchiseAgreement:
 *      * organization 必须 type='franchisee' 且未软删（HQ 不能签加盟合同）
 *      * effectiveFrom < effectiveTo（schema 层已 refine）
 *      * contractNo 唯一由 DB 兜底（P2002 → DATABASE_ERROR）
 *  - updateFranchiseAgreement: 仅 status=2 待签 才能改字段（生效后改字段会让对账逻辑歧义）
 *  - terminateFranchiseAgreement: 仅 status=1 生效 可终止；status 1→0 + terminatedAt + reason
 */

export async function listFranchiseAgreements(filter?: { organizationId?: string }) {
  return prisma.franchiseAgreement.findMany({
    where: filter?.organizationId ? { organizationId: filter.organizationId } : undefined,
    orderBy: [{ status: "asc" }, { createdAt: "desc" }],
    include: {
      organization: { select: { id: true, code: true, name: true, type: true, status: true } },
    },
  });
}

async function assertFranchisee(organizationId: string) {
  const org = await prisma.organization.findFirst({
    where: { id: organizationId, deletedAt: null },
    select: { id: true, type: true, code: true },
  });
  if (!org) throw new Error("加盟商不存在");
  if (org.type !== "franchisee") throw new Error("加盟协议只能签给 type=franchisee 的主体");
  return org;
}

export async function createFranchiseAgreement(input: CreateFranchiseAgreementInput) {
  await assertFranchisee(input.organizationId);
  return prisma.franchiseAgreement.create({
    data: {
      organizationId: input.organizationId,
      contractNo: input.contractNo,
      effectiveFrom: new Date(input.effectiveFrom),
      effectiveTo: new Date(input.effectiveTo),
      status: input.status,
      royaltyRate: input.royaltyRate,
      royaltyBase: input.royaltyBase,
      monthlyManagementFee: input.monthlyManagementFee,
      minMonthlyRevenue: input.minMonthlyRevenue ?? null,
      settlementDay: input.settlementDay,
      contractPdfUrl: input.contractPdfUrl ?? null,
      signedAt: input.signedAt ? new Date(input.signedAt) : null,
    },
    include: {
      organization: { select: { id: true, code: true, name: true, type: true } },
    },
  });
}

export async function updateFranchiseAgreement(input: UpdateFranchiseAgreementInput) {
  const current = await prisma.franchiseAgreement.findUnique({
    where: { id: input.id },
    select: { id: true, status: true },
  });
  if (!current) throw new Error("协议不存在");
  if (current.status !== 2) {
    throw new Error("仅待签状态（status=2）的协议可编辑；生效后请走「终止」+「重新签订」");
  }

  const { id, effectiveFrom, effectiveTo, signedAt, minMonthlyRevenue, contractPdfUrl, ...rest } = input;
  return prisma.franchiseAgreement.update({
    where: { id },
    data: {
      ...rest,
      ...(effectiveFrom ? { effectiveFrom: new Date(effectiveFrom) } : {}),
      ...(effectiveTo ? { effectiveTo: new Date(effectiveTo) } : {}),
      ...(signedAt !== undefined ? { signedAt: signedAt ? new Date(signedAt) : null } : {}),
      ...(minMonthlyRevenue !== undefined ? { minMonthlyRevenue } : {}),
      ...(contractPdfUrl !== undefined ? { contractPdfUrl } : {}),
    },
    include: {
      organization: { select: { id: true, code: true, name: true, type: true } },
    },
  });
}

export async function terminateFranchiseAgreement(input: TerminateFranchiseAgreementInput) {
  const current = await prisma.franchiseAgreement.findUnique({
    where: { id: input.id },
    select: { id: true, status: true },
  });
  if (!current) throw new Error("协议不存在");
  if (current.status !== 1) {
    throw new Error("仅生效中（status=1）的协议可终止");
  }
  return prisma.franchiseAgreement.update({
    where: { id: input.id },
    data: {
      status: 0,
      terminatedAt: new Date(),
      terminationReason: input.reason,
    },
    include: {
      organization: { select: { id: true, code: true, name: true, type: true } },
    },
  });
}
