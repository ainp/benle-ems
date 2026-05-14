-- 补丁：上一个 migration (20260514100000_align_dev_prod_schema_drift) 用 DROP CONSTRAINT
-- 在 prod 上没匹配上 users_wechatMiniOpenId_key / users_wechatUnionId_key
-- 因为这些是 CREATE UNIQUE INDEX 直建的索引（不是 ADD CONSTRAINT 加的约束），
-- 需要 DROP INDEX 而非 DROP CONSTRAINT
-- dev 上这两个 _key 早就被 db push 删过 → IF EXISTS 跳过

DROP INDEX IF EXISTS "users_wechatMiniOpenId_key";
DROP INDEX IF EXISTS "users_wechatUnionId_key";
