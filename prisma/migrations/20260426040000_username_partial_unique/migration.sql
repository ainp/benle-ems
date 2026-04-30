-- 把 users.username 的全表唯一索引改为 "仅活跃用户唯一" 的部分索引
-- 目的：软删除的用户名不再占用唯一索引，新用户可复用旧名

DROP INDEX "users_username_key";

CREATE UNIQUE INDEX "users_username_active_key" ON "users"("username") WHERE "deletedAt" IS NULL;
