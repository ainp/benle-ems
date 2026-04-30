-- 班级管理增强：起止日期 + 4 种状态

-- 1. 添加班级起止日期字段
ALTER TABLE "classes" ADD COLUMN "startTime" TIMESTAMP(3);
ALTER TABLE "classes" ADD COLUMN "endTime" TIMESTAMP(3);

-- 2. 修改 status 默认值为 0（待开课）
ALTER TABLE "classes" ALTER COLUMN "status" SET DEFAULT 0;

-- 3. 旧数据状态映射：旧 status=0(结课) → 新 status=3(已结课)
-- 旧 status=1(开课) 保持不变 → 新 status=1(开课有座)
UPDATE "classes" SET "status" = 3 WHERE "status" = 0;

-- 4. 排课模板: classroomId 外键约束（字段已存在，仅添加关系约束）
ALTER TABLE "schedule_templates" ADD CONSTRAINT "schedule_templates_classroomId_fkey" FOREIGN KEY ("classroomId") REFERENCES "classrooms"("id") ON DELETE SET NULL ON UPDATE CASCADE;
