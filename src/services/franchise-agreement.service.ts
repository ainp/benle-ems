import { prisma } from "@/lib/prisma";
import { runScopedTx } from "@/lib/prisma-rls-context";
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
 *  - terminateFranchiseAgreement（M4 升级 v5）: 仅 status=1 生效 可终止；status 1→0 + terminatedAt + reason
 *      + 事务开头 `SELECT organizations FOR UPDATE` 串行化同 org 并发终止（防漏下线/漏导出）
 *      + 用 `updateMany({where:{id, status:1}})` 条件更新保证状态迁移原子化（防同协议双击覆盖审计字段）
 *      + 「离场判定」isOffboarding = (无其他 status=1 协议) AND (org 当前活跃)
 *      + **仅 isOffboarding 时**触发离场流程（一次性原子动作）：
 *          - tx 内联动 Organization.status 1→0
 *          - tx 内建 DataExportJob(status=0)
 *          - tx 外 fire-and-forget enqueueDataExportJob
 *          - tx 外写 hq_finance 站内通知
 *      + 多续约单合同终止（仍有其他生效协议）：仅改协议字段，**不**建 Job、不入队、不发通知
 *        — 与手动导出 API（明确要求 org.status=0）+ UI 文案「仅已下线加盟商可手动导出」口径自洽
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
  // 事务外仅做存在性预检（拿 organizationId 供 FOR UPDATE 锁定使用）
  // 真正的 status=1 守卫放进事务内 updateMany 条件更新，确保**与状态迁移在同一原子操作**完成
  const current = await prisma.franchiseAgreement.findUnique({
    where: { id: input.id },
    select: { id: true, organizationId: true },
  });
  if (!current) throw new Error("协议不存在");

  // 同事务：① 行级锁 org 串行化并发终止 ② 条件 update terminate ③ 若是最后一条生效协议 → 联动 Organization.status=0 + 建 DataExportJob
  // 注意：DataExportJob 入队 + 站内通知放在事务**外**做，避免长事务 + 入队后 worker 抢先读不到 Job 行的竞态
  //
  // ⚠️ Codex stop-time review 多轮发现：
  //   1. DataExportJob/enqueue/通知**只在加盟商真正下线（offboarding）时才触发**。
  //      多续约场景（同 org 还有其他 status=1 协议）只是单合同到期，不属于"离场"，不应产生全量数据导出，
  //      否则会和手动导出 API（明确要求 org.status=0）与 UI 文案「仅已下线加盟商可手动导出」自相矛盾。
  //   2. **同 org 并发终止守卫**：两条 status=1 协议并发终止时，若不串行化各自都会看到「另一条仍生效」从而都跳过
  //      offboarding，导致 org 永远不下线、无导出 Job、sweeper 也无法恢复。
  //      用 PG 行级锁 `SELECT FOR UPDATE`（事务内）锁定 organization 行，强制并发串行化。
  //   3. **同协议并发终止守卫**：同一协议被双击/重试时，若事务外预检 status=1 + 事务内无条件 update({where:{id}})，
  //      第二次会覆盖 terminatedAt/terminationReason 审计字段。改用 `updateMany({where:{id, status:1}})` 条件更新 —
  //      PG 行级锁让两请求串行进入 UPDATE，但只有第一个 count=1 命中，第二个 count=0 → 抛错「已被终止」。
  // M2.6 阶段 3：bypass 由入口 route 注入（HQ 跨域），此处仅把裸 prisma.$transaction 收敛到 runScopedTx。
  const { agreement, jobId, orgInfo, isOffboarding } = await runScopedTx(async (tx) => {
    // ① 行级锁 organization — 阻塞其他并发的同 org terminate 事务到本事务提交
    await tx.$queryRaw`SELECT id FROM organizations WHERE id = ${current.organizationId} FOR UPDATE`;

    // ② 条件 update terminate — 只有当前 status=1 才命中（同协议并发的第二次走到这里 count=0）
    const terminated = await tx.franchiseAgreement.updateMany({
      where: { id: input.id, status: 1 },
      data: {
        status: 0,
        terminatedAt: new Date(),
        terminationReason: input.reason,
      },
    });
    if (terminated.count === 0) {
      // 已被并发请求/历史操作终止 — 不重复 update 也不重复触发下线/导出
      throw new Error("仅生效中（status=1）的协议可终止");
    }

    // 拿回 update 后的完整数据（含 organization）— Prisma updateMany 不返回 included relations
    const agreement = await tx.franchiseAgreement.findUniqueOrThrow({
      where: { id: input.id },
      include: {
        organization: { select: { id: true, code: true, name: true, type: true, status: true } },
      },
    });

    // ③ 判断「是否最后一条生效协议」— 现在持有 org 行锁，count 结果反映已提交+当前事务的最新状态
    const otherActive = await tx.franchiseAgreement.count({
      where: {
        organizationId: current.organizationId,
        status: 1,
        id: { not: input.id },
      },
    });
    // 离场 = 终止此协议后 org 无其他生效协议 + org 当前还是活跃（已停用的不重复下线）
    const isOffboarding = otherActive === 0 && agreement.organization.status === 1;

    let jobId: string | null = null;
    if (isOffboarding) {
      // 联动下线 org（30 天后由 franchise-account-deactivator 停用用户账号）
      await tx.organization.update({
        where: { id: current.organizationId },
        data: { status: 0 },
      });
      // 建 DataExportJob — 仅 offboarding 时建，多续约单合同终止不建
      const job = await createDataExportJob(
        {
          organizationId: current.organizationId,
          scope: "full",
          format: "xlsx",
        },
        { requestedBy: ctx.requestedBy, tx },
      );
      jobId = job.id;
    }

    return {
      agreement,
      jobId,
      orgInfo: agreement.organization,
      isOffboarding,
    };
  });

  // 事务外副作用 — 仅 offboarding 时入队 + 通知；多续约场景跳过避免与手动导出口径冲突
  if (isOffboarding && jobId) {
    const finalJobId = jobId; // 收窄类型给 catch 闭包
    // enqueue 失败时把错误写到 Job 行（保持 status=0），由 franchise-data-export-sweeper（5min cron）兜底重试
    void enqueueDataExportJob(finalJobId).catch(async (e) => {
      const msg = e instanceof Error ? e.message : String(e);
      console.error(`[terminateFranchiseAgreement] enqueue data-export job=${finalJobId} 失败（待 sweeper 兜底）:`, msg);
      try {
        await prisma.dataExportJob.update({
          where: { id: finalJobId },
          data: { errorMessage: `enqueue 失败：${msg.slice(0, 500)}` },
        });
      } catch (writeErr) {
        console.error(`[terminateFranchiseAgreement] 写 errorMessage 失败 job=${finalJobId}:`, writeErr);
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
        dataExportJobId: finalJobId,
        terminatedAt: new Date().toISOString(),
      },
      relatedType: "data_export",
      relatedId: finalJobId,
    }).catch((e) => {
      console.error(`[terminateFranchiseAgreement] notifyHqFinance job=${finalJobId} 失败:`, e);
    });
  }

  return agreement;
}
