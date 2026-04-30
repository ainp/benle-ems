-- Agreement 模型扩展
ALTER TABLE "agreements" ADD COLUMN "orderItemId" TEXT;
ALTER TABLE "agreements" ADD COLUMN "sequenceNo" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "agreements" ADD COLUMN "studentGender" INTEGER;
ALTER TABLE "agreements" ADD COLUMN "studentBirthday" TIMESTAMP(3);
ALTER TABLE "agreements" ADD COLUMN "studentGrade" VARCHAR(50);
ALTER TABLE "agreements" ADD COLUMN "studentSchool" VARCHAR(200);
ALTER TABLE "agreements" ADD COLUMN "parentAddress" VARCHAR(500);
ALTER TABLE "agreements" ADD COLUMN "parentRelation" VARCHAR(50);
ALTER TABLE "agreements" ADD COLUMN "seasonTag" VARCHAR(50);
ALTER TABLE "agreements" ADD COLUMN "materialFee" INTEGER DEFAULT 0;
ALTER TABLE "agreements" ADD COLUMN "payMethod" VARCHAR(50);
ALTER TABLE "agreements" ADD COLUMN "payTime" TIMESTAMP(3);
ALTER TABLE "agreements" ADD COLUMN "signedAt" TIMESTAMP(3);
ALTER TABLE "agreements" ADD COLUMN "pdfUrl" VARCHAR(500);

-- Agreement 索引
CREATE INDEX "agreements_orderItemId_idx" ON "agreements"("orderItemId");

-- Agreement 外键
ALTER TABLE "agreements" ADD CONSTRAINT "agreements_orderItemId_fkey" FOREIGN KEY ("orderItemId") REFERENCES "order_items"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Campus 合同配置字段
ALTER TABLE "campuses" ADD COLUMN "contractCompanyName" VARCHAR(200);
ALTER TABLE "campuses" ADD COLUMN "contractAddress" VARCHAR(500);
ALTER TABLE "campuses" ADD COLUMN "contractPhone" VARCHAR(50);
ALTER TABLE "campuses" ADD COLUMN "contractLegalRep" VARCHAR(100);
ALTER TABLE "campuses" ADD COLUMN "contractSealUrl" VARCHAR(500);
