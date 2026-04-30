-- 假期冲突忽略标记：admin 在"假期冲突"清单上明确标记"已确认，不处理"
ALTER TABLE "schedules" ADD COLUMN "holidayConflictDismissed" BOOLEAN NOT NULL DEFAULT false;
