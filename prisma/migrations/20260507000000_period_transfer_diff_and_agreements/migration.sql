-- 转期 v2.0：差价支持 + 合同作废重签 + 退差 Refund 关联
--
-- 业务背景（来自 2026-05-07 用户需求）：
--   1. 春↔秋 / 寒↔暑 互转免费（same，现状已支持）
--   2. 寒/暑 → 春/秋 需补差价（upgrade，差价金额需系统锁定到补差订单）
--   3. 春/秋 → 寒/暑 需退差价（downgrade，原现状直接 settle 不退钱 = 资金漏 bug，本次修复）
--   4. 差价口径：(toUnit - fromUnit) × periodHours，单价 = OrderItemPeriod.tuition / periodHours
--   5. 合同处理：作废旧合同 + 生成新合同（家长重签）

-- 1) PeriodTransfer 加 4 字段
ALTER TABLE "period_transfers" ADD COLUMN IF NOT EXISTS "priceDeltaCents" INTEGER DEFAULT 0;
ALTER TABLE "period_transfers" ADD COLUMN IF NOT EXISTS "refundId" TEXT;
ALTER TABLE "period_transfers" ADD COLUMN IF NOT EXISTS "voidedAgreementIds" JSONB;
ALTER TABLE "period_transfers" ADD COLUMN IF NOT EXISTS "newAgreementIds" JSONB;

-- 2) refundId 唯一索引（一条 transfer 最多关联一条 Refund）
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_indexes
    WHERE schemaname = 'public' AND indexname = 'period_transfers_refundId_key'
  ) THEN
    CREATE UNIQUE INDEX "period_transfers_refundId_key" ON "period_transfers"("refundId");
  END IF;
END $$;

-- 3) 外键：period_transfers.refundId -> refunds.id
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'period_transfers_refundId_fkey'
  ) THEN
    ALTER TABLE "period_transfers"
      ADD CONSTRAINT "period_transfers_refundId_fkey"
      FOREIGN KEY ("refundId") REFERENCES "refunds"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;
