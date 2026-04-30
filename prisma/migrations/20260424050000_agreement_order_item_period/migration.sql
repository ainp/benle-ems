-- Phase 4 批次 4：Agreement 关联 OrderItemPeriod（一期一合同）

ALTER TABLE "agreements" ADD COLUMN "orderItemPeriodId" TEXT;

CREATE INDEX "agreements_orderItemPeriodId_idx" ON "agreements"("orderItemPeriodId");

ALTER TABLE "agreements" ADD CONSTRAINT "agreements_orderItemPeriodId_fkey"
  FOREIGN KEY ("orderItemPeriodId") REFERENCES "order_item_periods"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;
