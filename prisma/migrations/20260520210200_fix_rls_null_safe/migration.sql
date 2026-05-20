-- M1.3 修复：current_setting(name, true) setting 不存在时返回 NULL（不是 ''），
-- 原 policy 用 `!= 'true'` 在 NULL 上得 NULL，OR 链整体 NULL，PG 当 false → policy 全部拒绝
-- → 12 张表 fail-open 默认状态全部 0 行可见（业务全挂）
--
-- 修复：用 IS DISTINCT FROM（null-safe 不等），NULL IS DISTINCT FROM 'true' = true 通过
--   bypass_rls 同样 = 'true' 在 NULL 上得 NULL，用 IS NOT DISTINCT FROM 'true' 替代
--
-- 12 张表 DROP + CREATE policy 重建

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
  USING (current_setting('app.enforce_rls', true) IS DISTINCT FROM 'true' OR "organizationId" = current_setting('app.current_org_id', true) OR current_setting('app.bypass_rls', true) IS NOT DISTINCT FROM 'true')
  WITH CHECK (current_setting('app.enforce_rls', true) IS DISTINCT FROM 'true' OR "organizationId" = current_setting('app.current_org_id', true) OR current_setting('app.bypass_rls', true) IS NOT DISTINCT FROM 'true');

CREATE POLICY org_isolation ON "visits" FOR ALL
  USING (current_setting('app.enforce_rls', true) IS DISTINCT FROM 'true' OR "organizationId" = current_setting('app.current_org_id', true) OR current_setting('app.bypass_rls', true) IS NOT DISTINCT FROM 'true')
  WITH CHECK (current_setting('app.enforce_rls', true) IS DISTINCT FROM 'true' OR "organizationId" = current_setting('app.current_org_id', true) OR current_setting('app.bypass_rls', true) IS NOT DISTINCT FROM 'true');

CREATE POLICY org_isolation ON "students" FOR ALL
  USING (current_setting('app.enforce_rls', true) IS DISTINCT FROM 'true' OR "organizationId" = current_setting('app.current_org_id', true) OR current_setting('app.bypass_rls', true) IS NOT DISTINCT FROM 'true')
  WITH CHECK (current_setting('app.enforce_rls', true) IS DISTINCT FROM 'true' OR "organizationId" = current_setting('app.current_org_id', true) OR current_setting('app.bypass_rls', true) IS NOT DISTINCT FROM 'true');

CREATE POLICY org_isolation ON "orders" FOR ALL
  USING (current_setting('app.enforce_rls', true) IS DISTINCT FROM 'true' OR "organizationId" = current_setting('app.current_org_id', true) OR current_setting('app.bypass_rls', true) IS NOT DISTINCT FROM 'true')
  WITH CHECK (current_setting('app.enforce_rls', true) IS DISTINCT FROM 'true' OR "organizationId" = current_setting('app.current_org_id', true) OR current_setting('app.bypass_rls', true) IS NOT DISTINCT FROM 'true');

CREATE POLICY org_isolation ON "agreements" FOR ALL
  USING (current_setting('app.enforce_rls', true) IS DISTINCT FROM 'true' OR "organizationId" = current_setting('app.current_org_id', true) OR current_setting('app.bypass_rls', true) IS NOT DISTINCT FROM 'true')
  WITH CHECK (current_setting('app.enforce_rls', true) IS DISTINCT FROM 'true' OR "organizationId" = current_setting('app.current_org_id', true) OR current_setting('app.bypass_rls', true) IS NOT DISTINCT FROM 'true');

CREATE POLICY org_isolation ON "payments" FOR ALL
  USING (current_setting('app.enforce_rls', true) IS DISTINCT FROM 'true' OR "organizationId" = current_setting('app.current_org_id', true) OR current_setting('app.bypass_rls', true) IS NOT DISTINCT FROM 'true')
  WITH CHECK (current_setting('app.enforce_rls', true) IS DISTINCT FROM 'true' OR "organizationId" = current_setting('app.current_org_id', true) OR current_setting('app.bypass_rls', true) IS NOT DISTINCT FROM 'true');

CREATE POLICY org_isolation ON "refunds" FOR ALL
  USING (current_setting('app.enforce_rls', true) IS DISTINCT FROM 'true' OR "organizationId" = current_setting('app.current_org_id', true) OR current_setting('app.bypass_rls', true) IS NOT DISTINCT FROM 'true')
  WITH CHECK (current_setting('app.enforce_rls', true) IS DISTINCT FROM 'true' OR "organizationId" = current_setting('app.current_org_id', true) OR current_setting('app.bypass_rls', true) IS NOT DISTINCT FROM 'true');

CREATE POLICY org_isolation ON "classes" FOR ALL
  USING (current_setting('app.enforce_rls', true) IS DISTINCT FROM 'true' OR "organizationId" = current_setting('app.current_org_id', true) OR current_setting('app.bypass_rls', true) IS NOT DISTINCT FROM 'true')
  WITH CHECK (current_setting('app.enforce_rls', true) IS DISTINCT FROM 'true' OR "organizationId" = current_setting('app.current_org_id', true) OR current_setting('app.bypass_rls', true) IS NOT DISTINCT FROM 'true');

CREATE POLICY org_isolation ON "schedules" FOR ALL
  USING (current_setting('app.enforce_rls', true) IS DISTINCT FROM 'true' OR "organizationId" = current_setting('app.current_org_id', true) OR current_setting('app.bypass_rls', true) IS NOT DISTINCT FROM 'true')
  WITH CHECK (current_setting('app.enforce_rls', true) IS DISTINCT FROM 'true' OR "organizationId" = current_setting('app.current_org_id', true) OR current_setting('app.bypass_rls', true) IS NOT DISTINCT FROM 'true');

CREATE POLICY org_isolation ON "class_hours" FOR ALL
  USING (current_setting('app.enforce_rls', true) IS DISTINCT FROM 'true' OR "organizationId" = current_setting('app.current_org_id', true) OR current_setting('app.bypass_rls', true) IS NOT DISTINCT FROM 'true')
  WITH CHECK (current_setting('app.enforce_rls', true) IS DISTINCT FROM 'true' OR "organizationId" = current_setting('app.current_org_id', true) OR current_setting('app.bypass_rls', true) IS NOT DISTINCT FROM 'true');

CREATE POLICY org_isolation ON "attendances" FOR ALL
  USING (current_setting('app.enforce_rls', true) IS DISTINCT FROM 'true' OR "organizationId" = current_setting('app.current_org_id', true) OR current_setting('app.bypass_rls', true) IS NOT DISTINCT FROM 'true')
  WITH CHECK (current_setting('app.enforce_rls', true) IS DISTINCT FROM 'true' OR "organizationId" = current_setting('app.current_org_id', true) OR current_setting('app.bypass_rls', true) IS NOT DISTINCT FROM 'true');

CREATE POLICY org_isolation ON "homeworks" FOR ALL
  USING (current_setting('app.enforce_rls', true) IS DISTINCT FROM 'true' OR "organizationId" = current_setting('app.current_org_id', true) OR current_setting('app.bypass_rls', true) IS NOT DISTINCT FROM 'true')
  WITH CHECK (current_setting('app.enforce_rls', true) IS DISTINCT FROM 'true' OR "organizationId" = current_setting('app.current_org_id', true) OR current_setting('app.bypass_rls', true) IS NOT DISTINCT FROM 'true');
