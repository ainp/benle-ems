import { PrismaClient } from "@prisma/client";
import { withOrgDerivation } from "./prisma-org-extension";

// Prisma Client 单例模式
// 开发环境防止热重载创建多个连接
//
// M1.1 起：默认套 organizationId 自动派生 Extension（12 表 create/createMany/upsert 自动回填）
// 类型用 PrismaClient 保持全仓 import 形态不变
//
// ── M2.6 阶段 1（RLS 上下文管线）双客户端拆分 ──────────────────────────────
// 痛点（Codex stop-time review 第 10 轮：「RLS 上下文设计仍有可预期旁路」）：
//   若用单一 prisma 既跑非事务 query（需 RLS hook 自动注入）又跑交互事务（hook 会「偷连接」
//   破坏原子性，lessons #195），就只能靠 ALS suppressAutoInject 让 hook 在事务内直通。
//   但 hook 无法区分「事务内的 tx 操作」与「事务内被误用的全局 prisma.xx 操作」——
//   后者会另取连接、不带 SET ROLE → superuser → 静默全量读写旁路（阶段 2 89 事务高度可预期）。
//
// 解法：拆成职责互斥的两个客户端，从机制上消灭 suppressAutoInject。
//   - prismaTxBase：仅 withOrgDerivation，【永不】叠加 RLS 注入 hook。
//       runScopedTx 的 $transaction 走它 → hook 永不触发 → 不偷连接 → 手动 activate 保原子性。
//   - prisma：查询单例。阶段 2.5 改为 withRlsInjection(prismaTxBase)，所有非事务 query 经 hook 注入。
//       runScopedTx 内若误用全局 prisma.xx，hook 照常注入 → 被 org scope 住（而非降级 superuser）。
//
// ⚠️ 业务 service 一律 import { prisma }；【严禁】直接用 prismaTxBase 做查询（它没有 RLS 注入，
//    会绕过隔离）。prismaTxBase 仅供 prisma-rls-context.ts 的 runScopedTx 内部使用。
// ⚠️ 阶段 2.5 把 prisma 改为 withRlsInjection(prismaTxBase) 时，因 prisma-rls-context.ts 反向
//    import prismaTxBase 会成环，届时需把 prismaTxBase 下沉到独立 base 模块（见 plan §2.5）。

const globalForPrisma = globalThis as unknown as {
  prismaTxBase: PrismaClient | undefined;
  prisma: PrismaClient | undefined;
};

function makeTxBase(): PrismaClient {
  const base = new PrismaClient({
    log: process.env.NODE_ENV === "development" ? ["query", "error", "warn"] : ["error"],
  });
  return withOrgDerivation(base);
}

/**
 * 仅派生 organizationId、不含 RLS 注入 hook 的客户端。
 * 【内部专用】只给 runScopedTx 的交互事务用；业务代码请用下方 prisma。
 */
export const prismaTxBase = globalForPrisma.prismaTxBase ?? makeTxBase();

/**
 * 业务查询单例。阶段 1 == prismaTxBase（RLS 未挂）；阶段 2.5 改为 withRlsInjection(prismaTxBase)。
 */
export const prisma = globalForPrisma.prisma ?? prismaTxBase;

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.prismaTxBase = prismaTxBase;
  globalForPrisma.prisma = prisma;
}
