-- AlterTable: User 新增微信绑定字段
ALTER TABLE "users" ADD COLUMN "wechatUnionId" VARCHAR(100);
ALTER TABLE "users" ADD COLUMN "wechatMpOpenId" VARCHAR(100);
ALTER TABLE "users" ADD COLUMN "wechatMiniOpenId" VARCHAR(100);

-- CreateIndex: 唯一约束
CREATE UNIQUE INDEX "users_wechatUnionId_key" ON "users"("wechatUnionId");
CREATE UNIQUE INDEX "users_wechatMpOpenId_key" ON "users"("wechatMpOpenId");
CREATE UNIQUE INDEX "users_wechatMiniOpenId_key" ON "users"("wechatMiniOpenId");

-- CreateTable: 微信通知日志
CREATE TABLE "wechat_notifications" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "type" VARCHAR(50) NOT NULL,
    "templateId" VARCHAR(100) NOT NULL,
    "openId" VARCHAR(100) NOT NULL,
    "content" JSONB NOT NULL,
    "status" INTEGER NOT NULL DEFAULT 0,
    "wechatMsgId" VARCHAR(100),
    "errorMsg" TEXT,
    "relatedId" VARCHAR(100),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "wechat_notifications_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "wechat_notifications_userId_idx" ON "wechat_notifications"("userId");
CREATE INDEX "wechat_notifications_relatedId_idx" ON "wechat_notifications"("relatedId");

-- AddForeignKey
ALTER TABLE "wechat_notifications" ADD CONSTRAINT "wechat_notifications_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
