-- 用户停用 + 转岗体系：
-- 1) users 表加 successorUserId（接班人指针，用于历史列表"由 XXX 接手"标签）
-- 2) 新增 user_transfers 表（每次停用的完整审计：操作人、模式、明细、影响条数）

ALTER TABLE "users" ADD COLUMN "successorUserId" TEXT;
ALTER TABLE "users" ADD CONSTRAINT "users_successorUserId_fkey"
  FOREIGN KEY ("successorUserId") REFERENCES "users"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "users_successorUserId_idx" ON "users"("successorUserId");

CREATE TABLE "user_transfers" (
  "id" TEXT NOT NULL,
  "fromUserId" TEXT NOT NULL,
  "operatorId" TEXT NOT NULL,
  "mode" VARCHAR(20) NOT NULL,
  "details" JSONB NOT NULL,
  "totalAffected" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "user_transfers_pkey" PRIMARY KEY ("id")
);
ALTER TABLE "user_transfers" ADD CONSTRAINT "user_transfers_fromUserId_fkey"
  FOREIGN KEY ("fromUserId") REFERENCES "users"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "user_transfers" ADD CONSTRAINT "user_transfers_operatorId_fkey"
  FOREIGN KEY ("operatorId") REFERENCES "users"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "user_transfers_fromUserId_idx" ON "user_transfers"("fromUserId");
CREATE INDEX "user_transfers_createdAt_idx" ON "user_transfers"("createdAt");
