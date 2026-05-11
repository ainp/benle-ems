-- 补齐 init 迁移之后漏跑的 homeworks schema 变更
-- 背景: dev 用 prisma db push 同步过这些字段；prod 走 migrate deploy 未拿到对应迁移
-- 影响范围: 0 行(prod homeworks 当前无数据), 可直接 NOT NULL, 无需 backfill

-- AlterTable
ALTER TABLE "homeworks" ADD COLUMN "creatorId" TEXT NOT NULL;
ALTER TABLE "homeworks" ADD COLUMN "contentFormat" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "homeworks" ADD COLUMN "deletedAt" TIMESTAMP(3);
ALTER TABLE "homeworks" ADD COLUMN "requireText" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "homeworks" ADD COLUMN "requireImage" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "homeworks" ADD COLUMN "requireAudio" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "homeworks" ADD COLUMN "requireVideo" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "homeworks" ALTER COLUMN "status" SET DEFAULT 1;

-- CreateIndex
CREATE INDEX "homeworks_creatorId_idx" ON "homeworks"("creatorId");

-- AddForeignKey
ALTER TABLE "homeworks" ADD CONSTRAINT "homeworks_creatorId_fkey" FOREIGN KEY ("creatorId") REFERENCES "users"("id") ON UPDATE CASCADE ON DELETE RESTRICT;
