import { prisma } from "@/lib/prisma";
import type {
  CreateFranchiseAgreementInput,
  UpdateFranchiseAgreementInput,
  TerminateFranchiseAgreementInput,
} from "@/schemas/franchise-agreement";
import {
  createDataExportJob,
  enqueueDataExportJob,
} from "@/services/data-export.service";
import { notifyHqFinance } from "@/lib/notifications/notify-hq-finance";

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
 *  - terminateFranchiseAgreement（M4 升级 v2）: 仅 status=1 生效 可终止；status 1→0 + terminatedAt + reason
 *      + 联动 Organization.status：仅当**同 org 无其他 status=1 协议**时才 1→0（一加盟商可有多个续约合同，
 *        不能因单个合同终止就误下线整个加盟商；否则 30 天后 deactivator 会停其全部用户）
 *      + 同事务建 DataExportJob(status=0)
 *      + 事务提交后 fire-and-forget enqueueDataExportJob + 写 hq_finance 站内通知
 *      + enqueue 失败写 DataExportJob.errorMessage（保持 status=0），由 franchise-data-export-sweeper 兜底重试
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

export interface TerminateContext {
  /** 操作人 userId — 写入 DataExportJob.requestedBy；不传时退化为系统标记 */
  requestedBy: string;
}

export async function terminateFranchiseAgreement(
  input: TerminateFranchiseAgreementInput,
  ctx: TerminateContext,
) {
  const current = await prisma.franchiseAgreement.findUnique({
    where: { id: input.id },
    select: { id: true, status: true, organizationId: true },
  });
  if (!current) throw new Error("协议不存在");
  if (current.status !== 1) {
    throw new Error("仅生效中（status=1）的协议可终止");
  }

  // 同事务：① terminate 协议 ② 联动 Organization.status=0 ③ 建 DataExportJob(status=0)
  // 注意：DataExportJob 入队 + 站内通知都放在事务**外**做，避免长事务 + 入队后 worker 抢先读不到 Job 行的竞态
  const { agreement, jobId, orgInfo } = await prisma.$transaction(async (tx) => {
    const agreement = await tx.franchiseAgreement.update({
      where: { id: input.id },
      data: {
        status: 0,
        terminatedAt: new Date(),
        terminationReason: input.reason,
      },
      include: {
        organization: { select: { id: true, code: true, name: true, type: true, status: true } },
      },
    });

    // 联动 Organization.status — 仅当**该 org 不再有其他 status=1 协议**时才下线
    // 防御 Codex stop-time review：一加盟商可有多个续约协议，终止其中一个不应误下线整个加盟商
    // （否则 30 天后 franchise-account-deactivator 会停用其全部用户账号）
    if (agreement.organization.status === 1) {
      const otherActive = await tx.franchiseAgreement.count({
        where: {
          organizationId: current.organizationId,
          status: 1,
          id: { not: input.id },
        },
      });
      if (otherActive === 0) {
        await tx.organization.update({
          where: { id: current.organizationId },
          data: { status: 0 },
        });
      }
    }

    const job = await createDataExportJob(
      {
        organizationId: current.organizationId,
        scope: "full",
        format: "xlsx",
      },
      { requestedBy: ctx.requestedBy, tx },
    );

    return {
      agreement,
      jobId: job.id,
      orgInfo: agreement.organization,
    };
  });

  // 事务外副作用 — 失败不回滚协议终止
  // enqueue 失败时把错误写到 Job 行（保持 status=0），由 franchise-data-export-sweeper（5min cron）兜底重试
  void enqueueDataExportJob(jobId).catch(async (e) => {
    const msg = e instanceof Error ? e.message : String(e);
    console.error(`[terminateFranchiseAgreement] enqueue data-export job=${jobId} 失败（待 sweeper 兜底）:`, msg);
    try {
      await prisma.dataExportJob.update({
        where: { id: jobId },
        data: { errorMessage: `enqueue 失败：${msg.slice(0, 500)}` },
      });
    } catch (writeErr) {
      console.error(`[terminateFranchiseAgreement] 写 errorMessage 失败 job=${jobId}:`, writeErr);
    }
  });
  void notifyHqFinance({
    type: "franchise_data_export_ready",
    title: `加盟商 ${orgInfo.name} 合同已终止，数据导出已入队`,
    body: {
      organizationId: current.organizationId,
      organizationCode: orgInfo.code,
      organizationName: orgInfo.name,
      agreementId: input.id,
      dataExportJobId: jobId,
      terminatedAt: new Date().toISOString(),
    },
    relatedType: "data_export",
    relatedId: jobId,
  }).catch((e) => {
    console.error(`[terminateFranchiseAgreement] notifyHqFinance job=${jobId} 失败:`, e);
  });

  return agreement;
}
