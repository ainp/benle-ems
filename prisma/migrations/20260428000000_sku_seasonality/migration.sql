-- 双 SKU 体系（seasonal 分季节 / rolling 不分季节滚动）
ALTER TABLE "course_skus" ADD COLUMN "seasonality" VARCHAR(20) NOT NULL DEFAULT 'seasonal';

-- OrderItemPeriod.season / seasonYear 改为可空（rolling SKU 期次无需季节）
ALTER TABLE "order_item_periods" ALTER COLUMN "season" DROP NOT NULL;
ALTER TABLE "order_item_periods" ALTER COLUMN "seasonYear" DROP NOT NULL;
