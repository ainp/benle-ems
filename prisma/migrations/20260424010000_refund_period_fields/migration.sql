-- 补丁：Refund 表对齐课时退款 schema（开发期 db push 过，但生产未 migrate）
-- 所有字段用 IF NOT EXISTS 保证幂等

ALTER TABLE "refunds" ADD COLUMN IF NOT EXISTS "refundType" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "refunds" ADD COLUMN IF NOT EXISTS "studentId" TEXT;
ALTER TABLE "refunds" ADD COLUMN IF NOT EXISTS "courseId" TEXT;
ALTER TABLE "refunds" ADD COLUMN IF NOT EXISTS "campusId" TEXT;
ALTER TABLE "refunds" ADD COLUMN IF NOT EXISTS "refundPeriods" INTEGER;
ALTER TABLE "refunds" ADD COLUMN IF NOT EXISTS "plan" JSONB;

ALTER TABLE "refunds" ADD COLUMN IF NOT EXISTS "approvalStatus" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "refunds" ADD COLUMN IF NOT EXISTS "approverId" TEXT;
ALTER TABLE "refunds" ADD COLUMN IF NOT EXISTS "approvedAt" TIMESTAMP(3);
ALTER TABLE "refunds" ADD COLUMN IF NOT EXISTS "approveComment" TEXT;

ALTER TABLE "refunds" ADD COLUMN IF NOT EXISTS "operatorId" TEXT;

-- paymentId 允许为 NULL（课时退款场景不一定有 payment）
ALTER TABLE "refunds" ALTER COLUMN "paymentId" DROP NOT NULL;
ALTER TABLE "refunds" ALTER COLUMN "refundPrice" SET DEFAULT 0;

-- Indexes (IF NOT EXISTS 防重建)
CREATE INDEX IF NOT EXISTS "refunds_studentId_idx" ON "refunds"("studentId");
CREATE INDEX IF NOT EXISTS "refunds_courseId_idx" ON "refunds"("courseId");
CREATE INDEX IF NOT EXISTS "refunds_campusId_idx" ON "refunds"("campusId");
CREATE INDEX IF NOT EXISTS "refunds_approvalStatus_idx" ON "refunds"("approvalStatus");

-- Foreign keys — 无条件 DROP 再 ADD，幂等
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'refunds_studentId_fkey') THEN
    ALTER TABLE "refunds" ADD CONSTRAINT "refunds_studentId_fkey"
      FOREIGN KEY ("studentId") REFERENCES "students"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'refunds_courseId_fkey') THEN
    ALTER TABLE "refunds" ADD CONSTRAINT "refunds_courseId_fkey"
      FOREIGN KEY ("courseId") REFERENCES "courses"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'refunds_campusId_fkey') THEN
    ALTER TABLE "refunds" ADD CONSTRAINT "refunds_campusId_fkey"
      FOREIGN KEY ("campusId") REFERENCES "campuses"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'refunds_approverId_fkey') THEN
    ALTER TABLE "refunds" ADD CONSTRAINT "refunds_approverId_fkey"
      FOREIGN KEY ("approverId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'refunds_operatorId_fkey') THEN
    ALTER TABLE "refunds" ADD CONSTRAINT "refunds_operatorId_fkey"
      FOREIGN KEY ("operatorId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;
