/**
 * 收款账户（多商户 P1）CRUD service
 *
 * merchant_accounts 受 M2.6 deny-by-default RLS：
 *   - query 用全局 prisma（superuser 会 bypass RLS！），必须应用层显式按 orgScope 过滤
 *     （否则加盟商管理员可跨组织读全部收款账户，Codex stop-review）。
 *   - update/delete 经 runScopedTx 在 withAuth 上下文 → RLS 自动按 org 隔离（别 org 查不到）。
 *   - create 显式派生 organizationId = campus.organizationId（campus 不受 RLS）+ orgScope 校验防越权配别 org 校区。
 * 凭证走路线 A（sops env），本表只存 credentialRef 引用，不存私钥。
 */
import { prisma } from "@/lib/prisma";
import { runScopedTx } from "@/lib/prisma-rls-context";
import type { Prisma } from "@prisma/client";
import type { OrgScopeInput } from "@/lib/org-scope";
import type { CreateMerchantAccountInput, UpdateMerchantAccountInput } from "@/schemas/finance";

const ACCT_INCLUDE = { campus: { select: { id: true, name: true } } } as const;

/**
 * 列收款账户。全局 prisma bypass RLS → 必须显式 orgScope 过滤：
 *   orgScopeAll（super_admin）→ 不限 org 看全部；否则只看 orgScope.orgIds 内的 org。
 */
export async function queryMerchantAccounts(orgScope: OrgScopeInput, campusId?: string) {
  const where: Prisma.MerchantAccountWhereInput = {};
  if (campusId) where.campusId = campusId;
  if (!orgScope.orgScopeAll) where.organizationId = { in: orgScope.orgIds };
  return prisma.merchantAccount.findMany({
    where,
    include: ACCT_INCLUDE,
    orderBy: [{ campusId: "asc" }, { channel: "asc" }, { createdAt: "asc" }],
  });
}

export async function createMerchantAccount(input: CreateMerchantAccountInput, orgScope: OrgScopeInput) {
  return runScopedTx(async (tx) => {
    const campus = await tx.campus.findUnique({ where: { id: input.campusId }, select: { id: true, organizationId: true } });
    if (!campus) throw new Error("校区不存在");
    if (!orgScope.orgScopeAll && (!campus.organizationId || !orgScope.orgIds.includes(campus.organizationId))) {
      throw new Error("无权为该校区配置收款账户");
    }
    return tx.merchantAccount.create({
      data: {
        campusId: campus.id,
        organizationId: campus.organizationId,
        channel: input.channel,
        name: input.name,
        credentialRef: input.credentialRef?.trim() || null,
        status: input.status ?? 1,
        weight: input.weight ?? null,
        dailyLimitCents: input.dailyLimitCents ?? null,
        monthlyLimitCents: input.monthlyLimitCents ?? null,
      },
      include: ACCT_INCLUDE,
    });
  });
}

export async function updateMerchantAccount(id: string, input: UpdateMerchantAccountInput) {
  return runScopedTx(async (tx) => {
    const acct = await tx.merchantAccount.findUnique({ where: { id }, select: { id: true } }); // RLS 已限本 org
    if (!acct) throw new Error("收款账户不存在");
    return tx.merchantAccount.update({
      where: { id },
      data: {
        name: input.name,
        credentialRef: input.credentialRef !== undefined ? input.credentialRef.trim() || null : undefined,
        status: input.status,
        weight: input.weight,
        dailyLimitCents: input.dailyLimitCents,
        monthlyLimitCents: input.monthlyLimitCents,
      },
      include: ACCT_INCLUDE,
    });
  });
}

export async function deleteMerchantAccount(id: string) {
  return runScopedTx(async (tx) => {
    const acct = await tx.merchantAccount.findUnique({ where: { id }, select: { id: true } });
    if (!acct) throw new Error("收款账户不存在");
    // 有支付记录引用则禁删（保留审计关联），引导改「停用」
    const cnt = await tx.payment.count({ where: { payeeAccountId: id } });
    if (cnt > 0) throw new Error(`该账户已有 ${cnt} 笔支付记录，不可删除，请改为「停用」`);
    await tx.merchantAccount.delete({ where: { id } });
    return { success: true };
  });
}
