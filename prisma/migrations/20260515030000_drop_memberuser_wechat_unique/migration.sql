-- 业务需求：允许同手机号 / 同微信号绑定多个 MemberUser
--   - 一个家长可能有多个孩子（同时也可能是机构员工）
--   - 测试场景下需要同微信反复绑定不同家长账号
-- 因此去掉 wechatMpOpenId / wechatMiniOpenId 的 @unique，保留 @@index 加速查询。
-- 同时新增 mobile / wechatMpOpenId 的普通索引（schema 同步补齐）。

-- 1. 删除原 unique 约束 / 索引
-- 兼容 dev/prod 历史漂移：dev 是 ALTER TABLE ADD CONSTRAINT 形式（DROP CONSTRAINT），
-- prod 是 CREATE UNIQUE INDEX 直建（DROP INDEX）。两种都 IF EXISTS。
ALTER TABLE "member_users" DROP CONSTRAINT IF EXISTS "member_users_wechatMpOpenId_key";
ALTER TABLE "member_users" DROP CONSTRAINT IF EXISTS "member_users_wechatMiniOpenId_key";
DROP INDEX IF EXISTS "member_users_wechatMpOpenId_key";
DROP INDEX IF EXISTS "member_users_wechatMiniOpenId_key";

-- 2. wechatMiniOpenId 普通索引保留（已存在 member_users_wechatMiniOpenId_idx，不动）

-- 3. 新增普通索引
CREATE INDEX IF NOT EXISTS "member_users_mobile_idx" ON "member_users"("mobile");
CREATE INDEX IF NOT EXISTS "member_users_wechatMpOpenId_idx" ON "member_users"("wechatMpOpenId");
