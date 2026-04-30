-- AlterTable: 班级新增总课时数
ALTER TABLE "classes" ADD COLUMN "totalPeriod" INTEGER NOT NULL DEFAULT 0;

-- DropTable: 删除排课模板表（排课改为基于班级属性直接生成）
DROP TABLE IF EXISTS "schedule_templates";
