-- CreateTable
CREATE TABLE "holidays" (
    "id" TEXT NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "startDate" DATE NOT NULL,
    "endDate" DATE NOT NULL,
    "level" INTEGER NOT NULL,
    "year" INTEGER NOT NULL,
    "campusId" TEXT,
    "remark" TEXT,
    "sort" INTEGER NOT NULL DEFAULT 0,
    "status" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "holidays_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "holidays_year_idx" ON "holidays"("year");
CREATE INDEX "holidays_campusId_idx" ON "holidays"("campusId");
CREATE INDEX "holidays_startDate_endDate_idx" ON "holidays"("startDate", "endDate");

-- AddForeignKey
ALTER TABLE "holidays" ADD CONSTRAINT "holidays_campusId_fkey" FOREIGN KEY ("campusId") REFERENCES "campuses"("id") ON DELETE SET NULL ON UPDATE CASCADE;
