import { PrismaClient } from "@prisma/client";
import { prismaTxBase } from "./prisma-base";
import { withScopedTxGuard } from "./prisma-rls-context";

// Prisma Client 单例模式
// 开发环境防止热重载创建多个连接
//
// M1.1 起：默认套 organizationId 自动派生 Extension（见 prisma-base.ts 的 prismaTxBase）
//
// ── M2.6 阶段 1（RLS 上下文管线）双客户端拆分 ──────────────────────────────
// 痛点（Codex stop-time review 第 10/11 轮）：
//   第 10 轮「可预期旁路」：单一 prisma 既跑非事务 query（需 RLS hook 注入）又跑交互事务时，
//     只能靠 ALS 开关让 hook 在事务内直通 → 误用全局 prisma.xx 会另取连接、不带 SET ROLE →
//     superuser 静默全量旁路。
//   第 11 轮「原子性逃逸」：即便把上述误用 scope 住，它仍跑在另一条连接 → 外层 rollback 不回滚
//     （lessons #195 场景 13）。
//
// 解法：两层职责互斥的客户端 + 事务内全局 prisma 守卫。
//   - prismaTxBase（prisma-base.ts）：仅派生、【无】hook → runScopedTx 的 $transaction 走它，
//       tx.xx 操作干净；activate* 同连接手动隔离，原子性保持。
//   - prisma（本文件）：业务查询单例。
//       · 阶段 1（当前）= withScopedTxGuard(prismaTxBase)：仅加「事务内禁用全局 prisma」守卫，无 RLS 注入。
//         守卫 hook 只「抛错或直通」、【绝不开数组事务】→ 对裸 prisma.$transaction(async tx=>) 零副作用，可安全挂。
//       · 阶段 2.5（待）= withRlsInjection(prismaTxBase)：守卫 + 非事务 query 按 ALS 自动注入 set_config。
//         **硬依赖（必须先满足才能切）**：全仓裸交互/数组事务（`prisma.$transaction(async tx=>)` 与
//         `prisma.$transaction([...])`）必须【全部】收敛到 runScopedTx（走无 hook 的 prismaTxBase）。否则
//         flag-on 时 withRlsInjection 的 hook 会对裸事务内的 tx.xx 开 base.$transaction([...]) 偷另一条连接 →
//         破坏外层事务原子性（spike 场景 13 / lessons #195、#203）。阶段 2 仅收敛了【请求路径单 org】事务，
//         **尚有 user-transfer / franchise-agreement / class-levels / period-transfer(reseq/repair) / system-config /
//         release-pending + admin/dev-test 端点共约 13 处裸交互/数组事务未收敛**（归阶段 3 bypass）→
//         **阶段 3 必须先于阶段 2.5**（修正了 plan 原排序 2.5→3 的倒置）。
//       守卫作用：runScopedTx 内（ALS inScopedTx=true）误用全局 prisma.xx 直接抛错 →
//       从机制上同时杜绝「旁路」和「原子性逃逸」，逼迫改用 tx.xx。
//
// ⚠️ 业务 service 一律 import { prisma }。守卫只拦「事务内」的全局调用，正常请求路径零影响。

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined;
};

/**
 * 业务查询单例。
 * 阶段 1（当前）== withScopedTxGuard(prismaTxBase)（守卫 only，对裸事务零副作用）。
 * 阶段 2.5（待，硬依赖全仓裸交互/数组事务收敛后）改为 withRlsInjection(prismaTxBase)。
 */
export const prisma = globalForPrisma.prisma ?? withScopedTxGuard(prismaTxBase);

if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = prisma;

// runScopedTx 内部需要无守卫/无注入的基座做 $transaction。从 prisma-base 透传，避免业务多记一个 import 来源。
export { prismaTxBase };
