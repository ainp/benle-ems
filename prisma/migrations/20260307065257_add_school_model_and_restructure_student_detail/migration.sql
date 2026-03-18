/*
  Warnings:

  - You are about to drop the column `highSchool` on the `student_details` table. All the data in the column will be lost.
  - You are about to drop the column `middleSchool` on the `student_details` table. All the data in the column will be lost.
  - You are about to drop the column `nurserySchool` on the `student_details` table. All the data in the column will be lost.
  - You are about to drop the column `primarySchool` on the `student_details` table. All the data in the column will be lost.

*/
-- AlterTable
ALTER TABLE "student_details" DROP COLUMN "highSchool",
DROP COLUMN "middleSchool",
DROP COLUMN "nurserySchool",
DROP COLUMN "primarySchool",
ADD COLUMN     "schoolClass" VARCHAR(100),
ADD COLUMN     "schoolId" VARCHAR(50);

-- CreateTable
CREATE TABLE "schools" (
    "id" TEXT NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "address" VARCHAR(500),
    "sort" INTEGER NOT NULL DEFAULT 0,
    "campusId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "schools_pkey" PRIMARY KEY ("id")
);

-- AddForeignKey
ALTER TABLE "schools" ADD CONSTRAINT "schools_campusId_fkey" FOREIGN KEY ("campusId") REFERENCES "campuses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "student_details" ADD CONSTRAINT "student_details_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "schools"("id") ON DELETE SET NULL ON UPDATE CASCADE;
