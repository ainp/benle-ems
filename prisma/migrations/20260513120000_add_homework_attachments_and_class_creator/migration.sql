-- 补建作业附件表（schema.prisma 早已定义但 migration 历史漏建，prod 缺表）
-- 同时为 classes 表加 createdBy 字段，用于教师自建班级的行级权限校验
-- 全部使用幂等 SQL，dev 已通过 db push 推过的可安全跳过

-- CreateTable
CREATE TABLE IF NOT EXISTS "homework_attachments" (
    "id" TEXT NOT NULL,
    "homeworkId" TEXT,
    "hwStudentId" TEXT,
    "type" VARCHAR(20) NOT NULL,
    "fileName" VARCHAR(500) NOT NULL,
    "fileKey" VARCHAR(500) NOT NULL,
    "fileUrl" VARCHAR(1000) NOT NULL,
    "fileSize" INTEGER NOT NULL,
    "mimeType" VARCHAR(100) NOT NULL,
    "duration" INTEGER,
    "width" INTEGER,
    "height" INTEGER,
    "thumbnailUrl" VARCHAR(1000),
    "annotations" TEXT,
    "sort" INTEGER NOT NULL DEFAULT 0,
    "status" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "homework_attachments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "homework_attachments_homeworkId_idx" ON "homework_attachments"("homeworkId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "homework_attachments_hwStudentId_idx" ON "homework_attachments"("hwStudentId");

-- AddForeignKey: homework_attachments -> homeworks
DO $$ BEGIN
    ALTER TABLE "homework_attachments"
        ADD CONSTRAINT "homework_attachments_homeworkId_fkey"
        FOREIGN KEY ("homeworkId") REFERENCES "homeworks"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION
    WHEN duplicate_object THEN NULL;
END $$;

-- AddForeignKey: homework_attachments -> homework_students
DO $$ BEGIN
    ALTER TABLE "homework_attachments"
        ADD CONSTRAINT "homework_attachments_hwStudentId_fkey"
        FOREIGN KEY ("hwStudentId") REFERENCES "homework_students"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION
    WHEN duplicate_object THEN NULL;
END $$;

-- AlterTable: classes 加 createdBy
ALTER TABLE "classes" ADD COLUMN IF NOT EXISTS "createdBy" VARCHAR(50);

-- CreateIndex: classes.createdBy
CREATE INDEX IF NOT EXISTS "classes_createdBy_idx" ON "classes"("createdBy");
