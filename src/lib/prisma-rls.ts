// M1.3 PostgreSQL Row Level Security 应用层 helper（plan_franchise.md §3.3）
//
// 提供两个上下文 wrapper：
//   withOrgScope(orgId, fn)   — 业务接口正常路径：限定 organizationId 仅看本租户
//   withRlsBypass(fn)         — hq_admin / cron / 数据迁移：允许跨租户读写
//
// 工作原理：
//   - 用 prismaTxBase.$transaction 开 interactive transaction（无守卫/无注入基座，tx.xx 干净）
//   - 在 transaction 内 set_config('app.enforce_rls', 'true', true) 启用 policy 检查
//   - 同时 set_config('app.current_org_id', orgId, true) 或 'app.bypass_rls', 'true', true
//   - fn 接收 tx 参数；fn 内所有 query 必须用 tx.xx.findMany 而非 prisma.xx.findMany，
//     否则不在同一 connection / transaction，set_config(local=true) 不生效
//
// Feature flag：
//   ENABLE_RLS=false（默认）下：withOrgScope/withRlsBypass 直接跑 fn(prismaTxBase)，
//   不开 transaction 也不设 setting；policy USING 默认 fail-open（enforce_rls != 'true' 返回 true），
//   等价于无 RLS。这是 M1.3 部署后的默认状态。
//
// 启用步骤（M2/M3 真正多租户上线时）：
//   1. 设 ENABLE_RLS=true 部署 1 个 service 试点（如 leads 列表）
//   2. dev 端验证 wrap 后看不到他 org / wrap bypass 后看到全量
//   3. 全仓 service 渐进式接入 withOrgScope
//   4. 全量接入后考虑改 policy 为 deny-by-default（去掉 fail-open 第一段）

import { PrismaClient, Prisma } from "@prisma/client";
// 用无守卫/无注入的基座做 $transaction（与 runScopedTx 同理，tx.xx 操作必须干净）。
// 取自 prisma-base 而非 prisma.ts：打破 prisma.ts→prisma-rls-context→prisma-rls→prisma.ts 循环依赖。
import { prismaTxBase } from "./prisma-base";

export const ENABLE_RLS = process.env.ENABLE_RLS === "true";

// 测试钩子（M2.6 阶段 1）：dev 验证端点用，让 spike/单测能强制启用真实注入路径而无需改 env/重启容器。
// 仿照 prisma-org-extension.ts 的 __resetOrgDerivationCache 惯例；仅在带 prod 守卫的 dev-test 端点调用。
// 生产 ENABLE_RLS=true 时 force 默认 false 不影响；命名 ForTest 表明意图。
let _forceRlsEnabledForTest = false;
export function __setRlsEnabledForTest(v: boolean): void {
  _forceRlsEnabledForTest = v;
}

/** RLS 是否启用（env 常量 OR 测试强制）。所有 helper 用此函数而非裸 ENABLE_RLS，保证可测。 */
export function rlsEnabled(): boolean {
  return ENABLE_RLS || _forceRlsEnabledForTest;
}

// transaction client 的类型别名（fn 接收的参数）
export type TxClient = Omit<PrismaClient, "$connect" | "$disconnect" | "$on" | "$transaction" | "$use" | "$extends">;

/**
 * 限定 RLS scope 到指定 organization
 *
 * @param orgId  目标 organizationId（通常来自 session.organizationId）
 * @param fn     业务逻辑闭包；fn 接收 tx 客户端，必须用 tx.xx.xxx 而非 prisma.xx.xxx
 * @returns      fn 的返回值
 *
 * @example
 *   const leads = await withOrgScope(session.organizationId, async (tx) => {
 *     return tx.lead.findMany({ where: { ... } });
 *   });
 */
export async function withOrgScope<T>(
  orgId: string,
  fn: (tx: TxClient) => Promise<T>,
): Promise<T> {
  if (!rlsEnabled()) {
    // flag=off：直接跑业务，DB policy 默认 fail-open
    return fn(prismaTxBase as unknown as TxClient);
  }
  return prismaTxBase.$transaction(async (tx) => {
    // SET LOCAL ROLE ems_app 切到非 superuser role，让 RLS policy 真正生效
    // （ems / ems_prod 是 SUPERUSER 自动绕过 policy，必须切 role）
    await tx.$executeRawUnsafe(`SET LOCAL ROLE ems_app`);
    await tx.$executeRawUnsafe(
      `SELECT set_config('app.enforce_rls', 'true', true), set_config('app.current_org_id', $1, true)`,
      orgId,
    );
    return fn(tx as unknown as TxClient);
  });
}

/**
 * 跨 organization 访问（绕过 RLS 过滤）
 *
 * 限定使用：
 *   - hq_admin / hq_finance 跨 org 报表
 *   - cron 任务（如 monitor-organization-null）
 *   - 数据导入/迁移脚本
 *
 * @param fn  业务逻辑闭包；fn 接收 tx 客户端
 *
 * @example
 *   await withRlsBypass(async (tx) => {
 *     return tx.order.aggregate({ _sum: { payPrice: true } }); // 汇总全平台
 *   });
 */
export async function withRlsBypass<T>(
  fn: (tx: TxClient) => Promise<T>,
): Promise<T> {
  if (!rlsEnabled()) {
    return fn(prismaTxBase as unknown as TxClient);
  }
  return prismaTxBase.$transaction(async (tx) => {
    await tx.$executeRawUnsafe(`SET LOCAL ROLE ems_app`);
    await tx.$executeRawUnsafe(
      `SELECT set_config('app.enforce_rls', 'true', true), set_config('app.bypass_rls', 'true', true)`,
    );
    return fn(tx as unknown as TxClient);
  });
}

/**
 * 直接在已有事务内激活 RLS scope（用于复合事务场景）
 *
 * @example
 *   await prisma.$transaction(async (tx) => {
 *     await activateOrgScopeInTx(tx, orgId);
 *     // ...后续 tx.xx.xxx 都受 RLS 约束
 *   });
 */
export async function activateOrgScopeInTx(
  tx: Prisma.TransactionClient,
  orgId: string,
): Promise<void> {
  if (!rlsEnabled()) return;
  await tx.$executeRawUnsafe(`SET LOCAL ROLE ems_app`);
  await tx.$executeRawUnsafe(
    `SELECT set_config('app.enforce_rls', 'true', true), set_config('app.current_org_id', $1, true)`,
    orgId,
  );
}

export async function activateRlsBypassInTx(
  tx: Prisma.TransactionClient,
): Promise<void> {
  if (!rlsEnabled()) return;
  await tx.$executeRawUnsafe(`SET LOCAL ROLE ems_app`);
  await tx.$executeRawUnsafe(
    `SELECT set_config('app.enforce_rls', 'true', true), set_config('app.bypass_rls', 'true', true)`,
  );
}
