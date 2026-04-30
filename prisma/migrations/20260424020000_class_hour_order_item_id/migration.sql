-- Phase 4 批次 1：ClassHour 增加 orderItemId（用于按期定位 OrderItemPeriod）

ALTER TABLE "class_hours" ADD COLUMN "orderItemId" TEXT;

CREATE INDEX "class_hours_orderItemId_idx" ON "class_hours"("orderItemId");

ALTER TABLE "class_hours" ADD CONSTRAINT "class_hours_orderItemId_fkey"
  FOREIGN KEY ("orderItemId") REFERENCES "order_items"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;
