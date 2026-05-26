import { PrismaClient } from "@prisma/client";
import { withOrgDerivation } from "./prisma-org-extension";

// ── M2.6 阶段 1 — RLS 底层基座（叶子模块，打破循环依赖）──────────────────────
// 为什么单独成文件：阶段 2.5 把 prisma 改为 withRlsInjection(prismaTxBase) 时，
//   prisma.ts → prisma-rls-context.ts（取 withRlsInjection/withScopedTxGuard）
//   prisma-rls-context.ts → 取 prismaTxBase
// 若 prismaTxBase 留在 prisma.ts 就成环（按入口顺序会触发 TDZ ReferenceError）。
// 把它下沉到本叶子模块：prisma-base ← {prisma-rls-context, prisma}，无回边 → 无环。
//
// ⚠️ prismaTxBase 仅派生 organizationId、【不含】RLS 注入 hook、【不含】事务守卫。
//    职责：① runScopedTx 的 $transaction 走它（tx.xx 操作干净、不触发守卫/注入，手动 activate 保隔离与原子性）
//          ② prisma.ts 以它为基座组装业务查询单例 prisma
//    【严禁】业务 service 直接 import prismaTxBase 做查询（无 RLS 隔离、无事务守卫）；查询一律用 @/lib/prisma 的 prisma。

const globalForBase = globalThis as unknown as {
  prismaTxBase: PrismaClient | undefined;
};

function makeTxBase(): PrismaClient {
  const base = new PrismaClient({
    log: process.env.NODE_ENV === "development" ? ["query", "error", "warn"] : ["error"],
  });
  return withOrgDerivation(base);
}

export const prismaTxBase = globalForBase.prismaTxBase ?? makeTxBase();

if (process.env.NODE_ENV !== "production") globalForBase.prismaTxBase = prismaTxBase;
