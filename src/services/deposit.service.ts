import { prisma } from "@/lib/prisma";
import { assertCampusOrgAccess, type OrgScopeInput } from "@/lib/org-scope";
import type { CreateDepositInput } from "@/schemas/deposit";

/**
 * Deposit org scope（M2.5 批 3）：
 * Deposit 表无 organizationId 直列，通过 campus.organizationId nested filter 隔离。
 * 所有读/写入口都接 OrgScopeInput；调用方需从 ctx 派生 OrgScopeInput 透传。
 *
 * 写入入口（createDeposit/refundDeposit/applyDeposits）必须先用 assertCampusOrgAccess 或
 * findFirst+nested 守卫确认 campus 在可见范围内，否则 422/403。
 */

/** Deposit 共用的 org 过滤片段（campus 嵌套） */
function depositOrgScopeWhere(orgScope: OrgScopeInput): Record<string, unknown> {
  if (orgScope.orgScopeAll) return {};
  const orgIds = orgScope.orgIds.length > 0 ? orgScope.orgIds : ["__NO_ORG__"];
  return { campus: { organizationId: { in: orgIds } } };
}

/** 查询学生的定金记录（含支付信息） */
export async function getDepositsByStudent(studentId: string, orgScope: OrgScopeInput) {
  return prisma.deposit.findMany({
    where: { studentId, ...depositOrgScopeWhere(orgScope) },
    orderBy: { createdAt: "desc" },
    include: {
      payment: {
        select: { id: true, no: true, reviewStatus: true, payMethod: true, status: true },
      },
    },
  });
}

/** 查询学生可用定金（status=1） */
export async function getAvailableDeposits(studentId: string, orgScope: OrgScopeInput) {
  return prisma.deposit.findMany({
    where: { studentId, status: 1, ...depositOrgScopeWhere(orgScope) },
    orderBy: { createdAt: "asc" },
  });
}

/** 查询单个定金详情（含支付记录） */
export async function getDepositById(id: string, orgScope: OrgScopeInput) {
  return prisma.deposit.findFirst({
    where: { id, ...depositOrgScopeWhere(orgScope) },
    include: {
      student: { select: { id: true, name: true } },
      campus: { select: { id: true, name: true } },
      payment: true,
    },
  });
}

/** 收取定金（创建后需要走支付流程） */
export async function createDeposit(
  input: CreateDepositInput,
  ctx: { userId?: string; orgScope: OrgScopeInput },
) {
  // 入口防御：input.campusId 必须在 ctx 可见 org 范围
  await assertCampusOrgAccess(ctx.orgScope, input.campusId);

  return prisma.deposit.create({
    data: {
      studentId: input.studentId,
      campusId: input.campusId,
      amount: input.amount,
      status: 0, // 待支付（需要通过支付流程完成）
      remark: input.remark,
      createdById: ctx.userId,
    },
  });
}

/** 退还定金（入口加 org 守卫 + 原子化 updateMany） */
export async function refundDeposit(id: string, orgScope: OrgScopeInput) {
  // 入口防御 + 状态守卫
  const deposit = await prisma.deposit.findFirst({
    where: { id, ...depositOrgScopeWhere(orgScope) },
    select: { id: true, status: true },
  });
  if (!deposit) throw new Error("定金记录不存在");
  if (deposit.status !== 1) throw new Error("该定金不可退还（仅可用状态可退）");

  // 原子化：updateMany + where 含 org/状态双约束，避免并发与跨 org 篡改
  const result = await prisma.deposit.updateMany({
    where: { id, status: 1, ...depositOrgScopeWhere(orgScope) },
    data: { status: 3, refundedAt: new Date() },
  });
  if (result.count === 0) throw new Error("定金状态已变更，请刷新后重试");
  return prisma.deposit.findUnique({ where: { id } });
}

/** 批量抵扣定金（在创建订单时调用；调用方 createOrder 已守住 campusId，链路内复用 orgScope） */
export async function applyDeposits(
  depositIds: string[],
  orderId: string,
  orgScope: OrgScopeInput,
) {
  const now = new Date();
  let totalApplied = 0;

  for (const id of depositIds) {
    // 入口防御：单条 deposit 必须在可见 org（nested campus）
    const deposit = await prisma.deposit.findFirst({
      where: { id, ...depositOrgScopeWhere(orgScope) },
      select: { id: true, status: true, amount: true },
    });
    if (!deposit || deposit.status !== 1) continue;

    // 原子化抵扣：updateMany + 状态约束（防并发被抢占）
    const updated = await prisma.deposit.updateMany({
      where: { id, status: 1, ...depositOrgScopeWhere(orgScope) },
      data: {
        status: 2,
        appliedOrderId: orderId,
        appliedAt: now,
      },
    });
    if (updated.count === 1) {
      totalApplied += deposit.amount;
    }
  }

  return totalApplied;
}
