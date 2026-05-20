-- M1.3 配套：创建非 superuser PG role，使 RLS policy 真正生效
--
-- 背景：dev 的 ems / prod 的 ems_prod 都是 SUPERUSER+BYPASSRLS，PG 内置自动绕过所有 policy。
--   即使 ALTER TABLE x FORCE ROW LEVEL SECURITY 也救不了 superuser。
--
-- 解决：建 ems_app（非 super 非 bypassrls），授必要 DML 权限。
--   withOrgScope / withRlsBypass helper 在 transaction 内 SET LOCAL ROLE ems_app
--   切到该 role，让 policy 真正起作用；transaction 结束自动撤销。
--
-- 安全：ems_app 仅可登录方式是 SET ROLE（NOLOGIN），不能直连数据库。
--   superuser 默认可以 SET ROLE 到任何 role，无需额外 GRANT。

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ems_app') THEN
    CREATE ROLE ems_app WITH NOLOGIN NOSUPERUSER NOBYPASSRLS;
  END IF;
END$$;

GRANT USAGE ON SCHEMA public TO ems_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ems_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ems_app;

-- 未来新建的表/序列也默认带这些权限
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO ems_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO ems_app;
