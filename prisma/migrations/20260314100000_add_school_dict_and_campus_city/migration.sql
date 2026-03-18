-- 学校字典表（全局参考数据）
CREATE TABLE "school_dicts" (
    "id" TEXT NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "level" VARCHAR(50) NOT NULL,
    "city" VARCHAR(50) NOT NULL,
    "district" VARCHAR(50) NOT NULL,
    "address" VARCHAR(500),
    "sort" INTEGER NOT NULL DEFAULT 0,
    "status" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "school_dicts_pkey" PRIMARY KEY ("id")
);

-- 索引
CREATE INDEX "school_dicts_city_district_idx" ON "school_dicts"("city", "district");
CREATE INDEX "school_dicts_name_idx" ON "school_dicts"("name");

-- 校区增加城市字段
ALTER TABLE "campuses" ADD COLUMN "city" VARCHAR(50);
