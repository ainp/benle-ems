-- Phase 4 批次 3：OrderItemPeriod 增加退费字段

ALTER TABLE "order_item_periods" ADD COLUMN "refundedAt" TIMESTAMP(3);
ALTER TABLE "order_item_periods" ADD COLUMN "refundAmount" INTEGER;
