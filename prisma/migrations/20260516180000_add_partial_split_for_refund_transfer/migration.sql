-- 已消耗课时订单 退费/转期完善（Phase 7）
-- 业务需求：
--   1) refundType=2 按期退费：去掉 consumedHours>0 硬守卫，支持按未消耗比例折算（rolling + multi-seasonal 共用一套）
--   2) 转期 same/upgrade/downgrade：支持已消耗课时的拆期补满
--      - 原期保留已消耗部分（periodHours 缩水到 consumedHours）
--      - 新建"补满期"承载满课时（迁移 + 补差）
--   3) 退期 = 退班：审批通过后自动退出该期已加入班级
--
-- 字段全部可空，无回填风险，向后兼容（PeriodTransfer.splitMode 默认 'whole'）

-- ============================================================
-- 1. order_item_periods 新增拆期审计字段
-- ============================================================

ALTER TABLE "order_item_periods"
  ADD COLUMN IF NOT EXISTS "originPeriodHours" INT;

ALTER TABLE "order_item_periods"
  ADD COLUMN IF NOT EXISTS "splitFromTransferAt" TIMESTAMP(3);

ALTER TABLE "order_item_periods"
  ADD COLUMN IF NOT EXISTS "transferredFromPeriodId" TEXT;

CREATE INDEX IF NOT EXISTS "order_item_periods_transferredFromPeriodId_idx"
  ON "order_item_periods" ("transferredFromPeriodId");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'order_item_periods_transferredFromPeriodId_fkey'
  ) THEN
    ALTER TABLE "order_item_periods"
      ADD CONSTRAINT "order_item_periods_transferredFromPeriodId_fkey"
      FOREIGN KEY ("transferredFromPeriodId")
      REFERENCES "order_item_periods"("id")
      ON DELETE SET NULL
      ON UPDATE CASCADE;
  END IF;
END $$;

-- ============================================================
-- 2. period_transfers 新增拆期模式字段
-- ============================================================

ALTER TABLE "period_transfers"
  ADD COLUMN IF NOT EXISTS "splitMode" VARCHAR(20) NOT NULL DEFAULT 'whole';

ALTER TABLE "period_transfers"
  ADD COLUMN IF NOT EXISTS "consumedHoursAtSplit" INT;

ALTER TABLE "period_transfers"
  ADD COLUMN IF NOT EXISTS "newPeriodId" TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS "period_transfers_newPeriodId_key"
  ON "period_transfers" ("newPeriodId");

CREATE INDEX IF NOT EXISTS "period_transfers_splitMode_idx"
  ON "period_transfers" ("splitMode");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'period_transfers_newPeriodId_fkey'
  ) THEN
    ALTER TABLE "period_transfers"
      ADD CONSTRAINT "period_transfers_newPeriodId_fkey"
      FOREIGN KEY ("newPeriodId")
      REFERENCES "order_item_periods"("id")
      ON DELETE SET NULL
      ON UPDATE CASCADE;
  END IF;
END $$;
