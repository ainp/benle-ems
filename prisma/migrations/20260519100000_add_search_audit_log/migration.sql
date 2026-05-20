-- M5: 全局搜索审计日志（热搜词 / 零命中词 / 响应时长 P95 分析）

-- CreateTable
CREATE TABLE "search_audit_logs" (
    "id" BIGSERIAL NOT NULL,
    "userId" VARCHAR(50) NOT NULL,
    "role" VARCHAR(30) NOT NULL,
    "q" VARCHAR(200) NOT NULL,
    "hitCount" INTEGER NOT NULL DEFAULT 0,
    "queryDurationMs" INTEGER NOT NULL DEFAULT 0,
    "ip" VARCHAR(50),
    "userAgent" VARCHAR(500),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "search_audit_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "search_audit_logs_createdAt_idx" ON "search_audit_logs"("createdAt");

-- CreateIndex
CREATE INDEX "search_audit_logs_userId_createdAt_idx" ON "search_audit_logs"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "search_audit_logs_hitCount_idx" ON "search_audit_logs"("hitCount");
