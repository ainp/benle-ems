-- 修复历史 schema drift：member_users 微信绑定字段 + wechat_notifications.memberUserId
-- 之前用 prisma db push 在 dev 同步过这些字段，但没生成 migration，导致生产 DB 缺字段
-- 用 IF NOT EXISTS 保证幂等（dev 已有这些字段不会报错）

-- 1. member_users 增加微信绑定字段
ALTER TABLE "member_users" ADD COLUMN IF NOT EXISTS "wechatMpOpenId" VARCHAR(100);
ALTER TABLE "member_users" ADD COLUMN IF NOT EXISTS "wechatMiniOpenId" VARCHAR(100);
ALTER TABLE "member_users" ADD COLUMN IF NOT EXISTS "wechatUnionId" VARCHAR(100);

-- 2. 唯一约束（unique 自动建索引）
CREATE UNIQUE INDEX IF NOT EXISTS "member_users_wechatMpOpenId_key" ON "member_users"("wechatMpOpenId");
CREATE UNIQUE INDEX IF NOT EXISTS "member_users_wechatMiniOpenId_key" ON "member_users"("wechatMiniOpenId");

-- 3. 额外的查询索引（schema 中 @@index 声明的）
CREATE INDEX IF NOT EXISTS "member_users_wechatMiniOpenId_idx" ON "member_users"("wechatMiniOpenId");
CREATE INDEX IF NOT EXISTS "member_users_wechatUnionId_idx" ON "member_users"("wechatUnionId");

-- 4. wechat_notifications.userId 改为可空（因为现在 userId / memberUserId 二选一）
ALTER TABLE "wechat_notifications" ALTER COLUMN "userId" DROP NOT NULL;

-- 5. wechat_notifications 增加 memberUserId 字段
ALTER TABLE "wechat_notifications" ADD COLUMN IF NOT EXISTS "memberUserId" TEXT;
CREATE INDEX IF NOT EXISTS "wechat_notifications_memberUserId_idx" ON "wechat_notifications"("memberUserId");

-- 6. memberUserId 外键约束（用 DO 块判断是否已存在）
DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'wechat_notifications_memberUserId_fkey'
  ) THEN
    ALTER TABLE "wechat_notifications"
      ADD CONSTRAINT "wechat_notifications_memberUserId_fkey"
      FOREIGN KEY ("memberUserId") REFERENCES "member_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;
