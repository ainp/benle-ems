-- 课程绑定教材：下单时按 period/baseUnitPeriod 自动带出教材份数
ALTER TABLE "courses" ADD COLUMN "textbookGoodsId" TEXT;
ALTER TABLE "courses" ADD COLUMN "baseUnitPeriod" INTEGER;

ALTER TABLE "courses"
  ADD CONSTRAINT "courses_textbookGoodsId_fkey"
  FOREIGN KEY ("textbookGoodsId") REFERENCES "goods"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

CREATE INDEX "courses_textbookGoodsId_idx" ON "courses"("textbookGoodsId");
