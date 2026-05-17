-- Lead 表跟进时间戳冗余字段 + 看板复合索引
-- 业务背景：销售工作台「未跟进线索 / 今日新增 Lead」需要按时间戳 SLA 判定
-- 每次 FollowUp 创建时由 service 同步写入这两个字段（避免每次扫 follow_ups 子查询）

ALTER TABLE "leads"
  ADD COLUMN IF NOT EXISTS "firstTouchedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "lastFollowUpAt" TIMESTAMP(3);

CREATE INDEX IF NOT EXISTS "leads_board_lastfollowup_idx"
  ON "leads" ("campusId", "salesUserId", "lastFollowUpAt");

CREATE INDEX IF NOT EXISTS "leads_board_created_idx"
  ON "leads" ("campusId", "salesUserId", "createdAt");

-- 回填历史数据：把 follow_ups 表的 MIN/MAX createdAt 写入 leads
-- 幂等：只更新当前为 NULL 的字段，避免重跑覆盖已写入的真实值
UPDATE "leads" l
SET
  "firstTouchedAt" = COALESCE(l."firstTouchedAt", sub.first_at),
  "lastFollowUpAt" = COALESCE(l."lastFollowUpAt", sub.last_at)
FROM (
  SELECT
    "leadId",
    MIN("createdAt") AS first_at,
    MAX("createdAt") AS last_at
  FROM "follow_ups"
  WHERE "leadId" IS NOT NULL AND "deletedAt" IS NULL
  GROUP BY "leadId"
) sub
WHERE l.id = sub."leadId"
  AND (l."firstTouchedAt" IS NULL OR l."lastFollowUpAt" IS NULL);
