-- 优惠政策 v2（招新/续费 + 校区档位 + 续费阶梯 + 年报显式标记）
-- 详细规划：tasks/plan_discount_policy_v2.md
--
-- 变更总览：
--   1) discount_policies +valueB +businessType +eligibilityRule  (zero data loss)
--   2) 新建 discount_policy_tiers 子表（仅 type=3 续费阶梯使用）
--   3) course_skus +isAnnualPlan（默认 false，后续 admin 回填）
--   4) orders +businessType +businessTypeOverride +overrideBy/At/Reason（默认 'new'/false）
--   5) 新建 system_configs 表 + 2 条默认续费门槛（rolling=40, seasonal=30）
--
-- 全部字段可空或带默认值，对存量数据零破坏。

-- ============================================================
-- 1. discount_policies 扩展字段
-- ============================================================
ALTER TABLE "discount_policies"
  ADD COLUMN IF NOT EXISTS "valueB" INT;

ALTER TABLE "discount_policies"
  ADD COLUMN IF NOT EXISTS "businessType" VARCHAR(10) NOT NULL DEFAULT 'new';

ALTER TABLE "discount_policies"
  ADD COLUMN IF NOT EXISTS "eligibilityRule" JSONB;

CREATE INDEX IF NOT EXISTS "discount_policies_businessType_idx"
  ON "discount_policies" ("businessType");

-- ============================================================
-- 2. discount_policy_tiers 子表
-- ============================================================
CREATE TABLE IF NOT EXISTS "discount_policy_tiers" (
  "id"        TEXT PRIMARY KEY,
  "policyId"  TEXT NOT NULL,
  "priceTier" INT NOT NULL,
  "minHours"  INT NOT NULL,
  "maxHours"  INT,
  "value"     INT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS "discount_policy_tiers_policyId_idx"
  ON "discount_policy_tiers" ("policyId");

CREATE UNIQUE INDEX IF NOT EXISTS "uq_policy_tier_lower"
  ON "discount_policy_tiers" ("policyId", "priceTier", "minHours");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'discount_policy_tiers_policyId_fkey'
  ) THEN
    ALTER TABLE "discount_policy_tiers"
      ADD CONSTRAINT "discount_policy_tiers_policyId_fkey"
      FOREIGN KEY ("policyId")
      REFERENCES "discount_policies"("id")
      ON DELETE CASCADE
      ON UPDATE CASCADE;
  END IF;
END $$;

-- ============================================================
-- 3. course_skus.isAnnualPlan
-- ============================================================
ALTER TABLE "course_skus"
  ADD COLUMN IF NOT EXISTS "isAnnualPlan" BOOLEAN NOT NULL DEFAULT FALSE;

-- ============================================================
-- 4. orders 业务类型 + 覆盖审计字段
-- ============================================================
ALTER TABLE "orders"
  ADD COLUMN IF NOT EXISTS "businessType" VARCHAR(10) NOT NULL DEFAULT 'new';

ALTER TABLE "orders"
  ADD COLUMN IF NOT EXISTS "businessTypeOverride" BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE "orders"
  ADD COLUMN IF NOT EXISTS "businessTypeOverrideById" TEXT;

ALTER TABLE "orders"
  ADD COLUMN IF NOT EXISTS "businessTypeOverrideAt" TIMESTAMP(3);

ALTER TABLE "orders"
  ADD COLUMN IF NOT EXISTS "businessTypeOverrideReason" TEXT;

CREATE INDEX IF NOT EXISTS "orders_businessType_idx"
  ON "orders" ("businessType");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'orders_businessTypeOverrideById_fkey'
  ) THEN
    ALTER TABLE "orders"
      ADD CONSTRAINT "orders_businessTypeOverrideById_fkey"
      FOREIGN KEY ("businessTypeOverrideById")
      REFERENCES "users"("id")
      ON DELETE SET NULL
      ON UPDATE CASCADE;
  END IF;
END $$;

-- ============================================================
-- 5. system_configs 表 + 默认续费门槛
-- ============================================================
CREATE TABLE IF NOT EXISTS "system_configs" (
  "key"         VARCHAR(100) PRIMARY KEY,
  "value"       TEXT NOT NULL,
  "description" TEXT,
  "updatedById" TEXT,
  "updatedAt"   TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "createdAt"   TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

INSERT INTO "system_configs" ("key", "value", "description")
VALUES
  ('renew_threshold_rolling', '40', '续费资格门槛：同 CourseCategory 下 rolling SKU 的历史已购课时累计达此值即激活续费资格（可与 seasonal 门槛 OR 关系任一满足）'),
  ('renew_threshold_seasonal', '30', '续费资格门槛：同 CourseCategory 下 multi-seasonal SKU 的历史已购课时累计达此值即激活续费资格（可与 rolling 门槛 OR 关系任一满足）')
ON CONFLICT ("key") DO NOTHING;

-- ============================================================
-- 6. 对齐 Prisma @updatedAt 语义：updatedAt 列不应带 DEFAULT
--    （应用层在 UPDATE 时手动设置；新建表时 DEFAULT 让插入更便利但与 Prisma 自动检测不一致）
-- ============================================================
ALTER TABLE "discount_policy_tiers" ALTER COLUMN "updatedAt" DROP DEFAULT;
ALTER TABLE "system_configs" ALTER COLUMN "updatedAt" DROP DEFAULT;
