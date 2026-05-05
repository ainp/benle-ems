-- AlterTable: SKU 价格 nullable 化（支持单档销售）+ 可售校区白名单
ALTER TABLE "course_skus"
  ALTER COLUMN "price" DROP NOT NULL,
  ADD COLUMN "availableCampusIds" JSONB;

-- AlterTable: 期模板学费/教材金额 nullable 化（与 SKU 顶层档位联动）
ALTER TABLE "course_sku_period_templates"
  ALTER COLUMN "tuition" DROP NOT NULL,
  ALTER COLUMN "textbookPrice" DROP NOT NULL,
  ALTER COLUMN "textbookPrice" DROP DEFAULT;
