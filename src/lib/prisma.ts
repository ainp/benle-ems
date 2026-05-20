import { PrismaClient } from "@prisma/client";
import { withOrgDerivation } from "./prisma-org-extension";

// Prisma Client 单例模式
// 开发环境防止热重载创建多个连接
//
// M1.1 起：默认套 organizationId 自动派生 Extension（12 表 create/createMany/upsert 自动回填）
// 类型用 ReturnType<typeof withOrgDerivation> 保持全仓 import 形态不变

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined;
};

function makePrisma(): PrismaClient {
  const base = new PrismaClient({
    log: process.env.NODE_ENV === "development" ? ["query", "error", "warn"] : ["error"],
  });
  return withOrgDerivation(base);
}

export const prisma = globalForPrisma.prisma ?? makePrisma();

if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = prisma;
