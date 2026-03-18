-- DropForeignKey
ALTER TABLE "order_items" DROP CONSTRAINT "order_items_courseId_fkey";

-- DropForeignKey
ALTER TABLE "order_items" DROP CONSTRAINT "order_items_skuId_fkey";

-- AlterTable
ALTER TABLE "order_items" ADD COLUMN     "goodsId" TEXT,
ADD COLUMN     "quantity" INTEGER NOT NULL DEFAULT 1,
ALTER COLUMN "courseId" DROP NOT NULL,
ALTER COLUMN "skuId" DROP NOT NULL,
ALTER COLUMN "period" SET DEFAULT 0;

-- CreateTable
CREATE TABLE "goods" (
    "id" TEXT NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "categoryType" VARCHAR(50) NOT NULL DEFAULT 'material',
    "price" INTEGER NOT NULL DEFAULT 0,
    "priceB" INTEGER,
    "description" TEXT,
    "status" INTEGER NOT NULL DEFAULT 1,
    "sort" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "goods_pkey" PRIMARY KEY ("id")
);

-- AddForeignKey
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "courses"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_skuId_fkey" FOREIGN KEY ("skuId") REFERENCES "course_skus"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_goodsId_fkey" FOREIGN KEY ("goodsId") REFERENCES "goods"("id") ON DELETE SET NULL ON UPDATE CASCADE;
