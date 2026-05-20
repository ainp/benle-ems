-- M0: 加盟模式底层数据层 — 引入 Organization 运营主体（plan_franchise.md）
-- 新建 5 张表：organizations / franchise_agreements / franchise_settlements / user_organizations / data_export_jobs
-- 给 14 张现有表加 organizationId nullable 列（M0 先 nullable + backfill；M1 切 NOT NULL + 启用 RLS）
-- Campus 与 CourseSku 同时建立 FK 外键到 organizations；其余 12 张业务表纯冗余字段（M1 启用 RLS 时校验一致性）

-- AlterTable
ALTER TABLE "agreements" ADD COLUMN     "organizationId" TEXT;

-- AlterTable
ALTER TABLE "attendances" ADD COLUMN     "organizationId" TEXT;

-- AlterTable
ALTER TABLE "campuses" ADD COLUMN     "organizationId" TEXT;

-- AlterTable
ALTER TABLE "class_hours" ADD COLUMN     "organizationId" TEXT;

-- AlterTable
ALTER TABLE "classes" ADD COLUMN     "organizationId" TEXT;

-- AlterTable
ALTER TABLE "course_skus" ADD COLUMN     "organizationId" TEXT;

-- AlterTable
ALTER TABLE "homeworks" ADD COLUMN     "organizationId" TEXT;

-- AlterTable
ALTER TABLE "leads" ADD COLUMN     "organizationId" TEXT;

-- AlterTable
ALTER TABLE "orders" ADD COLUMN     "organizationId" TEXT;

-- AlterTable
ALTER TABLE "payments" ADD COLUMN     "organizationId" TEXT;

-- AlterTable
ALTER TABLE "refunds" ADD COLUMN     "organizationId" TEXT;

-- AlterTable
ALTER TABLE "schedules" ADD COLUMN     "organizationId" TEXT;

-- AlterTable
ALTER TABLE "students" ADD COLUMN     "organizationId" TEXT;

-- AlterTable
ALTER TABLE "visits" ADD COLUMN     "organizationId" TEXT;

