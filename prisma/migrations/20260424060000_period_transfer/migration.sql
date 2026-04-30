-- Phase 6：学员转期 + 升档 SKU

-- 1) CourseSku.kind (normal / transfer_upgrade)
ALTER TABLE "course_skus" ADD COLUMN "kind" VARCHAR(20) NOT NULL DEFAULT 'normal';

-- 2) PeriodTransfer 表
CREATE TABLE "period_transfers" (
    "id" TEXT NOT NULL,
    "fromPeriodId" TEXT NOT NULL,
    "fromSeason" VARCHAR(20) NOT NULL,
    "fromSeasonYear" INTEGER NOT NULL,
    "fromClassId" TEXT,
    "toSeason" VARCHAR(20) NOT NULL,
    "toSeasonYear" INTEGER NOT NULL,
    "toClassId" TEXT,
    "transferKind" VARCHAR(20) NOT NULL,
    "status" VARCHAR(20) NOT NULL DEFAULT 'active',
    "upgradeOrderId" TEXT,
    "operatorId" TEXT,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "period_transfers_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "period_transfers_fromPeriodId_idx" ON "period_transfers"("fromPeriodId");
CREATE INDEX "period_transfers_upgradeOrderId_idx" ON "period_transfers"("upgradeOrderId");
CREATE INDEX "period_transfers_status_idx" ON "period_transfers"("status");

ALTER TABLE "period_transfers" ADD CONSTRAINT "period_transfers_fromPeriodId_fkey"
  FOREIGN KEY ("fromPeriodId") REFERENCES "order_item_periods"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "period_transfers" ADD CONSTRAINT "period_transfers_upgradeOrderId_fkey"
  FOREIGN KEY ("upgradeOrderId") REFERENCES "orders"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "period_transfers" ADD CONSTRAINT "period_transfers_operatorId_fkey"
  FOREIGN KEY ("operatorId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
