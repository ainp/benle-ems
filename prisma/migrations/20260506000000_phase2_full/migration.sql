-- Phase 2 完整迁移：Outbox / 影子对比 / 监控 / 撤销窗口冻结字段

-- ============ 1) OutboxEvent ============
CREATE TABLE "outbox_events" (
    "id"          TEXT NOT NULL,
    "topic"       VARCHAR(100) NOT NULL,
    "payload"     JSONB NOT NULL,
    "status"      VARCHAR(20) NOT NULL DEFAULT 'pending',
    "retryCount"  INTEGER NOT NULL DEFAULT 0,
    "lastError"   TEXT,
    "nextRetryAt" TIMESTAMP(3),
    "createdAt"   TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deliveredAt" TIMESTAMP(3),
    CONSTRAINT "outbox_events_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "outbox_events_status_nextRetryAt_idx" ON "outbox_events"("status", "nextRetryAt");
CREATE INDEX "outbox_events_topic_idx" ON "outbox_events"("topic");
CREATE INDEX "outbox_events_createdAt_idx" ON "outbox_events"("createdAt");

-- ============ 2) ShadowCompareLog ============
CREATE TABLE "shadow_compare_logs" (
    "id"         TEXT NOT NULL,
    "scenario"   VARCHAR(100) NOT NULL,
    "primaryKey" VARCHAR(100) NOT NULL,
    "newOutput"  JSONB NOT NULL,
    "oldOutput"  JSONB NOT NULL,
    "diff"       JSONB NOT NULL,
    "matched"    BOOLEAN NOT NULL,
    "createdAt"  TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "shadow_compare_logs_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "shadow_compare_logs_scenario_matched_idx" ON "shadow_compare_logs"("scenario", "matched");
CREATE INDEX "shadow_compare_logs_createdAt_idx" ON "shadow_compare_logs"("createdAt");

-- ============ 3) MetricsDaily ============
CREATE TABLE "metrics_daily" (
    "id"        TEXT NOT NULL,
    "metric"    VARCHAR(100) NOT NULL,
    "date"      DATE NOT NULL,
    "campusId"  TEXT,
    "value"     DOUBLE PRECISION NOT NULL,
    "metadata"  JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "metrics_daily_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "metrics_daily_metric_date_campusId_key" ON "metrics_daily"("metric", "date", "campusId");
CREATE INDEX "metrics_daily_metric_date_idx" ON "metrics_daily"("metric", "date");

-- ============ 4) 撤销窗口冻结字段（4 张表） ============
ALTER TABLE "coupons"          ADD COLUMN "pendingReleaseAt" TIMESTAMP(3);
ALTER TABLE "promotion_codes"  ADD COLUMN "pendingReleaseAt" TIMESTAMP(3);
ALTER TABLE "deposits"         ADD COLUMN "pendingReleaseAt" TIMESTAMP(3);
ALTER TABLE "payments"         ADD COLUMN "pendingReleaseAt" TIMESTAMP(3);

CREATE INDEX "coupons_pendingReleaseAt_idx"         ON "coupons"("pendingReleaseAt");
CREATE INDEX "promotion_codes_pendingReleaseAt_idx" ON "promotion_codes"("pendingReleaseAt");
CREATE INDEX "deposits_pendingReleaseAt_idx"        ON "deposits"("pendingReleaseAt");
CREATE INDEX "payments_pendingReleaseAt_idx"        ON "payments"("pendingReleaseAt");
