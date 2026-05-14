-- 一次性消除 dev/prod schema 漂移（lessons #139 收尾）
-- 全部使用幂等 SQL（IF NOT EXISTS / DO BLOCK），dev 已是目标态可全部跳过，prod 实际生效
-- 时区类改动用 USING ... AT TIME ZONE 'UTC' 避免 session timezone 引发数据偏移

-- ============================================================================
-- P1: homework_students 缺 4 字段（教师批改作业链路下一步必触发）
-- ============================================================================
ALTER TABLE "homework_students" ADD COLUMN IF NOT EXISTS "gradedAt" TIMESTAMP(3);
ALTER TABLE "homework_students" ADD COLUMN IF NOT EXISTS "gradedBy" TEXT;
ALTER TABLE "homework_students" ADD COLUMN IF NOT EXISTS "status" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "homework_students" ADD COLUMN IF NOT EXISTS "submittedAt" TIMESTAMP(3);

DO $$ BEGIN
    ALTER TABLE "homework_students"
        ADD CONSTRAINT "homework_students_gradedBy_fkey"
        FOREIGN KEY ("gradedBy") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- ============================================================================
-- P2: users 微信字段唯一性反转为普通索引（按 schema 走，允许同 unionId 多 users）
-- ============================================================================
ALTER TABLE "users" DROP CONSTRAINT IF EXISTS "users_wechatMiniOpenId_key";
ALTER TABLE "users" DROP CONSTRAINT IF EXISTS "users_wechatUnionId_key";
CREATE INDEX IF NOT EXISTS "users_wechatMiniOpenId_idx" ON "users"("wechatMiniOpenId");
CREATE INDEX IF NOT EXISTS "users_wechatUnionId_idx" ON "users"("wechatUnionId");

-- ============================================================================
-- P3-A: classes.deduct 默认值 1 → 2
-- ============================================================================
ALTER TABLE "classes" ALTER COLUMN "deduct" SET DEFAULT 2;

-- ============================================================================
-- P3-B: campus_qr_codes 时区字段 timestamptz(3) → timestamp(3)
-- USING AT TIME ZONE 'UTC' 防御 session timezone 漂移；prod 现 session=UTC 安全无偏移
-- ============================================================================
ALTER TABLE "campus_qr_codes"
  ALTER COLUMN "createdAt" TYPE TIMESTAMP(3) USING "createdAt" AT TIME ZONE 'UTC';
ALTER TABLE "campus_qr_codes"
  ALTER COLUMN "updatedAt" TYPE TIMESTAMP(3) USING "updatedAt" AT TIME ZONE 'UTC';

-- ============================================================================
-- P3-C: payments.reviewTime timestamptz → timestamp(3)
-- ============================================================================
ALTER TABLE "payments"
  ALTER COLUMN "reviewTime" TYPE TIMESTAMP(3) USING "reviewTime" AT TIME ZONE 'UTC';
