-- 通用系统配置 (key-value)
CREATE TABLE "system_settings" (
  "id" TEXT NOT NULL,
  "key" VARCHAR(100) NOT NULL,
  "value" TEXT NOT NULL,
  "category" VARCHAR(50) NOT NULL,
  "label" VARCHAR(100) NOT NULL,
  "description" VARCHAR(500),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "system_settings_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "system_settings_key_key" ON "system_settings"("key");
CREATE INDEX "system_settings_category_idx" ON "system_settings"("category");

-- 节假日预设源（按年份缓存）
CREATE TABLE "holiday_preset_sources" (
  "id" TEXT NOT NULL,
  "year" INTEGER NOT NULL,
  "source" VARCHAR(50) NOT NULL,
  "data" JSONB NOT NULL,
  "fetchedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "fetchedBy" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "holiday_preset_sources_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "holiday_preset_sources_year_key" ON "holiday_preset_sources"("year");

-- 2026 节假日预设种子（按官方 2026 安排，含调休补班）
INSERT INTO "holiday_preset_sources" ("id", "year", "source", "data", "updatedAt") VALUES (
  'seed_2026_' || substring(md5(random()::text), 1, 16),
  2026,
  'manual',
  '[
    {"name":"元旦","startDate":"2026-01-01","endDate":"2026-01-03","level":2,"remark":"3 天"},
    {"name":"元旦补班","startDate":"2026-01-04","endDate":"2026-01-04","level":1,"remark":"周日上班，机构停课"},
    {"name":"春节补班","startDate":"2026-02-14","endDate":"2026-02-14","level":1,"remark":"周六上班，机构停课"},
    {"name":"春节","startDate":"2026-02-15","endDate":"2026-02-23","level":1,"remark":"9 天（除夕至初七）"},
    {"name":"春节补班","startDate":"2026-02-28","endDate":"2026-02-28","level":1,"remark":"周六上班，机构停课"},
    {"name":"清明节","startDate":"2026-04-04","endDate":"2026-04-06","level":2,"remark":"3 天"},
    {"name":"劳动节","startDate":"2026-05-01","endDate":"2026-05-05","level":1,"remark":"5 天（含调休）"},
    {"name":"劳动节补班","startDate":"2026-05-09","endDate":"2026-05-09","level":1,"remark":"周六上班，机构停课"},
    {"name":"端午节","startDate":"2026-06-19","endDate":"2026-06-21","level":2,"remark":"3 天"},
    {"name":"国庆补班","startDate":"2026-09-20","endDate":"2026-09-20","level":1,"remark":"周日上班，机构停课"},
    {"name":"中秋节","startDate":"2026-09-25","endDate":"2026-09-27","level":2,"remark":"3 天"},
    {"name":"国庆节","startDate":"2026-10-01","endDate":"2026-10-07","level":1,"remark":"7 天（含调休）"},
    {"name":"国庆补班","startDate":"2026-10-10","endDate":"2026-10-10","level":1,"remark":"周六上班，机构停课"}
  ]'::jsonb,
  CURRENT_TIMESTAMP
)
ON CONFLICT ("year") DO NOTHING;
