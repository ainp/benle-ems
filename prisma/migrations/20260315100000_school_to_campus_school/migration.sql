-- Step 1: 清除 StudentDetail.schoolId 引用
UPDATE "student_details" SET "schoolId" = NULL WHERE "schoolId" IS NOT NULL;

-- Step 2: 删除 School 表所有数据
DELETE FROM "schools";

-- Step 3: 删除 SchoolDict 表所有数据（将通过 CSV 重新导入）
DELETE FROM "school_dicts";

-- Step 4: 删除旧的 schools 表（先删外键约束）
ALTER TABLE "student_details" DROP CONSTRAINT IF EXISTS "student_details_schoolId_fkey";
DROP TABLE "schools";

-- Step 5: 创建 campus_schools 关联表
CREATE TABLE "campus_schools" (
    "id" TEXT NOT NULL,
    "campusId" TEXT NOT NULL,
    "schoolDictId" TEXT NOT NULL,
    "sort" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "campus_schools_pkey" PRIMARY KEY ("id")
);

-- Step 6: campus_schools 唯一约束
CREATE UNIQUE INDEX "campus_schools_campusId_schoolDictId_key" ON "campus_schools"("campusId", "schoolDictId");

-- Step 7: campus_schools 外键
ALTER TABLE "campus_schools" ADD CONSTRAINT "campus_schools_campusId_fkey" FOREIGN KEY ("campusId") REFERENCES "campuses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "campus_schools" ADD CONSTRAINT "campus_schools_schoolDictId_fkey" FOREIGN KEY ("schoolDictId") REFERENCES "school_dicts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Step 8: StudentDetail schoolId → campusSchoolId
ALTER TABLE "student_details" RENAME COLUMN "schoolId" TO "campusSchoolId";
ALTER TABLE "student_details" ADD CONSTRAINT "student_details_campusSchoolId_fkey" FOREIGN KEY ("campusSchoolId") REFERENCES "campus_schools"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Step 9: SchoolDict 新增唯一约束 (city, name)
CREATE UNIQUE INDEX "school_dicts_city_name_level_key" ON "school_dicts"("city", "name", "level");

-- Step 10: SchoolDict 新增反向关联（无需 DDL，Prisma 层面定义即可）

-- Step 11: Campus.city 改为必填（先回填空值）
UPDATE "campuses" SET "city" =
  CASE
    WHEN "name" LIKE '%东莞%' THEN '东莞'
    WHEN "name" LIKE '%深圳%' THEN '深圳'
    WHEN "name" LIKE '%广州%' THEN '广州'
    WHEN "name" LIKE '%佛山%' THEN '佛山'
    ELSE '珠海'
  END
WHERE "city" IS NULL OR "city" = '';

-- Step 12: Campus.city 设为 NOT NULL + 默认值
ALTER TABLE "campuses" ALTER COLUMN "city" SET NOT NULL;
ALTER TABLE "campuses" ALTER COLUMN "city" SET DEFAULT '';
