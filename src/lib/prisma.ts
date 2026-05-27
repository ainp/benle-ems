import { PrismaClient } from "@prisma/client";
import { prismaTxBase } from "./prisma-base";
import { withRlsInjection } from "./prisma-rls-context";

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
//       · 阶段 1（历史）= withScopedTxGuard(prismaTxBase)：仅加「事务内禁用全局 prisma」守卫，无 RLS 注入。
//       · 阶段 2.5（当前）= withRlsInjection(prismaTxBase)：守卫 + 非事务 query 按 ALS 上下文自动注入
//         set_config（withRlsInjection 内首行即含守卫）。**硬依赖**：阶段 2 已把全仓 89 处交互事务收敛到
//         runScopedTx（走 prismaTxBase 无 hook，不被偷连接破坏原子性），故现在可安全全局挂载。
//       守卫作用：runScopedTx 内（ALS inScopedTx=true）误用全局 prisma.xx 直接抛错 →
//       从机制上同时杜绝「旁路」和「原子性逃逸」，逼迫改用 tx.xx。
//
// ⚠️ flag-off（ENABLE_RLS=false，prod 默认）下 withRlsInjection 守卫后即 `return query(args)`，与
//    withScopedTxGuard 字节级等价 → 零行为变化；隔离注入仅在 rlsEnabled() 为真（阶段 5 影子模式起）才激活。
// ⚠️ 业务 service 一律 import { prisma }。守卫只拦「事务内」的全局调用，正常请求路径零影响。

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined;
};

/**
 * 业务查询单例。
 * 阶段 2.5（当前）== withRlsInjection(prismaTxBase)：守卫 + 非事务 query 按 ALS 上下文自动注入。
 * （阶段 1 历史为 withScopedTxGuard 纯守卫，阶段 2 交互事务收敛完成后此处升级为注入版。）
 */
export const prisma = globalForPrisma.prisma ?? withRlsInjection(prismaTxBase);

if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = prisma;

// runScopedTx 内部需要无守卫/无注入的基座做 $transaction。从 prisma-base 透传，避免业务多记一个 import 来源。
export { prismaTxBase };
