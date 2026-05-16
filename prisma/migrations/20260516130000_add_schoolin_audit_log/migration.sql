-- 校英 SchoolIn 审计日志表
-- 业务需求：记录每次销售校友查询，便于合规追踪 + 后续风控告警
-- 保留期 1 年，scripts/cron/archive-schoolin-audit.mjs 每周一归档

CREATE TABLE IF NOT EXISTS "schoolin_audit_logs" (
    "id" TEXT NOT NULL,
    "userId" VARCHAR(50) NOT NULL,
    "action" VARCHAR(50) NOT NULL,
    "source" VARCHAR(20) NOT NULL DEFAULT 'pc',
    "targetSchoolDictId" VARCHAR(50),
    "grade" INTEGER,
    "classNo" INTEGER,
    "resultCount" INTEGER NOT NULL DEFAULT 0,
    "ip" VARCHAR(50),
    "ua" VARCHAR(500),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "schoolin_audit_logs_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "schoolin_audit_logs_userId_createdAt_idx"
  ON "schoolin_audit_logs" ("userId", "createdAt");
CREATE INDEX IF NOT EXISTS "schoolin_audit_logs_targetSchoolDictId_createdAt_idx"
  ON "schoolin_audit_logs" ("targetSchoolDictId", "createdAt");
CREATE INDEX IF NOT EXISTS "schoolin_audit_logs_createdAt_idx"
  ON "schoolin_audit_logs" ("createdAt");