-- CreateTable
CREATE TABLE "organizations" (
    "id" TEXT NOT NULL,
    "code" VARCHAR(50) NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "shortName" VARCHAR(50),
    "type" VARCHAR(20) NOT NULL,
    "status" INTEGER NOT NULL DEFAULT 1,
    "legalEntityName" VARCHAR(200),
    "legalRepName" VARCHAR(100),
    "taxId" VARCHAR(50),
    "contactName" VARCHAR(50),
    "contactMobile" VARCHAR(20),
    "contactEmail" VARCHAR(200),
    "address" VARCHAR(500),
    "joinedAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3),
    "brandName" VARCHAR(100),
    "bdManagerUserId" TEXT,
    "dataOwnership" VARCHAR(20) NOT NULL DEFAULT 'shared',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "organizations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "franchise_agreements" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "contractNo" VARCHAR(50) NOT NULL,
    "effectiveFrom" TIMESTAMP(3) NOT NULL,
    "effectiveTo" TIMESTAMP(3) NOT NULL,
    "status" INTEGER NOT NULL DEFAULT 1,
    "royaltyRate" DECIMAL(5,4) NOT NULL,
    "royaltyBase" VARCHAR(20) NOT NULL,
    "monthlyManagementFee" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "minMonthlyRevenue" DECIMAL(12,2),
    "settlementDay" INTEGER NOT NULL DEFAULT 10,
    "contractPdfUrl" VARCHAR(500),
    "signedAt" TIMESTAMP(3),
    "terminatedAt" TIMESTAMP(3),
    "terminationReason" VARCHAR(500),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "franchise_agreements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "franchise_settlements" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "agreementId" TEXT NOT NULL,
    "periodMonth" VARCHAR(7) NOT NULL,
    "grossRevenueCents" BIGINT NOT NULL DEFAULT 0,
    "netRevenueCents" BIGINT NOT NULL DEFAULT 0,
    "tuitionRevenueCents" BIGINT NOT NULL DEFAULT 0,
    "textbookRevenueCents" BIGINT NOT NULL DEFAULT 0,
    "royaltyAmountCents" BIGINT NOT NULL DEFAULT 0,
    "managementFeeCents" BIGINT NOT NULL DEFAULT 0,
    "totalPayableCents" BIGINT NOT NULL DEFAULT 0,
    "status" INTEGER NOT NULL DEFAULT 0,
    "generatedAt" TIMESTAMP(3),
    "confirmedAt" TIMESTAMP(3),
    "paidAt" TIMESTAMP(3),
    "invoiceNo" VARCHAR(100),
    "invoiceUrl" VARCHAR(500),
    "remark" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "franchise_settlements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_organizations" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "scopeRole" VARCHAR(50) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "user_organizations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "data_export_jobs" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "scope" VARCHAR(50) NOT NULL,
    "format" VARCHAR(20) NOT NULL,
    "status" INTEGER NOT NULL DEFAULT 0,
    "requestedBy" TEXT NOT NULL,
    "filePath" VARCHAR(500),
    "fileSize" BIGINT,
    "rowCount" INTEGER,
    "expiresAt" TIMESTAMP(3),
    "errorMessage" TEXT,
    "startedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "data_export_jobs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "organizations_code_key" ON "organizations"("code");

-- CreateIndex
CREATE INDEX "organizations_type_status_idx" ON "organizations"("type", "status");

-- CreateIndex
CREATE UNIQUE INDEX "franchise_agreements_contractNo_key" ON "franchise_agreements"("contractNo");

-- CreateIndex
CREATE INDEX "franchise_agreements_organizationId_status_idx" ON "franchise_agreements"("organizationId", "status");

-- CreateIndex
CREATE INDEX "franchise_settlements_status_periodMonth_idx" ON "franchise_settlements"("status", "periodMonth");

-- CreateIndex
CREATE UNIQUE INDEX "franchise_settlements_organizationId_periodMonth_key" ON "franchise_settlements"("organizationId", "periodMonth");

-- CreateIndex
CREATE UNIQUE INDEX "user_organizations_userId_organizationId_key" ON "user_organizations"("userId", "organizationId");

-- CreateIndex
CREATE INDEX "data_export_jobs_organizationId_status_idx" ON "data_export_jobs"("organizationId", "status");

-- CreateIndex
CREATE INDEX "agreements_organizationId_idx" ON "agreements"("organizationId");

-- CreateIndex
CREATE INDEX "attendances_organizationId_idx" ON "attendances"("organizationId");

-- CreateIndex
CREATE INDEX "campuses_organizationId_idx" ON "campuses"("organizationId");

-- CreateIndex
CREATE INDEX "class_hours_organizationId_idx" ON "class_hours"("organizationId");

-- CreateIndex
CREATE INDEX "classes_organizationId_idx" ON "classes"("organizationId");

-- CreateIndex
CREATE INDEX "course_skus_organizationId_idx" ON "course_skus"("organizationId");

-- CreateIndex
CREATE INDEX "homeworks_organizationId_idx" ON "homeworks"("organizationId");

-- CreateIndex
CREATE INDEX "leads_organizationId_idx" ON "leads"("organizationId");

-- CreateIndex
CREATE INDEX "orders_organizationId_idx" ON "orders"("organizationId");

-- CreateIndex
CREATE INDEX "payments_organizationId_idx" ON "payments"("organizationId");

-- CreateIndex
CREATE INDEX "refunds_organizationId_idx" ON "refunds"("organizationId");

-- CreateIndex
CREATE INDEX "schedules_organizationId_idx" ON "schedules"("organizationId");

-- CreateIndex
CREATE INDEX "students_organizationId_idx" ON "students"("organizationId");

-- CreateIndex
CREATE INDEX "visits_organizationId_idx" ON "visits"("organizationId");

-- AddForeignKey
ALTER TABLE "organizations" ADD CONSTRAINT "organizations_bdManagerUserId_fkey" FOREIGN KEY ("bdManagerUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "franchise_agreements" ADD CONSTRAINT "franchise_agreements_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "franchise_settlements" ADD CONSTRAINT "franchise_settlements_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "franchise_settlements" ADD CONSTRAINT "franchise_settlements_agreementId_fkey" FOREIGN KEY ("agreementId") REFERENCES "franchise_agreements"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_organizations" ADD CONSTRAINT "user_organizations_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_organizations" ADD CONSTRAINT "user_organizations_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "data_export_jobs" ADD CONSTRAINT "data_export_jobs_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "campuses" ADD CONSTRAINT "campuses_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "course_skus" ADD CONSTRAINT "course_skus_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

