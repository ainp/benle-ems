-- 添加教师课时数字段
ALTER TABLE "classes" ADD COLUMN "teacherDeduct" INTEGER NOT NULL DEFAULT 1;
