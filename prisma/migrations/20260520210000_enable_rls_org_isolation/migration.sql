-- M1.3: 12 张多租户业务表启用 PostgreSQL Row Level Security（plan_franchise.md §3.3）
--
-- Why 12 张而非 13 张：
--   campuses 表本身是 organizations 的成员（一对多），用 RLS 过滤 campuses 等于自循环，
--   语义不通。campuses 的访问控制走应用层 getDataScope（已实现），不接 RLS。
--
-- Why 不含 course_skus：
--   course_skus.organizationId 是 nullable（null=总部标准 SKU 全平台共享），
--   RLS policy 会过滤 null 行 → 全平台 SKU 不可见。
--   course_skus 的访问控制走应用层（service 层 OR organizationId IS NULL）。
--
-- 三态 policy（fail-open 渐进式启用模式）：
--   app.enforce_rls != 'true'           → 第一段 USING 通过 → 默认不过滤（M1.3 部署后 = 此状态）
--   app.enforce_rls = 'true'            → 第一段不通过，进第二段判 organization 匹配
--   app.bypass_rls = 'true'             → 第三段强通过（hq_admin / cron 用）
--
-- 为何用 fail-open（默认不过滤）而非 deny-by-default：
--   M1.3 仅铺底层基础设施，业务 service 尚未接 withOrgScope。
--   deny-by-default 会让所有业务接口立刻拿不到数据 = prod 全挂。
--   fail-open + feature flag (ENABLE_RLS) + helper (src/lib/prisma-rls.ts) 是渐进式启用的标准方案。
--   M2/M3 阶段所有 service 接 withOrgScope 后，可考虑把 USING 改为 deny-by-default。
--
-- ENABLE + FORCE 双管齐下：
--   ENABLE: 启用 policy
--   FORCE : PG 默认 owner 绕过 policy；prisma 用 db owner (ems/ems_prod) 连接，
--          必须 FORCE 才能让 policy 对 owner 也生效

ALTER TABLE "leads"       ENABLE ROW LEVEL SECURITY; ALTER TABLE "leads"       FORCE ROW LEVEL SECURITY;
ALTER TABLE "visits"      ENABLE ROW LEVEL SECURITY; ALTER TABLE "visits"      FORCE ROW LEVEL SECURITY;
ALTER TABLE "students"    ENABLE ROW LEVEL SECURITY; ALTER TABLE "students"    FORCE ROW LEVEL SECURITY;
ALTER TABLE "orders"      ENABLE ROW LEVEL SECURITY; ALTER TABLE "orders"      FORCE ROW LEVEL SECURITY;
ALTER TABLE "agreements"  ENABLE ROW LEVEL SECURITY; ALTER TABLE "agreements"  FORCE ROW LEVEL SECURITY;
ALTER TABLE "payments"    ENABLE ROW LEVEL SECURITY; ALTER TABLE "payments"    FORCE ROW LEVEL SECURITY;
ALTER TABLE "refunds"     ENABLE ROW LEVEL SECURITY; ALTER TABLE "refunds"     FORCE ROW LEVEL SECURITY;
ALTER TABLE "classes"     ENABLE ROW LEVEL SECURITY; ALTER TABLE "classes"     FORCE ROW LEVEL SECURITY;
ALTER TABLE "schedules"   ENABLE ROW LEVEL SECURITY; ALTER TABLE "schedules"   FORCE ROW LEVEL SECURITY;
ALTER TABLE "class_hours" ENABLE ROW LEVEL SECURITY; ALTER TABLE "class_hours" FORCE ROW LEVEL SECURITY;
ALTER TABLE "attendances" ENABLE ROW LEVEL SECURITY; ALTER TABLE "attendances" FORCE ROW LEVEL SECURITY;
ALTER TABLE "homeworks"   ENABLE ROW LEVEL SECURITY; ALTER TABLE "homeworks"   FORCE ROW LEVEL SECURITY;

-- 12 个 policy（FOR ALL = SELECT/UPDATE/DELETE 走 USING；INSERT/UPDATE 走 WITH CHECK）
CREATE POLICY org_isolation ON "leads" FOR ALL
  USING (current_setting('app.enforce_rls', true) != 'true' OR "organizationId" = current_setting('app.current_org_id', true) OR current_setting('app.bypass_rls', true) = 'true')
  WITH CHECK (current_setting('app.enforce_rls', true) != 'true' OR "organizationId" = current_setting('app.current_org_id', true) OR current_setting('app.bypass_rls', true) = 'true');

