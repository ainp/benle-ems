-- AlterTable: CourseSku 增加排序字段
-- 旧数据 sort = 0，列表排序退化为按 period 升序，行为兼容
ALTER TABLE "course_skus" ADD COLUMN "sort" INTEGER NOT NULL DEFAULT 0;
