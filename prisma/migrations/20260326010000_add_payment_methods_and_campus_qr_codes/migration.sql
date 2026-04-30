-- 扩展 Payment 模型：支付方式 + 线下凭证 + 财务审核
ALTER TABLE "payments" ADD COLUMN "payMethod" VARCHAR(20);
ALTER TABLE "payments" ADD COLUMN "subChannel" VARCHAR(30);
ALTER TABLE "payments" ADD COLUMN "proofImages" JSONB;
ALTER TABLE "payments" ADD COLUMN "proofRemark" TEXT;
ALTER TABLE "payments" ADD COLUMN "reviewStatus" INT NOT NULL DEFAULT 0;
ALTER TABLE "payments" ADD COLUMN "reviewerId" TEXT;
ALTER TABLE "payments" ADD COLUMN "reviewComment" TEXT;
ALTER TABLE "payments" ADD COLUMN "reviewTime" TIMESTAMPTZ;

-- reviewer 外键
ALTER TABLE "payments" ADD CONSTRAINT "payments_reviewerId_fkey" FOREIGN KEY ("reviewerId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- 校区应急码
CREATE TABLE "campus_qr_codes" (
    "id" TEXT NOT NULL,
    "campusId" TEXT NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "imageUrl" VARCHAR(500) NOT NULL,
    "sortOrder" INT NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "campus_qr_codes_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "campus_qr_codes_campusId_idx" ON "campus_qr_codes"("campusId");

ALTER TABLE "campus_qr_codes" ADD CONSTRAINT "campus_qr_codes_campusId_fkey" FOREIGN KEY ("campusId") REFERENCES "campuses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
