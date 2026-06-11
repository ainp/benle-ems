-- P2-B 跨实体清分台账：inter_entity_settlements 纳入 M2.6 deny-by-default RLS
-- （plan_payment_multi_merchant.md §14；对齐 20260527120000_rls_deny_by_default + 20260611052000_rls_merchant_accounts 终态）
--
-- 两段式 deny-by-default policy（与现有 org 隔离表完全一致）：
--   ② "organizationId" = app.current_org_id      → 有 org 上下文的请求只见本 org
--   ③ app.bypass_rls IS NOT DISTINCT FROM 'true'  → cron/super_admin/hq bypass 全量
-- 未注入上下文的连接 = 0 行 deny（加盟商绝不能看到别 org 的往来款台账）。
--
-- ⚠️ organizationId nullable（跟随项目惯例）：清分写入 service 强制填 = 双方所属 org（payer/payee 必同 org）；
--   万一 NULL 行，deny 下对所有 org 上下文不可见（fail-safe 黑洞，不泄露）。监控复用 monitor-organization-null / rls-shadow-audit。
--
-- ENABLE + FORCE：prisma 经 ems_app 连接；FORCE 确保 owner(ems/ems_prod) 也受 policy 约束。

ALTER TABLE "inter_entity_settlements" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "inter_entity_settlements" FORCE ROW LEVEL SECURITY;

CREATE POLICY org_isolation ON "inter_entity_settlements" FOR ALL
  USING ("organizationId" = current_setting('app.current_org_id', true) OR current_setting('app.bypass_rls', true) IS NOT DISTINCT FROM 'true')
  WITH CHECK ("organizationId" = current_setting('app.current_org_id', true) OR current_setting('app.bypass_rls', true) IS NOT DISTINCT FROM 'true');
