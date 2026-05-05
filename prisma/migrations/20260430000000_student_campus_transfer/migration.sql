-- CreateTable
CREATE TABLE "student_campus_transfers" (
    "id" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "fromCampusId" TEXT NOT NULL,
    "toCampusId" TEXT NOT NULL,
    "operatorId" TEXT NOT NULL,
    "oldName" VARCHAR(100),
    "newName" VARCHAR(100),
    "pendingOrders" INTEGER NOT NULL DEFAULT 0,
    "remainPeriods" INTEGER NOT NULL DEFAULT 0,
    "reason" VARCHAR(500),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "student_campus_transfers_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "student_campus_transfers_studentId_idx" ON "student_campus_transfers"("studentId");

-- CreateIndex
CREATE INDEX "student_campus_transfers_fromCampusId_idx" ON "student_campus_transfers"("fromCampusId");

-- CreateIndex
CREATE INDEX "student_campus_transfers_toCampusId_idx" ON "student_campus_transfers"("toCampusId");

-- CreateIndex
CREATE INDEX "student_campus_transfers_operatorId_idx" ON "student_campus_transfers"("operatorId");

-- AddForeignKey
ALTER TABLE "student_campus_transfers" ADD CONSTRAINT "student_campus_transfers_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "students"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "student_campus_transfers" ADD CONSTRAINT "student_campus_transfers_fromCampusId_fkey" FOREIGN KEY ("fromCampusId") REFERENCES "campuses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "student_campus_transfers" ADD CONSTRAINT "student_campus_transfers_toCampusId_fkey" FOREIGN KEY ("toCampusId") REFERENCES "campuses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "student_campus_transfers" ADD CONSTRAINT "student_campus_transfers_operatorId_fkey" FOREIGN KEY ("operatorId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
