-- 季节+按期教材改造
-- 1) 下线 SPU 级教材绑定（Course.textbookGoodsId / Course.baseUnitPeriod）
-- 2) 新增 CourseSkuPeriodTemplate（SKU 期模板）+ OrderItemPeriod（订单期）
-- 3) Class 增加 season / seasonYear
-- 4) DiscountPolicy 增加 applyTo（tuition/textbook）

-- DropForeignKey
ALTER TABLE "courses" DROP CONSTRAINT "courses_textbookGoodsId_fkey";

-- DropIndex
DROP INDEX "courses_textbookGoodsId_idx";

-- AlterTable
ALTER TABLE "classes" ADD COLUMN     "season" VARCHAR(20),
ADD COLUMN     "seasonYear" INTEGER;

-- AlterTable
ALTER TABLE "courses" DROP COLUMN "baseUnitPeriod",
DROP COLUMN "textbookGoodsId";

-- AlterTable
ALTER TABLE "discount_policies" ADD COLUMN     "applyTo" VARCHAR(20) NOT NULL DEFAULT 'tuition';

-- CreateTable
CREATE TABLE "course_sku_period_templates" (
    "id" TEXT NOT NULL,
    "skuId" TEXT NOT NULL,
    "seqNo" INTEGER NOT NULL,
    "allowedSeasons" VARCHAR(50) NOT NULL,
    "periodHours" INTEGER NOT NULL,
    "tuition" INTEGER NOT NULL,
    "textbookGoodsId" TEXT,
    "textbookPrice" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "course_sku_period_templates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "order_item_periods" (
    "id" TEXT NOT NULL,
    "orderItemId" TEXT NOT NULL,
    "seqNo" INTEGER NOT NULL,
    "season" VARCHAR(20) NOT NULL,
    "seasonYear" INTEGER NOT NULL,
    "periodHours" INTEGER NOT NULL,
    "tuitionOriginal" INTEGER NOT NULL DEFAULT 0,
    "tuitionDiscount" INTEGER NOT NULL DEFAULT 0,
    "tuition" INTEGER NOT NULL DEFAULT 0,
    "textbookGoodsId" TEXT,
    "textbookOriginalPrice" INTEGER NOT NULL DEFAULT 0,
    "textbookPaid" INTEGER NOT NULL DEFAULT 0,
    "textbookRevenueRecognized" BOOLEAN NOT NULL DEFAULT false,
    "textbookRecognizedAt" TIMESTAMP(3),
    "consumedHours" INTEGER NOT NULL DEFAULT 0,
    "classId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "order_item_periods_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "course_sku_period_templates_textbookGoodsId_idx" ON "course_sku_period_templates"("textbookGoodsId");

-- CreateIndex
CREATE UNIQUE INDEX "course_sku_period_templates_skuId_seqNo_key" ON "course_sku_period_templates"("skuId", "seqNo");

-- CreateIndex
CREATE INDEX "order_item_periods_classId_idx" ON "order_item_periods"("classId");

-- CreateIndex
CREATE INDEX "order_item_periods_textbookGoodsId_idx" ON "order_item_periods"("textbookGoodsId");

-- CreateIndex
CREATE INDEX "order_item_periods_season_seasonYear_idx" ON "order_item_periods"("season", "seasonYear");

-- CreateIndex
CREATE UNIQUE INDEX "order_item_periods_orderItemId_seqNo_key" ON "order_item_periods"("orderItemId", "seqNo");

-- CreateIndex
CREATE INDEX "classes_season_seasonYear_idx" ON "classes"("season", "seasonYear");

-- AddForeignKey
ALTER TABLE "course_sku_period_templates" ADD CONSTRAINT "course_sku_period_templates_skuId_fkey" FOREIGN KEY ("skuId") REFERENCES "course_skus"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "course_sku_period_templates" ADD CONSTRAINT "course_sku_period_templates_textbookGoodsId_fkey" FOREIGN KEY ("textbookGoodsId") REFERENCES "goods"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_item_periods" ADD CONSTRAINT "order_item_periods_orderItemId_fkey" FOREIGN KEY ("orderItemId") REFERENCES "order_items"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_item_periods" ADD CONSTRAINT "order_item_periods_textbookGoodsId_fkey" FOREIGN KEY ("textbookGoodsId") REFERENCES "goods"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_item_periods" ADD CONSTRAINT "order_item_periods_classId_fkey" FOREIGN KEY ("classId") REFERENCES "classes"("id") ON DELETE SET NULL ON UPDATE CASCADE;
