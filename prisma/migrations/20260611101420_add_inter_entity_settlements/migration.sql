-- CreateTable
CREATE TABLE "inter_entity_settlements" (
    "id" TEXT NOT NULL,
    "organizationId" VARCHAR(50),
    "payeeCampusId" TEXT NOT NULL,
    "oweToCampusId" TEXT NOT NULL,
    "paymentId" TEXT,
    "refundId" TEXT,
    "direction" INTEGER NOT NULL DEFAULT 1,
    "amountCents" INTEGER NOT NULL,
    "channel" VARCHAR(30) NOT NULL,
    "periodMonth" VARCHAR(7) NOT NULL,
    "status" INTEGER NOT NULL DEFAULT 1,
    "settledAt" TIMESTAMP(3),
    "note" VARCHAR(500),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "inter_entity_settlements_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "inter_entity_settlements_organizationId_periodMonth_status_idx" ON "inter_entity_settlements"("organizationId", "periodMonth", "status");

-- CreateIndex
CREATE INDEX "inter_entity_settlements_payeeCampusId_oweToCampusId_period_idx" ON "inter_entity_settlements"("payeeCampusId", "oweToCampusId", "periodMonth");

-- CreateIndex
CREATE UNIQUE INDEX "uq_inter_settlement_payment_dir" ON "inter_entity_settlements"("paymentId", "direction");

-- CreateIndex
CREATE UNIQUE INDEX "uq_inter_settlement_refund" ON "inter_entity_settlements"("refundId");
