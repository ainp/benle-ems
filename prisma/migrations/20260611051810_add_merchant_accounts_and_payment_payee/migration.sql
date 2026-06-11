-- AlterTable
ALTER TABLE "payments" ADD COLUMN     "payeeAccountId" TEXT,
ADD COLUMN     "payeeCampusId" TEXT,
ADD COLUMN     "payeeOrgId" TEXT;

-- CreateTable
CREATE TABLE "merchant_accounts" (
    "id" TEXT NOT NULL,
    "campusId" TEXT NOT NULL,
    "organizationId" VARCHAR(50),
    "channel" VARCHAR(30) NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "status" INTEGER NOT NULL DEFAULT 1,
    "credentialRef" VARCHAR(100),
    "weight" INTEGER,
    "dailyLimitCents" INTEGER,
    "monthlyLimitCents" INTEGER,
    "qrImageUrl" VARCHAR(500),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "merchant_accounts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "merchant_accounts_organizationId_channel_status_idx" ON "merchant_accounts"("organizationId", "channel", "status");

-- CreateIndex
CREATE INDEX "merchant_accounts_campusId_idx" ON "merchant_accounts"("campusId");

-- CreateIndex
CREATE INDEX "payments_payeeAccountId_idx" ON "payments"("payeeAccountId");

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_payeeAccountId_fkey" FOREIGN KEY ("payeeAccountId") REFERENCES "merchant_accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "merchant_accounts" ADD CONSTRAINT "merchant_accounts_campusId_fkey" FOREIGN KEY ("campusId") REFERENCES "campuses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
