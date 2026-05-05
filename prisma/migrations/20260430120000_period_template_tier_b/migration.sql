-- AlterTable: 期模板增加优惠档（B 档）字段
-- 标准档（priceTier=1）：tuition / textbookPrice
-- 优惠档（priceTier=2）：tuitionB / textbookPriceB（null = 同标准档）
ALTER TABLE "course_sku_period_templates"
  ADD COLUMN "tuitionB" INTEGER,
  ADD COLUMN "textbookPriceB" INTEGER;
