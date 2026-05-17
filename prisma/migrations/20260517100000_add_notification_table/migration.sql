-- 站内消息中心（Notification）
-- 与 wechat_notifications 解耦：后者只存微信推送日志，本表存"收件箱"语义
-- 幂等迁移：CREATE TABLE IF NOT EXISTS + DO BLOCK 兜外键约束（dev 已存在则跳过，prod 实建）

CREATE TABLE IF NOT EXISTS "notifications" (
    "id" TEXT NOT NULL,
    "userId" TEXT,
    "memberUserId" TEXT,
    "type" VARCHAR(50) NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "body" JSONB NOT NULL,
    "relatedType" VARCHAR(50),
    "relatedId" VARCHAR(100),
    "readAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notifications_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "idx_notif_user_read" ON "notifications"("userId", "readAt");
CREATE INDEX IF NOT EXISTS "idx_notif_member_read" ON "notifications"("memberUserId", "readAt");
CREATE INDEX IF NOT EXISTS "idx_notif_type_created" ON "notifications"("type", "createdAt");
CREATE INDEX IF NOT EXISTS "idx_notif_related" ON "notifications"("relatedType", "relatedId");

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.table_constraints
        WHERE constraint_name = 'notifications_userId_fkey'
        AND table_name = 'notifications'
    ) THEN
        ALTER TABLE "notifications"
            ADD CONSTRAINT "notifications_userId_fkey"
            FOREIGN KEY ("userId") REFERENCES "users"("id")
            ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;
END $$;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.table_constraints
        WHERE constraint_name = 'notifications_memberUserId_fkey'
        AND table_name = 'notifications'
    ) THEN
        ALTER TABLE "notifications"
            ADD CONSTRAINT "notifications_memberUserId_fkey"
            FOREIGN KEY ("memberUserId") REFERENCES "member_users"("id")
            ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;
END $$;
