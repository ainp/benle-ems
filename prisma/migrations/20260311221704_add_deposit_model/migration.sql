-- AlterTable
ALTER TABLE "orders" ADD COLUMN     "depositPrice" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "deposits" (
    "id" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "campusId" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "status" INTEGER NOT NULL DEFAULT 1,
    "remark" VARCHAR(500),
    "appliedOrderId" TEXT,
    "appliedAt" TIMESTAMP(3),
    "refundedAt" TIMESTAMP(3),
    "createdById" VARCHAR(100),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "deposits_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "deposits_studentId_idx" ON "deposits"("studentId");

-- CreateIndex
CREATE INDEX "deposits_campusId_idx" ON "deposits"("campusId");

-- CreateIndex
CREATE INDEX "deposits_status_idx" ON "deposits"("status");

-- AddForeignKey
ALTER TABLE "deposits" ADD CONSTRAINT "deposits_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "students"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "deposits" ADD CONSTRAINT "deposits_campusId_fkey" FOREIGN KEY ("campusId") REFERENCES "campuses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "deposits" ADD CONSTRAINT "deposits_appliedOrderId_fkey" FOREIGN KEY ("appliedOrderId") REFERENCES "orders"("id") ON DELETE SET NULL ON UPDATE CASCADE;