CREATE POLICY org_isolation ON "visits" FOR ALL
  USING (current_setting('app.enforce_rls', true) != 'true' OR "organizationId" = current_setting('app.current_org_id', true) OR current_setting('app.bypass_rls', true) = 'true')
  WITH CHECK (current_setting('app.enforce_rls', true) != 'true' OR "organizationId" = current_setting('app.current_org_id', true) OR current_setting('app.bypass_rls', true) = 'true');

CREATE POLICY org_isolation ON "students" FOR ALL
  USING (current_setting('app.enforce_rls', true) != 'true' OR "organizationId" = current_setting('app.current_org_id', true) OR current_setting('app.bypass_rls', true) = 'true')
  WITH CHECK (current_setting('app.enforce_rls', true) != 'true' OR "organizationId" = current_setting('app.current_org_id', true) OR current_setting('app.bypass_rls', true) = 'true');

CREATE POLICY org_isolation ON "orders" FOR ALL
  USING (current_setting('app.enforce_rls', true) != 'true' OR "organizationId" = current_setting('app.current_org_id', true) OR current_setting('app.bypass_rls', true) = 'true')
  WITH CHECK (current_setting('app.enforce_rls', true) != 'true' OR "organizationId" = current_setting('app.current_org_id', true) OR current_setting('app.bypass_rls', true) = 'true');

CREATE POLICY org_isolation ON "agreements" FOR ALL
  USING (current_setting('app.enforce_rls', true) != 'true' OR "organizationId" = current_setting('app.current_org_id', true) OR current_setting('app.bypass_rls', true) = 'true')
  WITH CHECK (current_setting('app.enforce_rls', true) != 'true' OR "organizationId" = current_setting('app.current_org_id', true) OR current_setting('app.bypass_rls', true) = 'true');

CREATE POLICY org_isolation ON "payments" FOR ALL
  USING (current_setting('app.enforce_rls', true) != 'true' OR "organizationId" = current_setting('app.current_org_id', true) OR current_setting('app.bypass_rls', true) = 'true')
  WITH CHECK (current_setting('app.enforce_rls', true) != 'true' OR "organizationId" = current_setting('app.current_org_id', true) OR current_setting('app.bypass_rls', true) = 'true');

CREATE POLICY org_isolation ON "refunds" FOR ALL
  USING (current_setting('app.enforce_rls', true) != 'true' OR "organizationId" = current_setting('app.current_org_id', true) OR current_setting('app.bypass_rls', true) = 'true')
  WITH CHECK (current_setting('app.enforce_rls', true) != 'true' OR "organizationId" = current_setting('app.current_org_id', true) OR current_setting('app.bypass_rls', true) = 'true');

CREATE POLICY org_isolation ON "classes" FOR ALL
  USING (current_setting('app.enforce_rls', true) != 'true' OR "organizationId" = current_setting('app.current_org_id', true) OR current_setting('app.bypass_rls', true) = 'true')
  WITH CHECK (current_setting('app.enforce_rls', true) != 'true' OR "organizationId" = current_setting('app.current_org_id', true) OR current_setting('app.bypass_rls', true) = 'true');

CREATE POLICY org_isolation ON "schedules" FOR ALL
  USING (current_setting('app.enforce_rls', true) != 'true' OR "organizationId" = current_setting('app.current_org_id', true) OR current_setting('app.bypass_rls', true) = 'true')
  WITH CHECK (current_setting('app.enforce_rls', true) != 'true' OR "organizationId" = current_setting('app.current_org_id', true) OR current_setting('app.bypass_rls', true) = 'true');

CREATE POLICY org_isolation ON "class_hours" FOR ALL
  USING (current_setting('app.enforce_rls', true) != 'true' OR "organizationId" = current_setting('app.current_org_id', true) OR current_setting('app.bypass_rls', true) = 'true')
  WITH CHECK (current_setting('app.enforce_rls', true) != 'true' OR "organizationId" = current_setting('app.current_org_id', true) OR current_setting('app.bypass_rls', true) = 'true');

CREATE POLICY org_isolation ON "attendances" FOR ALL
  USING (current_setting('app.enforce_rls', true) != 'true' OR "organizationId" = current_setting('app.current_org_id', true) OR current_setting('app.bypass_rls', true) = 'true')
  WITH CHECK (current_setting('app.enforce_rls', true) != 'true' OR "organizationId" = current_setting('app.current_org_id', true) OR current_setting('app.bypass_rls', true) = 'true');

CREATE POLICY org_isolation ON "homeworks" FOR ALL
  USING (current_setting('app.enforce_rls', true) != 'true' OR "organizationId" = current_setting('app.current_org_id', true) OR current_setting('app.bypass_rls', true) = 'true')
  WITH CHECK (current_setting('app.enforce_rls', true) != 'true' OR "organizationId" = current_setting('app.current_org_id', true) OR current_setting('app.bypass_rls', true) = 'true');
