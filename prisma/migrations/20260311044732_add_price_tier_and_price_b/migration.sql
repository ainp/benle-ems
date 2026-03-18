-- AlterTable
ALTER TABLE "campuses" ADD COLUMN     "priceTier" INTEGER NOT NULL DEFAULT 1;

-- AlterTable
ALTER TABLE "course_skus" ADD COLUMN     "priceB" INTEGER;
