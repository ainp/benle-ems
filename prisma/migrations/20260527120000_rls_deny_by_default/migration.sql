-- M2.6 阶段 6 — RLS deny-by-default 终态切换（plan_m26_rls.md §阶段6）
--
-- 去掉三态 policy 的【第①段 fail-open】（current_setting('app.enforce_rls') IS DISTINCT FROM 'true'）。
-- 切换后 policy 仅剩两段：
--   ② "organizationId" = app.current_org_id      → 有 org 上下文的请求只见本 org
--   ③ app.bypass_rls IS NOT DISTINCT FROM 'true'  → cron/super_admin/hq bypass 全量
-- 「未注入上下文的连接」由原来的【全可见】翻转为【0 行 deny】——RLS 终态。
--
-- ⚠️ flag 依赖反转（必读）：
--   hook（prisma-rls-context.ts）在 ENABLE_RLS=false 时所有连接裸跑、不设任何 set_config。
--   deny 后这种连接 ②③ 段全 false → 全表 0 行 → 全站挂。
--   故 deny 上线后 ENABLE_RLS 必须【恒 true】；回滚【不能用 ENABLE_RLS=false】（裸跑+deny=全挂），
--   只能灌【回滚 SQL】恢复 fail-open（见 tasks/plan_m26_rls.md 阶段6 回滚 SQL 全文 / lessons）。
--   docker-compose 默认值已同步改为 ${ENABLE_RLS:-true}。
--
-- hook 的 set_config 完全不动（仍设 enforce_rls=true + org/bypass）：新 policy 不再读 enforce_rls，
--   但保留它无害，且回滚到旧 policy（读 enforce_rls）时 hook 行为仍正确——风险面最小。
--
-- 前置门槛（已验证）：dev+prod 12 表 organizationId IS NULL 均 = 0（无黑洞）；ems_app 非 super/非 bypassrls。

DROP POLICY org_isolation ON "leads";
DROP POLICY org_isolation ON "visits";
DROP POLICY org_isolation ON "students";
DROP POLICY org_isolation ON "orders";
DROP POLICY org_isolation ON "agreements";
DROP POLICY org_isolation ON "payments";
DROP POLICY org_isolation ON "refunds";
DROP POLICY org_isolation ON "classes";
DROP POLICY org_isolation ON "schedules";
DROP POLICY org_isolation ON "class_hours";
DROP POLICY org_isolation ON "attendances";
DROP POLICY org_isolation ON "homeworks";

CREATE POLICY org_isolation ON "leads" FOR ALL
  USING ("organizationId" = current_setting('app.current_org_id', true) OR current_setting('app.bypass_rls', true) IS NOT DISTINCT FROM 'true')
  WITH CHECK ("organizationId" = current_setting('app.current_org_id', true) OR current_setting('app.bypass_rls', true) IS NOT DISTINCT FROM 'true');

CREATE POLICY org_isolation ON "visits" FOR ALL
  USING ("organizationId" = current_setting('app.current_org_id', true) OR current_setting('app.bypass_rls', true) IS NOT DISTINCT FROM 'true')
  WITH CHECK ("organizationId" = current_setting('app.current_org_id', true) OR current_setting('app.bypass_rls', true) IS NOT DISTINCT FROM 'true');

CREATE POLICY org_isolation ON "students" FOR ALL
  USING ("organizationId" = current_setting('app.current_org_id', true) OR current_setting('app.bypass_rls', true) IS NOT DISTINCT FROM 'true')
  WITH CHECK ("organizationId" = current_setting('app.current_org_id', true) OR current_setting('app.bypass_rls', true) IS NOT DISTINCT FROM 'true');

CREATE POLICY org_isolation ON "orders" FOR ALL
  USING ("organizationId" = current_setting('app.current_org_id', true) OR current_setting('app.bypass_rls', true) IS NOT DISTINCT FROM 'true')
  WITH CHECK ("organizationId" = current_setting('app.current_org_id', true) OR current_setting('app.bypass_rls', true) IS NOT DISTINCT FROM 'true');

CREATE POLICY org_isolation ON "agreements" FOR ALL
  USING ("organizationId" = current_setting('app.current_org_id', true) OR current_setting('app.bypass_rls', true) IS NOT DISTINCT FROM 'true')
  WITH CHECK ("organizationId" = current_setting('app.current_org_id', true) OR current_setting('app.bypass_rls', true) IS NOT DISTINCT FROM 'true');

CREATE POLICY org_isolation ON "payments" FOR ALL
  USING ("organizationId" = current_setting('app.current_org_id', true) OR current_setting('app.bypass_rls', true) IS NOT DISTINCT FROM 'true')
  WITH CHECK ("organizationId" = current_setting('app.current_org_id', true) OR current_setting('app.bypass_rls', true) IS NOT DISTINCT FROM 'true');

CREATE POLICY org_isolation ON "refunds" FOR ALL
  USING ("organizationId" = current_setting('app.current_org_id', true) OR current_setting('app.bypass_rls', true) IS NOT DISTINCT FROM 'true')
  WITH CHECK ("organizationId" = current_setting('app.current_org_id', true) OR current_setting('app.bypass_rls', true) IS NOT DISTINCT FROM 'true');

CREATE POLICY org_isolation ON "classes" FOR ALL
  USING ("organizationId" = current_setting('app.current_org_id', true) OR current_setting('app.bypass_rls', true) IS NOT DISTINCT FROM 'true')
  WITH CHECK ("organizationId" = current_setting('app.current_org_id', true) OR current_setting('app.bypass_rls', true) IS NOT DISTINCT FROM 'true');

CREATE POLICY org_isolation ON "schedules" FOR ALL
  USING ("organizationId" = current_setting('app.current_org_id', true) OR current_setting('app.bypass_rls', true) IS NOT DISTINCT FROM 'true')
  WITH CHECK ("organizationId" = current_setting('app.current_org_id', true) OR current_setting('app.bypass_rls', true) IS NOT DISTINCT FROM 'true');

CREATE POLICY org_isolation ON "class_hours" FOR ALL
  USING ("organizationId" = current_setting('app.current_org_id', true) OR current_setting('app.bypass_rls', true) IS NOT DISTINCT FROM 'true')
  WITH CHECK ("organizationId" = current_setting('app.current_org_id', true) OR current_setting('app.bypass_rls', true) IS NOT DISTINCT FROM 'true');

CREATE POLICY org_isolation ON "attendances" FOR ALL
  USING ("organizationId" = current_setting('app.current_org_id', true) OR current_setting('app.bypass_rls', true) IS NOT DISTINCT FROM 'true')
  WITH CHECK ("organizationId" = current_setting('app.current_org_id', true) OR current_setting('app.bypass_rls', true) IS NOT DISTINCT FROM 'true');

CREATE POLICY org_isolation ON "homeworks" FOR ALL
  USING ("organizationId" = current_setting('app.current_org_id', true) OR current_setting('app.bypass_rls', true) IS NOT DISTINCT FROM 'true')
  WITH CHECK ("organizationId" = current_setting('app.current_org_id', true) OR current_setting('app.bypass_rls', true) IS NOT DISTINCT FROM 'true');
