-- 服务号 openid 去唯一：允许一人兼任多角色（如校区管理员+课程顾问）
-- 小程序 openid / unionid 仍保留 unique（登录反查需唯一）
DROP INDEX IF EXISTS "users_wechatMpOpenId_key";
CREATE INDEX IF NOT EXISTS "users_wechatMpOpenId_idx" ON "users"("wechatMpOpenId");
