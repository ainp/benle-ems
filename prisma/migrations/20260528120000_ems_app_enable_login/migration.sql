-- M2.6 阶段 7 — 根治 lessons #209 RLS 限制：开启 ems_app LOGIN 让 Prisma 业务连接默认走非 superuser role
--
-- 背景（lessons #209）：
--   dev `ems` / prod `ems_prod` 是 SUPERUSER+BYPASSRLS（docker POSTGRES_USER 默认建即 super）。
--   superuser 经 PG 内置 rolbypassrls 自动绕过所有 policy（FORCE 也无效，FORCE 只管 owner 非 superuser）。
--   M2.6 阶段 6 deny-by-default 终态对「无上下文裸路径」的 0 行 deny【只在切到非 superuser 后才真正生效】。
--   之前隔离的真正执行点是 hook 的 `SET LOCAL ROLE ems_app`；hook 无上下文分支不 SET ROLE → 保持
--   superuser → 绕过 policy → deny 失效，靠应用层 commit e57e357 主动审计 + 通道 C 告警兜底。
--
-- 本 migration：
--   1. 给 ems_app 加 LOGIN（与配套 Prisma datasource directUrl 拆分 + deploy.sh set-ems-app-password 配合，
--      让 DATABASE_URL 用 ems_app 直连，DIRECT_URL 保留 superuser 给 migration/seed/shadow 用）。
--   2. 防御性收紧 DDL 残权（即便 20260520210100_create_ems_app_role 已只授 DML，此处再次幂等收紧）。
--
-- 不在本 migration 中做的事：
--   - 不设密码（密码独立由 deploy.sh `set-ems-app-password` 子命令 psql ALTER ROLE PASSWORD 注入，
--     避免明文密码进 Git；密码本身由 `.env.{development,production}.local` 的 EMS_APP_DB_PASSWORD 驱动）。
--   - 不改 ems / ems_prod 任何权限（保留 superuser 供 DIRECT_URL 使用）。
--
-- 幂等性：ALTER ROLE WITH LOGIN 对已 LOGIN 的 role 无副作用；REVOKE 对不存在的权限是 noop。
--
-- 自检（migration 应用后人工验证）：
--   docker exec postgres-claude psql -U ems -d ems -c \
--     "SELECT rolcanlogin, rolsuper, rolbypassrls FROM pg_roles WHERE rolname='ems_app';"
--   预期：t | f | f
--
-- 回滚：
--   ALTER ROLE ems_app WITH NOLOGIN;
--   （或保持现状不回滚——本 migration 本身无破坏性，回滚靠环境变量 DATABASE_URL 切回 superuser 即可）

-- 1) 启用 LOGIN（保持 NOSUPERUSER NOBYPASSRLS）
ALTER ROLE ems_app WITH LOGIN;

-- 2) 防御性收紧：撤销可能因后续 GRANT 漂移的 DDL 权限
REVOKE CREATE ON SCHEMA public FROM ems_app;
REVOKE ALL ON DATABASE ems FROM ems_app;

-- 3) 重新明确授必需权限（CONNECT + USAGE 是连接业务库必备）
GRANT CONNECT ON DATABASE ems TO ems_app;
GRANT USAGE ON SCHEMA public TO ems_app;
-- DML 权限（SELECT/INSERT/UPDATE/DELETE）由 20260520210100_create_ems_app_role 已授，不重复
-- ALTER DEFAULT PRIVILEGES 也已在 20260520210100 设好，新建表会继承
