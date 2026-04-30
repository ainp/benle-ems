-- 校区增加区划字段
ALTER TABLE "campuses" ADD COLUMN "district" VARCHAR(50) NOT NULL DEFAULT '';
